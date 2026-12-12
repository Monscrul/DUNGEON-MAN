import type { Server as HttpServer } from "node:http";
import { Server, type Socket } from "socket.io";
import { z } from "zod";
import { CampaignSettings, deriveStats, type Character, type PendingRoll } from "@dm/shared";
import { readCookieToken, userFromToken, type AuthUser } from "../auth/auth.js";
import { setHub, loadParty, type Hub } from "../gm/engine.js";
import { campaignView } from "../game/itemPolicy.js";
import { getDrafts, updateDraft } from "../game/drafts.js";
import { activeMembers, appendLog, getCampaign, getMembership, getSession, liveState, sessionLog } from "../game/repo.js";
import { maybeResolve, onPresenceChange } from "../game/sessionService.js";

interface SocketData {
  user: AuthUser;
  sessionId: string | null;
}

const room = (sessionId: string) => `session:${sessionId}`;

export class RealtimeHub implements Hub {
  io: Server;
  private presence = new Map<string, Map<string, number>>(); // sessionId -> userId -> socket count
  private rollWaiters = new Map<string, { sessionId: string; userId: string; resolve: () => void; timer: NodeJS.Timeout }>();
  private broadcastTimers = new Map<string, NodeJS.Timeout>();

  constructor(server: HttpServer, private rollTimeoutMs: number) {
    this.io = new Server(server, { path: "/socket.io", serveClient: false, cors: { origin: true, credentials: true } });
    this.io.use(async (socket, next) => {
      const user = await userFromToken(readCookieToken(socket.handshake.headers.cookie));
      if (!user) return next(new Error("unauthorized"));
      (socket.data as SocketData).user = user;
      (socket.data as SocketData).sessionId = null;
      next();
    });
    this.io.on("connection", (socket) => this.onConnection(socket));
    setHub(this);
  }

  // ---- Hub interface --------------------------------------------------------

  broadcast(sessionId: string): void {
    // Coalesce bursts of state changes into one push.
    if (this.broadcastTimers.has(sessionId)) return;
    this.broadcastTimers.set(
      sessionId,
      setTimeout(() => {
        this.broadcastTimers.delete(sessionId);
        void this.pushState(sessionId).catch((e) => console.error("broadcast failed", e));
      }, 40),
    );
  }

  emit(sessionId: string, event: string, payload: unknown): void {
    this.io.to(room(sessionId)).emit(event, payload);
  }

  connectedUserIds(sessionId: string): Set<string> {
    return new Set(this.presence.get(sessionId)?.keys() ?? []);
  }

  awaitRoll(sessionId: string, pending: PendingRoll): Promise<void> {
    return new Promise((resolve) => {
      // If the player isn't here, roll for them after a moment so play doesn't stall.
      const present = this.connectedUserIds(sessionId).has(pending.userId);
      const timeout = present ? Math.max(1000, pending.expiresAt - Date.now()) : 1500;
      const timer = setTimeout(() => this.finishRoll(pending.id, "auto"), timeout);
      this.rollWaiters.set(pending.id, { sessionId, userId: pending.userId, resolve, timer });
    });
  }

  private finishRoll(rollId: string, _by: "player" | "host" | "auto") {
    const w = this.rollWaiters.get(rollId);
    if (!w) return;
    clearTimeout(w.timer);
    this.rollWaiters.delete(rollId);
    w.resolve();
  }

  // ---- State payload ----------------------------------------------------------

  async sessionPayload(sessionId: string) {
    const session = await getSession(sessionId);
    if (!session) return null;
    const campaign = await getCampaign(session.campaignId);
    if (!campaign) return null;
    const settings = CampaignSettings.parse(campaign.settings);
    const live = liveState(session);
    live.drafts = await getDrafts(sessionId);
    const party = await loadParty(campaign.id);
    const connected = this.connectedUserIds(sessionId);
    const members = await activeMembers(campaign.id);
    return {
      session: { id: session.id, number: session.number, status: session.status, campaignId: campaign.id, recap: session.recap },
      campaign: { id: campaign.id, name: campaign.name, hostId: campaign.hostId, verifier: settings.verifier, difficulty: settings.difficulty, membersCanResume: settings.membersCanResume },
      live,
      party: party.characters.map((c: Character) => {
        const view = campaignView(c, settings.itemPolicy, campaign.id);
        return {
          character: c,
          stats: deriveStats(view.character),
          stashedItemIds: view.stashed.map((i) => i.id),
          ownerId: party.owners.get(c.id) ?? null,
          playerName: party.playerNames.get(c.id) ?? "",
          connected: connected.has(party.owners.get(c.id) ?? ""),
        };
      }),
      members: members
        .filter((m) => m.status !== "kicked")
        .map((m) => ({ userId: m.userId, displayName: m.displayName, role: m.role, status: m.status, characterId: m.characterId, connected: connected.has(m.userId) })),
    };
  }

  private async pushState(sessionId: string) {
    const payload = await this.sessionPayload(sessionId);
    if (payload) this.io.to(room(sessionId)).emit("state", payload);
  }

  /** A character changed outside a GM turn (equip, level-up): refresh any session it's in. */
  notifyCharacterChanged(c: Character, summary: string) {
    for (const [sessionId] of this.presence) {
      void (async () => {
        const party = await loadParty((await getSession(sessionId))?.campaignId ?? "");
        if (party.characters.some((x) => x.id === c.id)) {
          const s = await getSession(sessionId);
          const entry = await appendLog({ sessionId, kind: "system", text: summary, turn: s ? liveState(s).turn : 0, characterId: c.id });
          this.emit(sessionId, "log", entry);
          this.broadcast(sessionId);
        }
      })().catch(() => {});
    }
  }

  // ---- Socket handling ----------------------------------------------------------

  private onConnection(socket: Socket) {
    const data = socket.data as SocketData;
    const ack = (cb: unknown, payload: unknown) => typeof cb === "function" && (cb as (p: unknown) => void)(payload);

    const guard = (fn: (...args: any[]) => Promise<unknown>) => async (...args: any[]) => {
      const cb = args[args.length - 1];
      try {
        const r = await fn(...args);
        ack(cb, { ok: true, ...(r as object) });
      } catch (e) {
        ack(cb, { ok: false, error: (e as Error).message });
      }
    };

    socket.on(
      "session:join",
      guard(async (body: unknown) => {
        const { sessionId } = z.object({ sessionId: z.string() }).parse(body);
        const session = await getSession(sessionId);
        if (!session) throw new Error("Session not found.");
        const m = await getMembership(session.campaignId, data.user.id);
        if (!m || m.status !== "active") throw new Error("You're not a member of this campaign.");
        if (data.sessionId && data.sessionId !== sessionId) this.leave(socket);
        data.sessionId = sessionId;
        await socket.join(room(sessionId));
        this.addPresence(sessionId, data.user.id, 1);
        const log = await sessionLog(sessionId, { limit: 300 });
        this.broadcast(sessionId);
        return { state: await this.sessionPayload(sessionId), log };
      }),
    );

    socket.on("session:leave", guard(async () => this.leave(socket)));

    socket.on(
      "draft",
      guard(async (body: unknown) => {
        const { text, ready } = z.object({ text: z.string().max(2000), ready: z.boolean() }).parse(body);
        const sessionId = data.sessionId;
        if (!sessionId) throw new Error("Join a session first.");
        const session = await getSession(sessionId);
        if (!session || session.status === "ended") throw new Error("This session isn't active.");
        const m = await getMembership(session.campaignId, data.user.id);
        if (!m?.characterId) throw new Error("You don't have a character in this campaign.");
        await updateDraft(sessionId, { characterId: m.characterId, userId: data.user.id, text, ready });
        this.broadcast(sessionId);
        if (ready) void maybeResolve(sessionId).catch((e) => console.error(e));
        return {};
      }),
    );

    socket.on(
      "ooc",
      guard(async (body: unknown) => {
        const { text } = z.object({ text: z.string().trim().min(1).max(1000) }).parse(body);
        const sessionId = data.sessionId;
        if (!sessionId) throw new Error("Join a session first.");
        const s = await getSession(sessionId);
        const entry = await appendLog({ sessionId, kind: "ooc", text, turn: s ? liveState(s).turn : 0, authorId: data.user.id, authorName: data.user.displayName });
        this.emit(sessionId, "log", entry);
        return {};
      }),
    );

    socket.on(
      "roll",
      guard(async (body: unknown) => {
        const { rollId } = z.object({ rollId: z.string() }).parse(body);
        const w = this.rollWaiters.get(rollId);
        if (!w) throw new Error("That roll has already been made.");
        const session = await getSession(w.sessionId);
        const campaign = session && (await getCampaign(session.campaignId));
        const isHost = campaign?.hostId === data.user.id;
        if (w.userId !== data.user.id && !isHost) throw new Error("That's not your roll.");
        this.finishRoll(rollId, isHost && w.userId !== data.user.id ? "host" : "player");
        return {};
      }),
    );

    socket.on("disconnect", () => this.leave(socket));
  }

  private leave(socket: Socket) {
    const data = socket.data as SocketData;
    const sessionId = data.sessionId;
    if (!sessionId) return;
    data.sessionId = null;
    void socket.leave(room(sessionId));
    this.addPresence(sessionId, data.user.id, -1);
    this.broadcast(sessionId);
  }

  private addPresence(sessionId: string, userId: string, delta: number) {
    let users = this.presence.get(sessionId);
    if (!users) this.presence.set(sessionId, (users = new Map()));
    const n = (users.get(userId) ?? 0) + delta;
    if (n <= 0) users.delete(userId);
    else users.set(userId, n);
    if (users.size === 0) this.presence.delete(sessionId);
    void (async () => {
      const s = await getSession(sessionId);
      if (s?.status === "live") onPresenceChange(sessionId, users!.size);
    })().catch(() => {});
  }

  /** Remove a kicked user's sockets from a session room. */
  async kick(sessionId: string, userId: string) {
    for (const s of await this.io.in(room(sessionId)).fetchSockets()) {
      if ((s.data as SocketData).user.id === userId) {
        s.emit("kicked", { sessionId });
        s.leave(room(sessionId));
      }
    }
    this.presence.get(sessionId)?.delete(userId);
    this.broadcast(sessionId);
  }
}
