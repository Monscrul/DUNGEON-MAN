import { ABILITIES, CLASSES, PERKS, SKILLS, formatMod, type Character, type DerivedStats, type Skill } from "@dm/shared";
import { Badge, Bar, Stat } from "./ui";

export function StatBlock({ character: c, stats, compact }: { character: Character; stats: DerivedStats; compact?: boolean }) {
  const cls = CLASSES[c.classId];
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
        {ABILITIES.map((a) => (
          <Stat key={a} label={a.toUpperCase()} value={formatMod(stats.mods[a])} sub={stats.scores[a]} />
        ))}
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="rounded-lg bg-ink-800 px-3 py-2">
          <div className="flex justify-between text-[0.65rem] font-semibold uppercase tracking-wider text-ink-400">
            <span>HP</span>
            <span className="tabular-nums text-ink-200">
              {c.hp}
              {c.tempHp > 0 && <span className="text-sky-400"> +{c.tempHp}</span>} / {stats.maxHp}
            </span>
          </div>
          <Bar value={c.hp} max={stats.maxHp} className="mt-2" />
        </div>
        <div className="rounded-lg bg-ink-800 px-3 py-2">
          <div className="flex justify-between text-[0.65rem] font-semibold uppercase tracking-wider text-ink-400">
            <span>Focus</span>
            <span className="tabular-nums text-ink-200">
              {c.focus} / {stats.maxFocus}
            </span>
          </div>
          <Bar value={c.focus} max={stats.maxFocus} tone="purple" className="mt-2" />
        </div>
        <Stat label="Defense" value={stats.defense} />
        <Stat label="Initiative" value={formatMod(stats.initiative)} sub={`Prof ${formatMod(stats.proficiency)}`} />
      </div>

      {c.conditions.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {c.conditions.map((x) => (
            <Badge key={x.name} tone="red" className="text-sm">
              {x.name}
              {x.note && <span className="text-ink-300"> · {x.note}</span>}
            </Badge>
          ))}
        </div>
      )}

      <div className={compact ? "space-y-4" : "grid gap-5 md:grid-cols-2"}>
        <section>
          <h3 className="mb-2 text-sm font-semibold uppercase tracking-wider text-ink-400">Attacks</h3>
          <ul className="space-y-1 text-sm">
            {stats.attacks.map((a) => (
              <li key={a.name} className="flex justify-between gap-2 rounded bg-ink-800 px-2 py-1">
                <span>{a.name}</span>
                <span className="font-mono text-xs text-ink-200">
                  {formatMod(a.bonus)} to hit · {a.damage} {a.damageType}
                </span>
              </li>
            ))}
            {stats.spellAttack !== null && (
              <li className="flex justify-between gap-2 rounded bg-ink-800 px-2 py-1">
                <span>Spells</span>
                <span className="font-mono text-xs text-ink-200">
                  {formatMod(stats.spellAttack)} to hit · DC {stats.spellDc}
                </span>
              </li>
            )}
          </ul>
          <h3 className="mt-4 mb-2 text-sm font-semibold uppercase tracking-wider text-ink-400">Saves</h3>
          <div className="grid grid-cols-3 gap-1 text-sm">
            {ABILITIES.map((a) => (
              <div key={a} className={`rounded px-2 py-1 ${cls.saves.includes(a) ? "bg-gold-700/25 text-gold-300" : "bg-ink-800"}`}>
                {a.toUpperCase()} {formatMod(stats.saves[a])}
              </div>
            ))}
          </div>
          {(stats.perk || stats.resistances.length > 0) && (
            <div className="mt-4 space-y-1 text-sm">
              {stats.perk && PERKS[stats.perk] && (
                <p>
                  <span className="text-gold-300">{PERKS[stats.perk].name}.</span> <span className="text-ink-300">{PERKS[stats.perk].description}</span>
                </p>
              )}
              {stats.resistances.length > 0 && <p className="text-ink-300">Resistant to {stats.resistances.join(", ")}.</p>}
            </div>
          )}
        </section>
        <section>
          <h3 className="mb-2 text-sm font-semibold uppercase tracking-wider text-ink-400">Skills</h3>
          <div className="grid grid-cols-2 gap-1 text-sm">
            {(Object.keys(SKILLS) as Skill[]).map((s) => (
              <div key={s} className={`flex justify-between rounded px-2 py-1 ${stats.trainedSkills.includes(s) ? "bg-gold-700/25 text-gold-300" : "bg-ink-800"}`}>
                <span>{SKILLS[s].name}</span>
                <span className="font-mono">{formatMod(stats.skills[s])}</span>
              </div>
            ))}
          </div>
        </section>
      </div>

      <section>
        <h3 className="mb-2 text-sm font-semibold uppercase tracking-wider text-ink-400">Abilities</h3>
        <ul className="space-y-2">
          {c.abilities.map((id) => {
            const a = cls.abilities.find((x) => x.id === id);
            if (!a) return null;
            return (
              <li key={id} className="rounded-lg bg-ink-800 px-3 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-parchment">{a.name}</span>
                  {a.focusCost > 0 ? <Badge tone="purple">{a.focusCost} Focus</Badge> : <Badge tone="green">At will</Badge>}
                  {a.dice && <Badge tone="red">{a.dice}</Badge>}
                </div>
                <p className="mt-0.5 text-sm text-ink-300">{a.description}</p>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
