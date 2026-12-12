import { cx } from "../components/ui";
import { usePlay } from "./store";

export function InitiativeBar() {
  const combat = usePlay((s) => s.state?.live.combat);
  const party = usePlay((s) => s.state?.party ?? []);
  if (!combat?.active) return null;
  return (
    <div className="border-b border-blood-700/50 bg-blood-700/10 px-4 py-2">
      <div className="mx-auto flex max-w-3xl items-center gap-3">
        <span className="shrink-0 text-xs font-semibold uppercase tracking-wider text-blood-400">Round {combat.round}</span>
        <ol className="flex gap-1.5 overflow-x-auto scroll-thin">
          {combat.order.map((c, i) => {
            const active = i === combat.turnIndex;
            const monster = c.kind === "monster" ? combat.monsters.find((m) => m.id === c.id) : null;
            const pc = c.kind === "pc" ? party.find((p) => p.character.id === c.id) : null;
            const down = monster?.defeated || (pc && pc.character.hp <= 0);
            const hp = monster ? `${monster.hp}/${monster.maxHp}` : pc ? `${pc.character.hp}/${pc.stats.maxHp}` : "";
            return (
              <li
                key={c.id}
                className={cx(
                  "shrink-0 rounded-md border px-2 py-1 text-xs",
                  active ? "border-gold-500 bg-gold-700/30 text-parchment" : "border-ink-700 bg-ink-850 text-ink-300",
                  down && "line-through opacity-40",
                )}
                title={`Initiative ${c.initiative}`}
              >
                <span className={c.kind === "monster" ? "text-blood-400" : "text-sky-400"}>{c.kind === "monster" ? "◆" : "●"}</span> {c.name}
                <span className="ml-1 tabular-nums text-ink-400">{hp}</span>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
