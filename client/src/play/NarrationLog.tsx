import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { LogEntry } from "../lib/types";
import { Markdown } from "../components/Markdown";
import { cx } from "../components/ui";
import { usePlay } from "./store";

const OUTCOME_TONE: Record<string, string> = {
  "CRITICAL SUCCESS": "text-gold-300",
  SUCCESS: "text-moss-400",
  HIT: "text-moss-400",
  CRIT: "text-gold-300",
  FAILURE: "text-blood-400",
  MISS: "text-ink-300",
  "FUMBLE (natural 1)": "text-blood-400",
};

function RollEntry({ e, fresh }: { e: LogEntry; fresh: boolean }) {
  const d = (e.data ?? {}) as { kept?: number; d20?: number[]; total?: number; dc?: number | null; outcome?: string; label?: string; damage?: number };
  if (d.kept === undefined) return <div className="text-sm text-ink-300">🎲 {e.text}</div>;
  const outcome = d.outcome ?? "";
  return (
    <div className="flex items-center gap-3 rounded-lg border border-ink-700 bg-ink-850 px-3 py-2">
      <div
        className={cx(
          "flex size-11 shrink-0 items-center justify-center font-serif text-lg font-bold",
          fresh && "animate-die",
          d.kept === 20 ? "text-gold-300" : d.kept === 1 ? "text-blood-400" : "text-parchment",
        )}
        style={{ clipPath: "polygon(50% 0, 100% 25%, 100% 75%, 50% 100%, 0 75%, 0 25%)", background: "var(--color-ink-700)" }}
        aria-label={`Rolled ${d.kept}`}
      >
        {d.kept}
      </div>
      <div className="min-w-0 text-sm">
        <div className="text-ink-200">{e.text.replace(/: (CRITICAL SUCCESS|SUCCESS|FAILURE|FUMBLE \(natural 1\)|HIT|MISS|CRIT)[^.]*\.?$/, "")}</div>
        <div className="flex flex-wrap gap-x-3 text-xs">
          <span className="text-ink-400">
            total {d.total}
            {d.dc != null && ` vs ${d.dc}`}
            {d.d20 && d.d20.length > 1 && ` · rolled ${d.d20.join(" & ")}`}
          </span>
          <span className={cx("font-semibold", OUTCOME_TONE[outcome] ?? "text-ink-200")}>{outcome}</span>
          {d.damage !== undefined && <span className="text-blood-400">{d.damage} damage</span>}
        </div>
      </div>
    </div>
  );
}

function Entry({ e, fresh, myCharacterId }: { e: LogEntry; fresh: boolean; myCharacterId: string | null }) {
  switch (e.kind) {
    case "narration":
      return <Markdown className="animate-fade-up">{e.text}</Markdown>;
    case "recap":
      return (
        <div className="rounded-xl border border-gold-700/50 bg-gold-700/10 px-4 py-3">
          <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-gold-400">Recap</div>
          <Markdown>{e.text}</Markdown>
        </div>
      );
    case "action":
      return (
        <div className={cx("ml-auto max-w-[85%] rounded-xl px-3 py-2 text-sm", e.characterId === myCharacterId ? "bg-gold-700/25 text-parchment" : "bg-ink-800 text-ink-100")}>
          <span className="font-semibold text-gold-300">{e.authorName}:</span> {e.text}
        </div>
      );
    case "roll":
      return <RollEntry e={e} fresh={fresh} />;
    case "ooc":
      return (
        <div className="text-sm text-ink-400">
          <span className="font-medium text-ink-300">{e.authorName}</span> <span className="text-xs">(out of character)</span>: {e.text}
        </div>
      );
    default:
      return <div className="border-l-2 border-ink-600 pl-3 text-xs text-ink-400">{e.text}</div>;
  }
}

export function NarrationLog({ myCharacterId, showOoc }: { myCharacterId: string | null; showOoc: boolean }) {
  const log = usePlay((s) => s.log);
  const streaming = usePlay((s) => s.streaming);
  const revising = usePlay((s) => s.revising);
  const gmStatus = usePlay((s) => s.state?.live.gmStatus);
  const scroller = useRef<HTMLDivElement>(null);
  const [stick, setStick] = useState(true);
  const [firstSeq] = useState(() => (log.length ? log[log.length - 1].seq : 0));
  const visible = showOoc ? log : log.filter((e) => e.kind !== "ooc");

  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick) el.scrollTop = el.scrollHeight;
  }, [visible.length, streaming, stick, gmStatus]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onScroll = () => setStick(el.scrollHeight - el.scrollTop - el.clientHeight < 80);
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <div ref={scroller} className="relative h-full overflow-y-auto scroll-thin" aria-live="polite">
      <div className="mx-auto max-w-3xl space-y-4 px-4 py-6">
        {visible.length === 0 && !streaming && <p className="py-10 text-center font-serif text-ink-400">The story hasn't begun yet.</p>}
        {visible.map((e) => (
          <Entry key={e.id} e={e} fresh={e.seq > firstSeq} myCharacterId={myCharacterId} />
        ))}
        {streaming && (
          <div className={cx(revising && "opacity-60")}>
            <Markdown>{streaming + " ▍"}</Markdown>
          </div>
        )}
        {!streaming && (gmStatus === "thinking" || gmStatus === "verifying") && (
          <div className="flex items-center gap-2 font-serif italic text-ink-400">
            <span className="inline-flex gap-1">
              <span className="size-1.5 animate-bounce rounded-full bg-gold-500 [animation-delay:-0.3s]" />
              <span className="size-1.5 animate-bounce rounded-full bg-gold-500 [animation-delay:-0.15s]" />
              <span className="size-1.5 animate-bounce rounded-full bg-gold-500" />
            </span>
            {gmStatus === "verifying" ? "The Game Master is checking the story for mistakes…" : "The Game Master is thinking…"}
          </div>
        )}
      </div>
      {!stick && (
        <button
          onClick={() => {
            setStick(true);
            scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
          }}
          className="sticky bottom-3 left-1/2 mx-auto block -translate-x-0 rounded-full bg-ink-700 px-3 py-1 text-xs text-ink-100 shadow-lg"
        >
          ↓ Latest
        </button>
      )}
    </div>
  );
}
