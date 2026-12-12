import { create } from "zustand";
import { io, type Socket } from "socket.io-client";
import type { LogEntry, SessionState } from "../lib/types";

type Ack = { ok: boolean; error?: string; [k: string]: unknown };

interface PlayStore {
  sessionId: string | null;
  socket: Socket | null;
  connected: boolean;
  joinError: string | null;
  kicked: boolean;
  state: SessionState | null;
  log: LogEntry[];
  /** GM narration streaming in right now. */
  streaming: string;
  revising: boolean;
  /** Exploration action window deadline (ms epoch). */
  windowDeadline: number | null;
  connect(sessionId: string): void;
  disconnect(): void;
  emit(event: string, payload: unknown): Promise<Ack>;
}

function mergeLog(log: LogEntry[], entry: LogEntry): LogEntry[] {
  if (log.some((e) => e.id === entry.id)) return log;
  const next = [...log, entry];
  if (next.length > 1 && next[next.length - 2].seq > entry.seq) next.sort((a, b) => a.seq - b.seq);
  return next;
}

export const usePlay = create<PlayStore>((set, get) => ({
  sessionId: null,
  socket: null,
  connected: false,
  joinError: null,
  kicked: false,
  state: null,
  log: [],
  streaming: "",
  revising: false,
  windowDeadline: null,

  connect(sessionId) {
    const existing = get().socket;
    if (existing && get().sessionId === sessionId) return;
    existing?.disconnect();
    const socket = io({ path: "/socket.io", withCredentials: true, transports: ["websocket", "polling"] });
    set({ sessionId, socket, state: null, log: [], streaming: "", joinError: null, kicked: false, windowDeadline: null });

    const join = () =>
      socket.emit("session:join", { sessionId }, (r: Ack) => {
        if (!r.ok) return set({ joinError: r.error ?? "Couldn't join the session." });
        set({ state: r.state as SessionState, log: r.log as LogEntry[], joinError: null });
      });

    socket.on("connect", () => {
      set({ connected: true });
      join();
    });
    socket.on("disconnect", () => set({ connected: false }));
    socket.on("connect_error", (e) => set({ connected: false, joinError: e.message === "unauthorized" ? "Your sign-in expired. Sign in again." : null }));
    socket.on("state", (s: SessionState) => set({ state: s }));
    socket.on("log", (e: LogEntry) => set((st) => ({ log: mergeLog(st.log, e) })));
    socket.on("log:rewind", ({ toSeq }: { toSeq: number }) => set((st) => ({ log: st.log.filter((e) => e.seq <= toSeq), streaming: "" })));
    socket.on("gm:delta", ({ delta }: { delta: string }) => set((st) => ({ streaming: st.streaming + delta })));
    socket.on("gm:draft", (d: { reset?: boolean; revising?: boolean; done?: boolean }) => {
      if (d.reset) set({ streaming: "", revising: Boolean(d.revising) });
      if (d.done) set({ streaming: "", revising: false });
    });
    socket.on("window", ({ deadline }: { deadline: number }) => set({ windowDeadline: deadline }));
    socket.on("kicked", () => {
      set({ kicked: true });
      socket.disconnect();
    });
  },

  disconnect() {
    const s = get().socket;
    if (s) {
      s.emit("session:leave", {}, () => {});
      s.disconnect();
    }
    set({ socket: null, sessionId: null, state: null, log: [], connected: false });
  },

  emit(event, payload) {
    const s = get().socket;
    if (!s) return Promise.resolve({ ok: false, error: "Not connected." });
    return new Promise((resolve) => {
      const t = setTimeout(() => resolve({ ok: false, error: "The server didn't answer. Check your connection." }), 15000);
      s.emit(event, payload, (r: Ack) => {
        clearTimeout(t);
        resolve(r);
      });
    });
  },
}));
