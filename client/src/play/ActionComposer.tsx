import { useEffect, useRef, useState } from "react";
import { Button, cx } from "../components/ui";
import { usePlay } from "./store";

/**
 * In-character action box. Drafts sync to the server as you type (so a dropped
 * connection doesn't lose them) and "Ready" tells the GM you're done.
 * Out-of-character chat goes to the other players and never to the GM.
 */
export function ActionComposer({ myCharacterId, myUserId }: { myCharacterId: string | null; myUserId: string }) {
  const state = usePlay((s) => s.state);
  const emit = usePlay((s) => s.emit);
  const windowDeadline = usePlay((s) => s.windowDeadline);
  const [mode, setMode] = useState<"ic" | "ooc">("ic");
  const [text, setText] = useState("");
  const [ooc, setOoc] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const lastSent = useRef<{ text: string; ready: boolean }>({ text: "", ready: false });
  const syncTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const live = state?.live;
  const serverDraft = myCharacterId ? live?.drafts[myCharacterId] : undefined;
  const ready = Boolean(serverDraft?.ready);
  const status = state?.session.status;
  const combat = live?.combat;
  const current = combat?.active ? combat.order[combat.turnIndex] : null;
  const myTurn = !combat?.active || current?.id === myCharacterId;
  const gmBusy = live?.gmStatus === "thinking" || live?.gmStatus === "waiting_roll" || live?.gmStatus === "verifying";
  const canAct = status === "live" && Boolean(myCharacterId) && myTurn;

  // Keep the box in step with the server: clear after the GM used the action, restore after an undo/reconnect.
  useEffect(() => {
    const serverText = serverDraft?.text ?? "";
    if (!serverText && lastSent.current.ready) {
      setText("");
      lastSent.current = { text: "", ready: false };
    } else if (serverText && !text) {
      setText(serverText);
      lastSent.current = { text: serverText, ready: Boolean(serverDraft?.ready) };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverDraft?.text, serverDraft?.ready]);

  useEffect(() => {
    if (!windowDeadline) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [windowDeadline]);

  async function sync(nextText: string, nextReady: boolean) {
    lastSent.current = { text: nextText, ready: nextReady };
    const r = await emit("draft", { text: nextText, ready: nextReady });
    setError(r.ok ? null : (r.error ?? "Couldn't send."));
  }

  function onType(v: string) {
    setText(v);
    if (syncTimer.current) clearTimeout(syncTimer.current);
    syncTimer.current = setTimeout(() => void sync(v, false), 600);
  }

  async function toggleReady() {
    if (syncTimer.current) clearTimeout(syncTimer.current);
    if (!ready && !text.trim()) return;
    await sync(text.trim(), !ready);
  }

  async function sendOoc() {
    if (!ooc.trim()) return;
    const r = await emit("ooc", { text: ooc.trim() });
    if (r.ok) setOoc("");
    else setError(r.error ?? "Couldn't send.");
  }

  const others = (state?.party ?? []).filter((p) => p.ownerId !== myUserId && p.connected);
  const secondsLeft = windowDeadline ? Math.max(0, Math.ceil((windowDeadline - now) / 1000)) : null;

  let hint = "What does your character do or say?";
  if (!myCharacterId) hint = "You're running this game without a character. Use the host tools, or chat out of character.";
  else if (status === "lobby") hint = "The session hasn't started yet.";
  else if (status === "paused") hint = "The session is paused.";
  else if (status === "ended") hint = "This session has ended.";
  else if (combat?.active && !myTurn) hint = `Waiting for ${current?.name}'s turn…`;
  else if (combat?.active) hint = "Your turn! Attack, cast, move, or try something clever.";

  return (
    <div className="border-t border-ink-700 bg-ink-900/95 px-4 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <div className="mx-auto max-w-3xl">
        <div className="mb-2 flex items-center gap-2 text-xs">
          <button onClick={() => setMode("ic")} className={cx("rounded-md px-2 py-1", mode === "ic" ? "bg-ink-700 text-parchment" : "text-ink-400 hover:text-ink-100")}>
            In character
          </button>
          <button onClick={() => setMode("ooc")} className={cx("rounded-md px-2 py-1", mode === "ooc" ? "bg-ink-700 text-parchment" : "text-ink-400 hover:text-ink-100")}>
            Table chat
          </button>
          <div className="ml-auto flex items-center gap-2 text-ink-400">
            {!combat?.active &&
              others.map((p) => {
                const d = live?.drafts[p.character.id];
                return (
                  <span key={p.character.id} className={cx("rounded px-1.5 py-0.5", d?.ready ? "bg-moss-500/15 text-moss-400" : d?.text ? "bg-ink-800 text-ink-300" : "")} title={d?.ready ? d.text : undefined}>
                    {p.character.name} {d?.ready ? "✓" : d?.text ? "✎" : "…"}
                  </span>
                );
              })}
            {secondsLeft !== null && secondsLeft > 0 && !combat?.active && <span className="tabular-nums">GM acts in {secondsLeft}s</span>}
          </div>
        </div>
        {mode === "ic" ? (
          <div className="flex items-end gap-2">
            <textarea
              value={text}
              onChange={(e) => onType(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  void toggleReady();
                }
              }}
              disabled={!canAct || ready}
              rows={2}
              maxLength={2000}
              placeholder={hint}
              className="min-h-[3.25rem] flex-1 resize-none rounded-xl border border-ink-600 bg-ink-850 px-3 py-2 font-serif text-ink-100 placeholder:font-sans placeholder:text-sm placeholder:text-ink-500 focus:border-gold-600 focus:outline-none disabled:opacity-60"
              aria-label="Your action"
            />
            <Button variant={ready ? "secondary" : "primary"} size="lg" disabled={!canAct || (!ready && !text.trim()) || (gmBusy && !ready)} onClick={toggleReady} title="Ctrl/⌘ + Enter">
              {ready ? "Edit" : combat?.active ? "Act" : "Ready"}
            </Button>
          </div>
        ) : (
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void sendOoc();
            }}
          >
            <input
              value={ooc}
              onChange={(e) => setOoc(e.target.value)}
              maxLength={1000}
              placeholder="Talk to the table. The GM never sees this."
              className="flex-1 rounded-xl border border-ink-600 bg-ink-850 px-3 py-2 text-sm text-ink-100 placeholder:text-ink-500 focus:border-gold-600 focus:outline-none"
            />
            <Button type="submit" disabled={!ooc.trim()}>
              Send
            </Button>
          </form>
        )}
        {ready && mode === "ic" && <p className="mt-1 text-xs text-moss-400">Ready. The GM will resolve when everyone is ready{combat?.active ? "" : " or the timer runs out"}.</p>}
        {error && <p className="mt-1 text-xs text-blood-400">{error}</p>}
      </div>
    </div>
  );
}
