/**
 * STORY.md (per campaign) and sessions/session-NN.md (per session).
 *
 * Both are RENDERED from the database (ledger + game state + log), never edited directly,
 * so they can't disagree with the source of truth. The GM must consult them every turn.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { asc, eq } from "drizzle-orm";
import {
  CLASSES,
  CampaignSettings,
  ancestryDisplayName,
  deriveStats,
  type Character,
  type LiveState,
  type LogEntry,
} from "@dm/shared";
import { getDb, schema } from "../db/client.js";
import { env } from "../env.js";
import type { CampaignRow, SessionRow } from "../game/repo.js";
import { fullSessionLog, liveState, partyCharacters } from "../game/repo.js";
import { campaignView } from "../game/itemPolicy.js";
import { byKind, listLedger, type EventData, type FactData, type FactionData, type LedgerEntry, type LocationData, type NpcData, type QuestData, type ThreadData } from "./ledger.js";

export const STORY_SECTIONS = ["situation", "party", "quests", "story", "timeline", "npcs", "locations", "factions", "facts", "threads", "host_notes"] as const;
export type StorySection = (typeof STORY_SECTIONS)[number];

const TITLES: Record<StorySection, string> = {
  situation: "Current Situation",
  party: "The Party",
  quests: "Active Quests",
  story: "Story So Far",
  timeline: "Timeline",
  npcs: "Known NPCs",
  locations: "Locations",
  factions: "Factions",
  facts: "Established Facts",
  threads: "Open Threads & Unresolved Hooks",
  host_notes: "Host Notes",
};

export interface StoryInputs {
  campaign: CampaignRow;
  ledger: LedgerEntry[];
  party: Character[];
  live: LiveState | null;
}

export interface RenderedStory {
  markdown: string;
  sections: Record<StorySection, string>;
}

const bullet = (s: string) => `- ${s}`;
const none = "_None yet._";

/**
 * Render STORY.md. `audience: "gm"` includes secrets and hidden entries (for the AI and host);
 * `"party"` is the spoiler-free player Journal.
 */
export function renderStory(input: StoryInputs, audience: "gm" | "party"): RenderedStory {
  const { campaign, party, live } = input;
  const gm = audience === "gm";
  const visible = input.ledger.filter((e) => gm || e.visibility === "party");
  const settings = CampaignSettings.parse(campaign.settings);
  const s = {} as Record<StorySection, string>;

  // Current situation
  const scene = live?.scene;
  const sit: string[] = [];
  sit.push(`**Location:** ${scene?.location || campaign.currentLocation || "Unknown"}`);
  if (scene?.timeOfDay) sit.push(`**Time:** ${scene.timeOfDay}`);
  if (scene?.description) sit.push("", scene.description);
  if (live?.combat.active) {
    sit.push("", `**In combat:** round ${live.combat.round}.`);
    for (const m of live.combat.monsters)
      sit.push(bullet(`${m.name}: ${m.defeated ? "defeated" : gm ? `${m.hp}/${m.maxHp} HP, Defense ${m.defense}` : describeHealth(m.hp, m.maxHp)}${m.conditions.length ? ` (${m.conditions.map((c) => c.name).join(", ")})` : ""}`));
  }
  s.situation = sit.join("\n");

  // Party
  s.party = party.length
    ? party
        .map((c) => {
          const view = campaignView(c, settings.itemPolicy, campaign.id);
          const st = deriveStats(view.character);
          const notable = view.character.inventory.filter((i) => i.rarity !== "common" || i.equipped).map((i) => `${i.name}${i.quantity > 1 ? ` ×${i.quantity}` : ""}`);
          const cond = c.conditions.length ? `; conditions: ${c.conditions.map((x) => x.name).join(", ")}` : "";
          return bullet(
            `**${c.name}** (${c.pronouns || "—"}), level ${c.level} ${ancestryDisplayName(c)} ${CLASSES[c.classId].name}. HP ${c.hp}/${st.maxHp}, Focus ${c.focus}/${st.maxFocus}, Defense ${st.defense}, ${c.gold} gp${cond}. Notable items: ${notable.join(", ") || "none"}.${view.stashed.length ? ` Stashed (not usable in this campaign): ${view.stashed.map((i) => i.name).join(", ")}.` : ""}`,
          );
        })
        .join("\n")
    : none;

  // Quests
  const quests = byKind<QuestData>(visible, "quest");
  s.quests = quests.length
    ? quests
        .map((q) => bullet(`**${q.name}** [${q.data.status}]${q.data.objective ? `: ${q.data.objective}` : ""}${q.data.description ? `. ${q.data.description}` : ""}`))
        .join("\n")
    : none;

  s.story = campaign.storySummary || none;

  const events = byKind<EventData>(visible, "event");
  s.timeline = events.length ? events.map((e, i) => `${i + 1}. ${e.sessionNumber ? `(S${e.sessionNumber}) ` : ""}${e.data.summary}`).join("\n") : none;

  const npcs = byKind<NpcData>(visible, "npc");
  s.npcs = npcs.length
    ? npcs
        .map((n) => {
          const d = n.data;
          const parts = [`**${n.name}**: ${d.role}. ${d.description}`, `Status: ${d.status}. Attitude toward party: ${d.attitude}.`];
          if (d.location) parts.push(`Last seen: ${d.location}.`);
          if (gm) {
            if (d.voice) parts.push(`Voice: ${d.voice}.`);
            if (d.secret) parts.push(`SECRET: ${d.secret}`);
            if (!d.met) parts.push("(Not yet met by the party.)");
          }
          if (d.notes.length) parts.push(`Notes: ${d.notes.join(" ")}`);
          return bullet(parts.join(" "));
        })
        .join("\n")
    : none;

  const locs = byKind<LocationData>(visible, "location");
  s.locations = locs.length
    ? locs
        .map((l) => bullet(`**${l.name}**${l.data.region ? ` (${l.data.region})` : ""}: ${l.data.description}${gm && l.data.secrets ? ` SECRET: ${l.data.secrets}` : ""}${gm && !l.data.visited ? " (Not yet visited.)" : ""}`))
        .join("\n")
    : none;

  const factions = byKind<FactionData>(visible, "faction");
  s.factions = factions.length ? factions.map((f) => bullet(`**${f.name}**: ${f.data.goal} Attitude: ${f.data.attitude}.`)).join("\n") : none;

  const facts = byKind<FactData>(visible, "fact");
  s.facts = facts.length ? facts.map((f) => bullet(`${f.data.fact}${gm && f.visibility === "gm" ? " _(hidden from players)_" : ""}`)).join("\n") : none;

  const threads = byKind<ThreadData>(visible, "thread").filter((t) => !t.data.resolved);
  s.threads = threads.length ? threads.map((t) => bullet(t.data.text)).join("\n") : none;

  s.host_notes = gm ? campaign.hostNotes || none : "";

  const header = gm
    ? `# STORY.md: ${campaign.name}\n\n> Canon reference for the Game Master. Rendered automatically from the campaign ledger and game state. Anything not written here or returned by a tool is NOT established canon.\n`
    : `# Journal: ${campaign.name}\n\n> What your party knows so far.\n`;
  const order = STORY_SECTIONS.filter((k) => gm || k !== "host_notes");
  const markdown = `${header}\n${order.map((k) => `## ${TITLES[k]}\n\n${s[k]}\n`).join("\n")}`;
  return { markdown, sections: s };
}

function describeHealth(hp: number, max: number): string {
  const r = hp / max;
  if (hp <= 0) return "down";
  if (r > 0.75) return "unhurt";
  if (r > 0.4) return "wounded";
  return "badly wounded";
}

/** Session log Markdown: decisions, rolls, combat, loot and XP, plus the recap. */
export function renderSessionMd(session: SessionRow, campaignName: string, log: LogEntry[]): string {
  const lines: string[] = [`# Session ${session.number}: ${campaignName}`, ""];
  if (session.startedAt) lines.push(`_Started ${new Date(session.startedAt).toISOString().slice(0, 16).replace("T", " ")} UTC_`, "");
  lines.push("## Log", "");
  let lastTurn = -1;
  for (const e of log) {
    if (e.kind === "ooc" || e.kind === "narration") continue;
    if (e.turn !== lastTurn) {
      lines.push(`### Turn ${e.turn}`);
      lastTurn = e.turn;
    }
    if (e.kind === "action") lines.push(bullet(`**${e.authorName ?? "Someone"}:** ${e.text}`));
    else if (e.kind === "roll") lines.push(bullet(`🎲 ${e.text}`));
    else if (e.kind === "system") lines.push(bullet(e.text));
    else if (e.kind === "recap") lines.push(bullet(`_Recap:_ ${e.text}`));
  }
  if (session.recap) lines.push("", "## Recap", "", session.recap);
  return lines.join("\n") + "\n";
}

// ---------------------------------------------------------------------------
// Persisting the files (DB + disk)
// ---------------------------------------------------------------------------

export function campaignDir(campaign: Pick<CampaignRow, "slug" | "id">): string {
  return path.join(env.dataDir, "campaigns", `${campaign.slug}-${campaign.id.slice(-6)}`);
}

async function writeFileSafe(file: string, content: string) {
  try {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, content, "utf8");
  } catch {
    // Disk copies are a convenience; the DB copy is authoritative.
  }
}

/** Re-render STORY.md (+ journal) and the given session's file; store in DB and on disk. */
export async function refreshStoryFiles(campaign: CampaignRow, session: SessionRow | null): Promise<{ story: string; journal: string; sessionMd: string | null }> {
  const [ledger, party] = await Promise.all([listLedger(campaign.id), partyCharacters(campaign.id)]);
  const live = session ? liveState(session) : null;
  const input = { campaign, ledger, party, live };
  const story = renderStory(input, "gm").markdown;
  const journal = renderStory(input, "party").markdown;
  const db = getDb();
  await db.update(schema.campaigns).set({ storyMd: story }).where(eq(schema.campaigns.id, campaign.id));
  const dir = campaignDir(campaign);
  await writeFileSafe(path.join(dir, "STORY.md"), story);
  await writeFileSafe(path.join(dir, "JOURNAL.md"), journal);
  let sessionMd: string | null = null;
  if (session) {
    sessionMd = renderSessionMd(session, campaign.name, await fullSessionLog(session.id));
    await db.update(schema.sessions).set({ sessionMd }).where(eq(schema.sessions.id, session.id));
    await writeFileSafe(path.join(dir, "sessions", `session-${String(session.number).padStart(2, "0")}.md`), sessionMd);
  }
  return { story, journal, sessionMd };
}

/** For the read_story tool. */
export async function readStorySection(campaign: CampaignRow, session: SessionRow | null, section: string): Promise<string> {
  const m = /^session:(\d+)$/i.exec(section.trim());
  if (m) {
    const n = Number(m[1]);
    const rows = await getDb().select().from(schema.sessions).where(eq(schema.sessions.campaignId, campaign.id)).orderBy(asc(schema.sessions.number));
    const row = rows.find((r) => r.number === n);
    if (!row) return `There is no session ${n}. Sessions so far: ${rows.map((r) => r.number).join(", ") || "none"}.`;
    return row.sessionMd || renderSessionMd(row, campaign.name, await fullSessionLog(row.id));
  }
  const key = section.trim().toLowerCase() as StorySection;
  if (!STORY_SECTIONS.includes(key)) return `Unknown section "${section}". Valid: ${STORY_SECTIONS.join(", ")}, or session:N.`;
  const [ledger, party] = await Promise.all([listLedger(campaign.id), partyCharacters(campaign.id)]);
  const rendered = renderStory({ campaign, ledger, party, live: session ? liveState(session) : null }, "gm");
  return `## ${TITLES[key]}\n\n${rendered.sections[key]}`;
}
