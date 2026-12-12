import { useEffect, useState } from "react";
import { Button } from "../components/ui";
import { usePlay } from "./store";

/** Shown when the GM asks someone to roll. The server rolls; this just says "go". */
export function RollPrompt({ myUserId, isHost }: { myUserId: string; isHost: boolean }) {
  const roll = usePlay((s) => s.state?.live.pendingRoll);
  const emit = usePlay((s) => s.emit);
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!roll) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [roll]);
  useEffect(() => {
    setBusy(false);
    setError(null);
  }, [roll?.id]);

  if (!roll) return null;
  const mine = roll.userId === myUserId;
  const left = Math.max(0, Math.ceil((roll.expiresAt - now) / 1000));

  async function doRoll() {
    setBusy(true);
    const r = await emit("roll", { rollId: roll!.id });
    if (!r.ok) {
      setError(r.error ?? "Couldn't roll.");
      setBusy(false);
    }
  }

  return (
    <div className="border-t border-gold-700/60 bg-gradient-to-r from-gold-700/20 via-ink-850 to-ink-850 px-4 py-3">
      <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-sm text-gold-300">{mine ? "Your roll!" : `${roll.characterName} is rolling`}</div>
          <div className="font-serif text-lg text-parchment">
            {roll.label}
            {roll.dc !== null && roll.kind !== "attack" && <span className="text-ink-300"> · DC {roll.dc}</span>}
            {roll.mode !== "normal" && <span className="text-arcane-400"> · {roll.mode}</span>}
          </div>
          {error && <div className="text-sm text-blood-400">{error}</div>}
        </div>
        {(mine || isHost) && (
          <div className="flex items-center gap-3">
            <span className="text-xs text-ink-400 tabular-nums">{mine ? `auto-rolls in ${left}s` : ""}</span>
            <Button variant="primary" size="lg" className="animate-glow" busy={busy} onClick={doRoll}>
              🎲 {mine ? (roll.mode === "normal" ? "Roll d20" : "Roll 2d20") : `Roll for ${roll.characterName}`}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
