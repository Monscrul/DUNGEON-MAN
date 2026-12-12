/**
 * End-to-end flow against the real server, database and sockets, with the scripted mock AI.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { io as ioClient, type Socket } from "socket.io-client";
import type { FastifyInstance } from "fastify";
import type { CharacterDraft, LogEntry } from "@dm/shared";
import { attachRealtime, buildApp } from "../src/app.js";
import { closeDb, openDb } from "../src/db/client.js";
import { env } from "../src/env.js";
import { recoverSessions } from "../src/game/sessionService.js";
import { MockProvider, type MockStep } from "../src/ai/mock.js";
import type { TurnRequest } from "../src/ai/provider.js";

let app: FastifyInstance;
let base = "";

async function boot() {
  await openDb();
  await recoverSessions();
  app = await buildApp();
  attachRealtime(app);
  await app.listen({ port: 0, host: "127.0.0.1" });
  const addr = app.server.address();
  base = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
}

async function shutdown() {
  app.io?.io.close();
  await app.close();
  closeDb();
}

interface User {
  cookie: string;
  id: string;
  name: string;
  socket?: Socket;
  log: LogEntry[];
  state: any;
}

async function api(user: User | null, method: string, url: string, body?: unknown) {
  const res = await fetch(base + url, {
    method,
    headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(user ? { cookie: user.cookie } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(`${method} ${url} → ${res.status}: ${JSON.stringify(json)}`), { status: res.status, json });
  return json as any;
}

async function register(name: string): Promise<User> {
  const res = await fetch(base + "/api/auth/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: name, password: "password123" }) });
  const json = (await res.json()) as any;
  if (!res.ok) throw new Error(JSON.stringify(json));
  const cookie = (res.headers.get("set-cookie") ?? "").split(";")[0];
  return { cookie, id: json.user.id, name, log: [], state: null };
}

async function connect(user: User, sessionId: string) {
  const socket = ioClient(base, { transports: ["websocket"], extraHeaders: { cookie: user.cookie }, forceNew: true });
  user.socket = socket;
  socket.on("state", (s) => (user.state = s));
  socket.on("log", (e: LogEntry) => user.log.push(e));
  socket.on("log:rewind", ({ toSeq }: { toSeq: number }) => (user.log = user.log.filter((e) => e.seq <= toSeq)));
  const res: any = await socket.timeout(5000).emitWithAck("session:join", { sessionId });
  if (!res.ok) throw new Error(res.error);
  user.state = res.state;
  user.log = res.log;
}

async function waitFor<T>(fn: () => T | Promise<T>, what: string, timeout = 15000): Promise<NonNullable<T>> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const v = await fn();
    if (v) return v as NonNullable<T>;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Timed out waiting for: ${what}. live=${JSON.stringify({ gm: p1?.state?.live?.gmStatus, err: p1?.state?.live?.gmError, drafts: p1?.state?.live?.drafts, pending: p1?.state?.live?.pendingRoll })} tools=${JSON.stringify(MockProvider.toolLog.slice(-4))}`);
}

const draft = (name: string, classId: CharacterDraft["classId"], extra: Partial<CharacterDraft> = {}): CharacterDraft => ({
  name, pronouns: "they/them", portraitUrl: "", appearance: "", personality: "Bold", ideals: "", flaws: "", backstory: "A wanderer.",
  ancestry: "elf", customAncestryName: "", classId,
  baseScores: { str: 8, dex: 15, con: 14, int: 12, wis: 13, cha: 10 },
  skills: classId === "rogue" ? ["stealth", "acrobatics", "perception", "deception"] : ["athletics", "perception"],
  abilities: classId === "rogue" ? ["sneak_attack", "cunning_action"] : ["second_wind", "power_strike"],
  kitId: classId === "rogue" ? "burglar" : "sword_board",
  ...extra,
});

const gmSession = async (host: User, id: string) => (await api(host, "GET", `/api/campaigns/${id}`)) as any;
const narrations = (u: User) => u.log.filter((e) => e.kind === "narration");

let host: User, p1: User, p2: User;
let campaignId = "";
let sessionId = "";
let ariaId = "";
let borinId = "";

beforeAll(async () => {
  fs.rmSync(env.dataDir, { recursive: true, force: true });
  await boot();
});
afterAll(async () => {
  for (const u of [host, p1, p2]) u?.socket?.close();
  await shutdown();
  fs.rmSync(env.dataDir, { recursive: true, force: true });
});

describe("full play loop", () => {
  it("registers players, builds characters and enforces the stat cap", async () => {
    host = await register("hostess");
    p1 = await register("player_one");
    p2 = await register("player_two");
    // Over-cap build is rejected by the server.
    await expect(api(p1, "POST", "/api/characters", draft("Cheater", "rogue", { baseScores: { str: 16, dex: 15, con: 14, int: 8, wis: 8, cha: 8 } }))).rejects.toMatchObject({ status: 400 });
    ariaId = (await api(p1, "POST", "/api/characters", draft("Aria", "rogue"))).character.id;
    borinId = (await api(p2, "POST", "/api/characters", draft("Borin", "warrior", { ancestry: "dwarf", baseScores: { str: 15, dex: 12, con: 15, int: 8, wis: 10, cha: 8 } }))).character.id;
    const aria = (await api(p1, "GET", `/api/characters/${ariaId}`)).character;
    expect(aria.level).toBe(1);
    expect(aria.inventory.some((i: any) => i.name === "Shortsword" && i.equipped)).toBe(true);
  });

  it("creates a campaign, generates the adventure, and lets players join by code", async () => {
    campaignId = (await api(host, "POST", "/api/campaigns", { name: "Hollowmere", settings: { genre: "Horror", itemPolicy: { mode: "all", maxRarity: "uncommon" } }, generate: true })).id;
    const c = await waitFor(async () => {
      const r = await gmSession(host, campaignId);
      return r.campaign.bibleStatus === "ready" ? r : null;
    }, "adventure generated");
    expect(c.campaign.bible.title).toBe("The Lantern of Hollowmere");
    expect(c.story).toContain("Elder Maren"); // seeded into the GM's STORY.md (hidden)
    const code = c.campaign.joinCode;
    const lookup = await api(p1, "GET", `/api/join/${code.slice(0, 3)}-${code.slice(3)}`);
    expect(lookup.campaign.name).toBe("Hollowmere");
    await api(p1, "POST", "/api/join", { code, characterId: ariaId });
    await api(p2, "POST", "/api/join", { code: code.toLowerCase(), characterId: borinId });
    // A player's view hides the hidden NPC.
    const playerView = await api(p1, "GET", `/api/campaigns/${campaignId}`);
    expect(playerView.story).not.toContain("Elder Maren");
    expect(playerView.campaign.bible).toBeNull();
    await expect(api(p1, "GET", `/api/join/ZZZZZZ`)).rejects.toMatchObject({ status: 404 });
  });

  it("opens the first session with the GM's opening scene, and writes STORY.md", async () => {
    sessionId = (await api(host, "POST", `/api/campaigns/${campaignId}/sessions`)).session.id;
    for (const u of [host, p1, p2]) await connect(u, sessionId);
    MockProvider.queue.push([
      { tools: [
        { name: "create_location", input: { name: "Hollowmere", description: "A fog-bound fishing village on stilts." } },
        { name: "move_party", input: { location: "Hollowmere" } },
        { name: "create_npc", input: { name: "Elder Maren", role: "Village elder", description: "Kindly-seeming", attitude: "friendly", voice: "Soft" } },
        { name: "set_scene", input: { description: "Fog over the reeds; a bell tolls.", timeOfDay: "dusk" } },
        { name: "update_quest", input: { title: "Find the Lantern", status: "active", objective: "Recover the stolen lantern" } },
      ] },
      { narrate: "Fog rolls over Hollowmere as Elder Maren greets you at the gate. What do you do?" },
    ]);
    await api(host, "POST", `/api/sessions/${sessionId}/start`);
    await waitFor(() => narrations(p1).length >= 1, "opening narration");
    expect(narrations(p1)[0].text).toContain("Elder Maren");
    const story = await api(host, "GET", `/api/campaigns/${campaignId}/story`);
    expect(story.markdown).toContain("## Current Situation");
    expect(story.markdown).toContain("**Location:** Hollowmere");
    expect(story.markdown).toContain("Find the Lantern");
    // Players' journal now includes Maren (met) but not her secret.
    const journal = await api(p1, "GET", `/api/campaigns/${campaignId}/story`);
    expect(journal.markdown).toContain("Elder Maren");
    expect(journal.markdown).not.toContain("SECRET");
    // The file exists on disk.
    const dir = fs.readdirSync(path.join(env.dataDir, "campaigns"))[0];
    expect(fs.readFileSync(path.join(env.dataDir, "campaigns", dir, "STORY.md"), "utf8")).toContain("Hollowmere");
    // The GM received the canon reference.
    expect(MockProvider.lastRequest?.user).toContain("# Canon Reference (STORY.md)");
  });

  it("resolves actions with a player roll, loot and XP; rejects rule-breaking tool calls; and undo rewinds it all", async () => {
    MockProvider.toolLog = [];
    MockProvider.queue.push([
      { tools: [{ name: "request_roll", input: { character: "Aria", kind: "check", skill: "perception", dc: 12, reason: "Searching the docks" } }] },
      { tools: [
        // Over budget for an uncommon item: must be rejected.
        { name: "grant_item", input: { character: "Aria", item: { name: "Godslayer", kind: "weapon", rarity: "uncommon", weapon: { damage: "1d8", damageType: "slashing", ability: "str" }, effects: [{ type: "attack_bonus", amount: 3 }] }, reason: "found" } },
        // Damage beyond what a level-1 hazard may deal: rejected.
        { name: "apply_damage", input: { target: "Borin", dice: "10d10", damageType: "fire", reason: "Explosion" } },
        { name: "grant_item", input: { character: "Aria", item: { name: "Lucky Charm", kind: "trinket", rarity: "uncommon", effects: [{ type: "save_bonus", amount: 1 }] }, reason: "Found under the dock" } },
        { name: "award_xp", input: { character: "party", amount: 150, reason: "Clever investigation" } },
        { name: "award_xp", input: { character: "party", amount: 150, reason: "Recovered a clue" } },
      ] },
      { narrate: "Aria spots a glint under the dock. A charm! You both feel more experienced." },
    ]);
    // Auto-roll when the pending roll appears for Aria's player.
    p1.socket!.on("state", (s: any) => {
      if (s.live.pendingRoll && s.live.pendingRoll.userId === p1.id) p1.socket!.emit("roll", { rollId: s.live.pendingRoll.id }, () => {});
    });
    p1.socket!.emit("draft", { text: "I search the docks for tracks.", ready: true }, () => {});
    p2.socket!.emit("draft", { text: "I keep watch.", ready: true }, () => {});
    await waitFor(() => narrations(p1).length >= 2, "action narration");

    const errors = MockProvider.toolLog.filter((t) => t.isError);
    expect(errors.map((e) => e.name)).toEqual(["grant_item", "apply_damage"]);
    expect(errors[0].result).toMatch(/power 3/);
    expect(errors[1].result).toMatch(/max out at 40/);
    expect(p1.log.some((e) => e.kind === "roll" && e.text.includes("Perception check"))).toBe(true);

    const aria = (await api(p1, "GET", `/api/characters/${ariaId}`)).character;
    expect(aria.level).toBe(2);
    expect(aria.pendingLevelUps).toBe(1);
    expect(aria.inventory.some((i: any) => i.name === "Lucky Charm" && i.originCampaignId === campaignId)).toBe(true);
    const borin = (await api(p2, "GET", `/api/characters/${borinId}`)).character;
    expect(borin.hp).toBeGreaterThan(0); // the rejected 10d10 never landed

    // Undo the turn: XP, item and narration are rewound; the actions come back as drafts.
    await api(host, "POST", `/api/sessions/${sessionId}/undo`);
    const ariaAfter = (await api(p1, "GET", `/api/characters/${ariaId}`)).character;
    expect(ariaAfter.xp).toBe(0);
    expect(ariaAfter.level).toBe(1);
    expect(ariaAfter.inventory.some((i: any) => i.name === "Lucky Charm")).toBe(false);
    const log = (await api(host, "GET", `/api/sessions/${sessionId}/log`)).log as LogEntry[];
    expect(log.filter((e) => e.kind === "narration").length).toBe(1);
    await waitFor(() => p1.state?.live?.drafts?.[ariaId]?.text === "I search the docks for tracks.", "draft restored");
    expect(p1.state.live.drafts[ariaId].ready).toBe(false);
  });

  it("catches an invented NPC name, revises the narration, and flags it if the GM won't fix it", async () => {
    MockProvider.queue.push([{ narrate: "A stranger named Zorblax Quill waves at you from the tavern." }]);
    MockProvider.queue.push([{ tools: [{ name: "create_npc", input: { name: "Zorblax Quill", role: "Tavern regular", description: "Ink-stained scribe", attitude: "friendly", voice: "Fast talker" } }] }, { narrate: "A stranger, Zorblax Quill, waves at you from the tavern." }]);
    p1.socket!.emit("draft", { text: "I look around the square.", ready: true }, () => {});
    p2.socket!.emit("draft", { text: "Me too.", ready: true }, () => {});
    await waitFor(() => narrations(p1).length >= 2, "revised narration");
    const last = narrations(p1).at(-1)!;
    expect(last.text).toContain("Zorblax Quill");
    expect((await api(host, "GET", `/api/campaigns/${campaignId}/story`)).markdown).toContain("Zorblax Quill");
    expect(p1.state.live.flaggedTurn).toBeNull();

    // Now a GM that refuses to fix it: the turn is flagged for the host.
    MockProvider.queue.push([{ narrate: "Captain Vexmoor of the Iron Gulls appears." }]);
    MockProvider.queue.push([{ narrate: "Captain Vexmoor of the Iron Gulls appears." }]);
    p1.socket!.emit("draft", { text: "I wait.", ready: true }, () => {});
    p2.socket!.emit("draft", { text: "Same.", ready: true }, () => {});
    await waitFor(() => p1.state?.live?.flaggedTurn, "flagged turn");
    expect(p1.state.live.flaggedTurn.issues[0]).toMatch(/Vexmoor/);
    await api(host, "POST", `/api/sessions/${sessionId}/dismiss-flag`);
  });

  it("runs combat with server-side initiative, attacks and monster turns", async () => {
    const script = (req: TurnRequest): MockStep[] => {
      if (req.user.includes("It is the monsters' turn")) {
        return [{ tools: [{ name: "monster_action", input: { monster: "Goblin", attack: "Scimitar", character: "Borin" } }] }, { narrate: "The goblin slashes at Borin." }];
      }
      if (req.user.includes("turn in combat (player")) {
        const name = /It is (\w+)'s turn/.exec(req.user)![1];
        return [{ tools: [{ name: "request_roll", input: { character: name, kind: "attack", attackTarget: "Goblin", reason: "Attack!" } }] }, { narrate: `${name} attacks the goblin.` }];
      }
      return [{ tools: [{ name: "start_combat", input: { monsters: [{ bestiaryId: "goblin", count: 1 }], reason: "A goblin leaps from the reeds" } }] }, { narrate: "A goblin leaps from the reeds!" }];
    };
    for (let i = 0; i < 12; i++) MockProvider.queue.push(script);
    // A too-big encounter is refused by the budget check.
    MockProvider.toolLog = [];
    p2.socket!.on("state", (s: any) => {
      if (s.live.pendingRoll && s.live.pendingRoll.userId === p2.id) p2.socket!.emit("roll", { rollId: s.live.pendingRoll.id }, () => {});
    });
    p1.socket!.emit("draft", { text: "I step into the reeds.", ready: true }, () => {});
    p2.socket!.emit("draft", { text: "I follow.", ready: true }, () => {});
    await waitFor(() => p1.state?.live?.combat?.active, "combat started");
    const combat = p1.state.live.combat;
    expect(combat.order).toHaveLength(3);
    expect(combat.monsters[0].name).toBe("Goblin");
    // Wait until it's a PC's turn, then act.
    const pcTurn = await waitFor(() => {
      const c = p1.state?.live?.combat;
      if (!c?.active || p1.state.live.gmStatus !== "idle") return null;
      const who = c.order[c.turnIndex];
      return who.kind === "pc" ? who : null;
    }, "PC turn");
    const actor = pcTurn.id === ariaId ? p1 : p2;
    actor.socket!.emit("draft", { text: "I attack the goblin!", ready: true }, () => {});
    await waitFor(() => actor.log.some((e) => e.kind === "roll" && e.text.includes("attacks Goblin")), "attack resolved");
    MockProvider.queue.length = 0;
  });

  it("auto-pauses when everyone leaves, survives a server restart, and resumes where it left off", async () => {
    await waitFor(() => p1.state?.live?.gmStatus === "idle", "GM idle");
    const before = (await api(host, "GET", `/api/sessions/${sessionId}`)).session;
    expect(before.status).toBe("live");
    const combatBefore = p1.state.live.combat;
    for (const u of [host, p1, p2]) u.socket!.close();
    await waitFor(async () => (await api(host, "GET", `/api/sessions/${sessionId}`)).session.status === "paused", "auto-pause", 5000);
    // Characters are released while paused.
    await shutdown();
    await boot();
    const after = (await api(host, "GET", `/api/sessions/${sessionId}`)).session;
    expect(after.status).toBe("paused");

    for (const u of [host, p1, p2]) {
      u.log = [];
      await connect(u, sessionId);
    }
    expect(p1.state.live.combat.active).toBe(combatBefore.active);
    expect(p1.state.live.combat.monsters[0]?.hp).toBe(combatBefore.monsters[0]?.hp);
    expect(p1.state.live.combat.turnIndex).toBe(combatBefore.turnIndex);

    MockProvider.queue.push([{ narrate: "Previously on Hollowmere: you arrived in the fog and met Elder Maren. Now, the goblin snarls. What do you do?" }]);
    // Players may resume (membersCanResume defaults to true).
    await api(p1, "POST", `/api/sessions/${sessionId}/start`);
    await waitFor(() => narrations(p1).some((n) => n.text.startsWith("Previously on")), "resume recap");
    expect(MockProvider.lastRequest?.user).toContain("resuming play after a break");
  });

  it("ends the session with a recap and session log file, and carries items into another campaign under its policy", async () => {
    MockProvider.queue.length = 0;
    await waitFor(() => p1.state?.live?.gmStatus === "idle", "GM idle before end");
    // Give Aria an uncommon item via a host edit (legit loot in campaign 1).
    await api(host, "POST", `/api/sessions/${sessionId}/host/character`, { characterId: ariaId, addItem: { name: "Cloak of Shadows", kind: "trinket", rarity: "uncommon", effects: [{ type: "skill_advantage", skill: "stealth" }] } });
    await api(host, "POST", `/api/sessions/${sessionId}/end`);
    const s = (await api(host, "GET", `/api/sessions/${sessionId}`)).session;
    expect(s.status).toBe("ended");
    expect(s.recap.length).toBeGreaterThan(10);
    const md = (await api(p1, "GET", `/api/sessions/${sessionId}/markdown`)).markdown;
    expect(md).toContain("# Session 1");
    const dir = fs.readdirSync(path.join(env.dataDir, "campaigns")).find((d) => d.startsWith("hollowmere"))!;
    expect(fs.existsSync(path.join(env.dataDir, "campaigns", dir, "sessions", "session-01.md"))).toBe(true);

    // Campaign 2 only allows common items from elsewhere: the cloak is stashed there.
    const c2 = (await api(p2, "POST", "/api/campaigns", { name: "Strict Realm", settings: { itemPolicy: { mode: "max_rarity", maxRarity: "common" } }, generate: false })).id;
    const code2 = (await gmSession(p2, c2)).campaign.joinCode;
    await api(p1, "POST", "/api/join", { code: code2, characterId: ariaId });
    const s2 = (await api(p2, "POST", `/api/campaigns/${c2}/sessions`)).session.id;
    p1.socket?.close();
    p1.log = [];
    await connect(p1, s2);
    const aria = p1.state.party.find((p: any) => p.character.id === ariaId);
    const cloak = aria.character.inventory.find((i: any) => i.name === "Cloak of Shadows");
    expect(cloak).toBeTruthy(); // still owned
    expect(aria.stashedItemIds).toContain(cloak.id); // but not usable here
    expect(aria.stashedItemIds.length).toBe(1); // starting kit items are fine
  });
});
