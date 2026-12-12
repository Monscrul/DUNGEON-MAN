import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  ABILITIES,
  ABILITY_NAMES,
  CLASSES,
  buildScores,
  pendingChoices,
  scoreCapForLevel,
  type Ability,
  type Character,
} from "@dm/shared";
import { post } from "../lib/api";
import { Badge, Button, ErrorText, Modal, cx } from "./ui";

/** Spend earned level-up choices: a new class ability and/or an ability score increase. */
export function LevelUpModal({ character, open, onClose }: { character: Character; open: boolean; onClose: () => void }) {
  const pending = pendingChoices(character);
  const cls = CLASSES[character.classId];
  const [ability, setAbility] = useState<string>("");
  const [asi, setAsi] = useState<Partial<Record<Ability, number>>>({});
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  const scores = buildScores(character);
  const cap = scoreCapForLevel(character.level);
  const asiTotal = Object.values(asi).reduce((s, v) => s + (v ?? 0), 0);
  const needsAsi = pending.asiLevels.length > 0;
  const needsAbility = pending.abilityPicks > 0;
  const nothingToChoose = !needsAsi && !needsAbility;
  const ready = nothingToChoose || ((!needsAbility || ability) && (!needsAsi || asiTotal === 2));

  function bump(a: Ability, delta: number) {
    setAsi((cur) => {
      const v = (cur[a] ?? 0) + delta;
      const next = { ...cur, [a]: v };
      if (v <= 0) delete next[a];
      const total = Object.values(next).reduce((s, x) => s + (x ?? 0), 0);
      if (v > 2 || total > 2 || scores[a] + v > cap) return cur;
      return next;
    });
  }

  async function apply() {
    setBusy(true);
    setError(null);
    try {
      await post(`/api/characters/${character.id}/level-up`, {
        newAbility: needsAbility ? ability : undefined,
        asi: needsAsi ? asi : undefined,
      });
      await qc.invalidateQueries({ queryKey: ["character", character.id] });
      await qc.invalidateQueries({ queryKey: ["characters"] });
      setAbility("");
      setAsi({});
      onClose();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={`${character.name} reached level ${character.level}!`} wide>
      <p className="text-sm text-ink-300">
        Your maximum HP and Focus already went up. {nothingToChoose ? "There are no other choices at this level." : "Make your choices below."}
      </p>

      {needsAbility && (
        <section className="mt-5">
          <h3 className="mb-2 text-lg">Learn a new ability</h3>
          <div className="grid gap-2">
            {cls.abilities
              .filter((a) => a.minLevel <= character.level && !character.abilities.includes(a.id))
              .map((a) => (
                <button
                  key={a.id}
                  onClick={() => setAbility(a.id)}
                  className={cx("rounded-lg border px-3 py-2 text-left", ability === a.id ? "border-gold-500 bg-gold-700/15" : "border-ink-600 hover:border-ink-400")}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-parchment">{a.name}</span>
                    {a.focusCost > 0 ? <Badge tone="purple">{a.focusCost} Focus</Badge> : <Badge tone="green">At will</Badge>}
                    {a.dice && <Badge tone="red">{a.dice}</Badge>}
                  </div>
                  <p className="mt-1 text-sm text-ink-300">{a.description}</p>
                </button>
              ))}
          </div>
        </section>
      )}

      {needsAsi && (
        <section className="mt-5">
          <h3 className="mb-1 text-lg">Ability score increase</h3>
          <p className="mb-2 text-sm text-ink-300">
            Add +2 to one score, or +1 to two. Maximum {cap} at level {character.level}. ({2 - asiTotal} left)
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            {ABILITIES.map((a) => (
              <div key={a} className="flex items-center justify-between rounded-lg bg-ink-800 px-3 py-2">
                <span>{ABILITY_NAMES[a]}</span>
                <div className="flex items-center gap-2">
                  <button className="size-7 rounded bg-ink-700 disabled:opacity-30" disabled={!asi[a]} onClick={() => bump(a, -1)} aria-label={`Lower ${ABILITY_NAMES[a]}`}>
                    −
                  </button>
                  <span className="w-14 text-center font-mono tabular-nums">
                    {scores[a] + (asi[a] ?? 0)}
                    {asi[a] ? <span className="text-moss-400"> +{asi[a]}</span> : null}
                  </span>
                  <button
                    className="size-7 rounded bg-ink-700 disabled:opacity-30"
                    disabled={asiTotal >= 2 || scores[a] + (asi[a] ?? 0) >= cap}
                    onClick={() => bump(a, 1)}
                    aria-label={`Raise ${ABILITY_NAMES[a]}`}
                  >
                    +
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <div className="mt-5">
        <ErrorText error={error} />
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          Later
        </Button>
        <Button variant="primary" disabled={!ready} busy={busy} onClick={apply}>
          {nothingToChoose ? "Got it" : "Confirm"}
        </Button>
      </div>
    </Modal>
  );
}
