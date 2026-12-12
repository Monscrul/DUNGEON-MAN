import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams } from "react-router-dom";
import {
  ABILITIES,
  ABILITY_BLURBS,
  ABILITY_NAMES,
  ANCESTRIES,
  ANCESTRY_IDS,
  CLASSES,
  CLASS_IDS,
  ITEM_CATALOG,
  LEVEL1_SCORE_CAP,
  PERKS,
  POINT_BUY_BUDGET,
  POINT_BUY_COST,
  POINT_BUY_MAX,
  POINT_BUY_MIN,
  SKILLS,
  STARTING_ABILITY_PICKS,
  abilityMod,
  addScores,
  ancestryBonuses,
  ancestryPerk,
  emptyScores,
  formatMod,
  pointBuyTotal,
  skillPicksAllowed,
  validateDraft,
  type Ability,
  type AncestryId,
  type CharacterDraft,
  type ClassId,
  type DerivedStats,
  type Skill,
} from "@dm/shared";
import { get, post, put } from "../lib/api";
import type { OwnedCharacter } from "../lib/types";
import { Badge, Button, Card, ErrorText, Field, Input, PageHeader, Portrait, Select, Textarea, cx } from "../components/ui";

type Step = "concept" | "ancestry" | "class" | "scores" | "skills" | "abilities" | "story";
const STEPS: { id: Step; label: string }[] = [
  { id: "concept", label: "Concept" },
  { id: "ancestry", label: "Ancestry" },
  { id: "class", label: "Class" },
  { id: "scores", label: "Ability scores" },
  { id: "skills", label: "Skills" },
  { id: "abilities", label: "Abilities & gear" },
  { id: "story", label: "Story" },
];

function initialDraft(): CharacterDraft {
  return {
    name: "",
    pronouns: "",
    portraitUrl: "",
    appearance: "",
    personality: "",
    ideals: "",
    flaws: "",
    backstory: "",
    ancestry: "human",
    customAncestryName: "",
    ancestryBonuses: { plus2: "str", plus1: "con" },
    customPerk: undefined,
    classId: "warrior",
    baseScores: { str: 15, dex: 13, con: 14, int: 8, wis: 12, cha: 10 },
    skills: [],
    abilities: [],
    kitId: CLASSES.warrior.startingKits[0].id,
  };
}

/** Resize an uploaded image to a small square-ish data URL so it's cheap to store. */
async function imageToDataUrl(file: File, max = 320): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.85);
}

export default function CharacterBuilderPage() {
  const { id } = useParams();
  const rebuilding = Boolean(id);
  const [draft, setDraft] = useState<CharacterDraft>(initialDraft);
  const [step, setStep] = useState<Step>("concept");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<DerivedStats | null>(null);
  const qc = useQueryClient();
  const nav = useNavigate();

  const existing = useQuery({
    queryKey: ["character", id],
    queryFn: () => get<{ character: OwnedCharacter }>(`/api/characters/${id}`),
    enabled: rebuilding,
  });
  useEffect(() => {
    const c = existing.data?.character;
    if (!c) return;
    setDraft({
      name: c.name, pronouns: c.pronouns, portraitUrl: c.portraitUrl, appearance: c.appearance, personality: c.personality, ideals: c.ideals, flaws: c.flaws,
      backstory: c.backstory, ancestry: c.ancestry, customAncestryName: c.customAncestryName, ancestryBonuses: c.ancestryBonuses ?? { plus2: "str", plus1: "con" },
      customPerk: c.customPerk, classId: c.classId, baseScores: c.baseScores, skills: c.skills, abilities: c.abilities, kitId: c.kitId,
    });
  }, [existing.data]);

  const set = <K extends keyof CharacterDraft>(k: K, v: CharacterDraft[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const cls = CLASSES[draft.classId];
  const anc = ANCESTRIES[draft.ancestry];
  const errors = useMemo(() => validateDraft(draft), [draft]);
  const finalScores = addScores(draft.baseScores, ancestryBonuses(draft));
  const spent = pointBuyTotal(draft.baseScores);
  const picks = skillPicksAllowed(draft);

  // Live derived-stat preview from the server (same rules engine the game uses).
  useEffect(() => {
    if (errors.length) return setPreview(null);
    const t = setTimeout(() => {
      post<{ ok: boolean; preview?: { stats: DerivedStats } }>("/api/characters/validate", draft)
        .then((r) => setPreview(r.ok && r.preview ? r.preview.stats : null))
        .catch(() => setPreview(null));
    }, 300);
    return () => clearTimeout(t);
  }, [draft, errors.length]);

  function chooseClass(classId: ClassId) {
    setDraft((d) => ({ ...d, classId, skills: [], abilities: [], kitId: CLASSES[classId].startingKits[0].id }));
  }

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const r = rebuilding
        ? await put<{ character: OwnedCharacter }>(`/api/characters/${id}/build`, draft)
        : await post<{ character: OwnedCharacter }>("/api/characters", draft);
      await qc.invalidateQueries({ queryKey: ["characters"] });
      await qc.invalidateQueries({ queryKey: ["character", r.character.id] });
      nav(`/characters/${r.character.id}`);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  const stepIndex = STEPS.findIndex((s) => s.id === step);

  return (
    <div>
      <PageHeader title={rebuilding ? `Rebuild ${draft.name || "character"}` : "Create a character"} subtitle="Every score is capped at 17 at level 1. The server checks the build too." />
      <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
        <div className="min-w-0">
          <ol className="mb-5 flex gap-1 overflow-x-auto scroll-thin">
            {STEPS.map((s, i) => (
              <li key={s.id}>
                <button
                  onClick={() => setStep(s.id)}
                  className={cx(
                    "shrink-0 rounded-full px-3 py-1 text-sm transition-colors",
                    step === s.id ? "bg-gold-500 text-ink-950" : i < stepIndex ? "bg-ink-700 text-ink-100" : "bg-ink-800 text-ink-400 hover:text-ink-100",
                  )}
                >
                  {i + 1}. {s.label}
                </button>
              </li>
            ))}
          </ol>

          <Card className="p-5">
            {step === "concept" && (
              <div className="grid gap-4 sm:grid-cols-[auto_1fr]">
                <div className="flex flex-col items-center gap-2">
                  <Portrait url={draft.portraitUrl} name={draft.name || "?"} className="size-28" />
                  <label className="cursor-pointer text-sm text-gold-400 hover:underline">
                    Upload portrait
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (f) set("portraitUrl", await imageToDataUrl(f));
                      }}
                    />
                  </label>
                  {draft.portraitUrl && (
                    <button className="text-xs text-ink-400 hover:text-ink-100" onClick={() => set("portraitUrl", "")}>
                      Remove
                    </button>
                  )}
                </div>
                <div className="space-y-4">
                  <Field label="Name">
                    <Input value={draft.name} onChange={(e) => set("name", e.target.value)} maxLength={60} placeholder="Aria Thornwood" autoFocus />
                  </Field>
                  <Field label="Pronouns" hint="Optional. The GM will use these.">
                    <Input value={draft.pronouns} onChange={(e) => set("pronouns", e.target.value)} maxLength={30} placeholder="she/her, he/him, they/them…" />
                  </Field>
                  <Field label="Portrait image URL" hint="Or upload a picture on the left.">
                    <Input value={draft.portraitUrl.startsWith("data:") ? "" : draft.portraitUrl} onChange={(e) => set("portraitUrl", e.target.value)} placeholder="https://…" />
                  </Field>
                </div>
              </div>
            )}

            {step === "ancestry" && (
              <div className="space-y-5">
                <div className="grid gap-2 sm:grid-cols-2">
                  {ANCESTRY_IDS.map((a) => {
                    const def = ANCESTRIES[a];
                    return (
                      <Choice key={a} selected={draft.ancestry === a} onClick={() => set("ancestry", a as AncestryId)} title={def.name}>
                        <p>{def.description}</p>
                        <p className="mt-1 text-xs text-ink-400">
                          {def.bonuses ? `+2 ${ABILITY_NAMES[def.bonuses.plus2]}, +1 ${ABILITY_NAMES[def.bonuses.plus1]}` : "Choose your +2 and +1"}
                          {def.perk ? ` · ${PERKS[def.perk].name}` : " · Choose a perk"}
                        </p>
                      </Choice>
                    );
                  })}
                </div>
                {!anc.bonuses && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="+2 to">
                      <Select value={draft.ancestryBonuses?.plus2} onChange={(e) => set("ancestryBonuses", { plus1: draft.ancestryBonuses?.plus1 ?? "con", plus2: e.target.value as Ability })}>
                        {ABILITIES.map((a) => (
                          <option key={a} value={a}>
                            {ABILITY_NAMES[a]}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label="+1 to">
                      <Select value={draft.ancestryBonuses?.plus1} onChange={(e) => set("ancestryBonuses", { plus2: draft.ancestryBonuses?.plus2 ?? "str", plus1: e.target.value as Ability })}>
                        {ABILITIES.map((a) => (
                          <option key={a} value={a}>
                            {ABILITY_NAMES[a]}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  </div>
                )}
                {draft.ancestry === "custom" && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Name your people">
                      <Input value={draft.customAncestryName} onChange={(e) => set("customAncestryName", e.target.value)} maxLength={40} placeholder="Tidewalker" />
                    </Field>
                    <Field label="Perk">
                      <Select value={draft.customPerk ?? ""} onChange={(e) => set("customPerk", e.target.value || undefined)}>
                        <option value="">Choose a perk…</option>
                        {Object.values(PERKS).map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  </div>
                )}
                {ancestryPerk(draft) && (
                  <p className="text-sm text-ink-300">
                    <span className="text-gold-300">{PERKS[ancestryPerk(draft)!].name}:</span> {PERKS[ancestryPerk(draft)!].description}
                  </p>
                )}
              </div>
            )}

            {step === "class" && (
              <div className="grid gap-2 sm:grid-cols-2">
                {CLASS_IDS.map((c) => {
                  const def = CLASSES[c];
                  return (
                    <Choice key={c} selected={draft.classId === c} onClick={() => chooseClass(c)} title={def.name}>
                      <p>{def.tagline}</p>
                      <p className="mt-1 text-xs text-ink-400">
                        Key: {def.primary.map((a) => ABILITY_NAMES[a]).join(", ")} · HP {def.baseHp} · {def.armor === "none" ? "No armor" : `${def.armor} armor`}
                        {def.shields ? ", shields" : ""}
                        {def.spellAbility ? ` · casts with ${ABILITY_NAMES[def.spellAbility]}` : ""}
                      </p>
                    </Choice>
                  );
                })}
              </div>
            )}

            {step === "scores" && (
              <div>
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                  <p className="text-sm text-ink-300">
                    Every score starts at {POINT_BUY_MIN}. Spend {POINT_BUY_BUDGET} points to raise them, up to {POINT_BUY_MAX} before ancestry bonuses. Higher scores cost more.
                  </p>
                  <Badge tone={spent > POINT_BUY_BUDGET ? "red" : spent === POINT_BUY_BUDGET ? "green" : "gold"} className="text-sm">
                    {POINT_BUY_BUDGET - spent} points left
                  </Badge>
                </div>
                <div className="grid gap-2">
                  {ABILITIES.map((a) => {
                    const base = draft.baseScores[a];
                    const bonus = finalScores[a] - base;
                    const nextCost = base < POINT_BUY_MAX ? POINT_BUY_COST[base + 1] - POINT_BUY_COST[base] : null;
                    const primary = cls.primary.includes(a);
                    return (
                      <div key={a} className="grid grid-cols-[1fr_auto_auto] items-center gap-3 rounded-lg bg-ink-800 px-3 py-2 sm:grid-cols-[1fr_auto_auto_auto]">
                        <div className="min-w-0">
                          <div className="font-medium">
                            {ABILITY_NAMES[a]} {primary && <Badge tone="gold">Key for {cls.name}</Badge>}
                          </div>
                          <div className="hidden text-xs text-ink-400 sm:block">{ABILITY_BLURBS[a]}</div>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            className="size-8 rounded-md bg-ink-700 hover:bg-ink-600 disabled:opacity-30"
                            disabled={base <= POINT_BUY_MIN}
                            onClick={() => set("baseScores", { ...draft.baseScores, [a]: base - 1 })}
                            aria-label={`Lower ${ABILITY_NAMES[a]}`}
                          >
                            −
                          </button>
                          <span className="w-8 text-center font-mono tabular-nums">{base}</span>
                          <button
                            className="size-8 rounded-md bg-ink-700 hover:bg-ink-600 disabled:opacity-30"
                            disabled={base >= POINT_BUY_MAX || spent + (nextCost ?? 99) > POINT_BUY_BUDGET}
                            onClick={() => set("baseScores", { ...draft.baseScores, [a]: base + 1 })}
                            aria-label={`Raise ${ABILITY_NAMES[a]}`}
                            title={nextCost ? `Costs ${nextCost}` : undefined}
                          >
                            +
                          </button>
                        </div>
                        <div className="hidden w-14 text-center text-sm text-moss-400 sm:block">{bonus ? `+${bonus}` : ""}</div>
                        <div className="w-20 text-right">
                          <span className={cx("font-serif text-xl tabular-nums", finalScores[a] > LEVEL1_SCORE_CAP ? "text-blood-400" : "text-parchment")}>{finalScores[a]}</span>
                          <span className="ml-1.5 text-sm text-ink-300">{formatMod(abilityMod(finalScores[a]))}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div className="mt-3 flex gap-2">
                  <Button size="sm" variant="ghost" onClick={() => set("baseScores", emptyScores())}>
                    Reset to 8s
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => set("baseScores", standardArrayFor(draft.classId))}>
                    Suggested for {cls.name}
                  </Button>
                </div>
              </div>
            )}

            {step === "skills" && (
              <div>
                <p className="mb-3 text-sm text-ink-300">
                  Choose {picks} trained skills. Trained skills add your proficiency bonus.
                  {ancestryPerk(draft) === "versatile" && " (Versatile: one of them can be any skill.)"}
                </p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {(Object.keys(SKILLS) as Skill[]).map((s) => {
                    const onList = cls.skillOptions === "any" || (cls.skillOptions as string[]).includes(s);
                    const chosen = draft.skills.includes(s);
                    const offListChosen = draft.skills.filter((x) => cls.skillOptions !== "any" && !(cls.skillOptions as string[]).includes(x)).length;
                    const allowOff = ancestryPerk(draft) === "versatile" && offListChosen === 0;
                    const disabled = !chosen && (draft.skills.length >= picks || (!onList && !allowOff));
                    return (
                      <button
                        key={s}
                        aria-pressed={chosen}
                        disabled={disabled}
                        onClick={() => set("skills", chosen ? draft.skills.filter((x) => x !== s) : [...draft.skills, s])}
                        className={cx(
                          "flex items-center justify-between rounded-lg border px-3 py-2 text-left transition-colors disabled:opacity-35",
                          chosen ? "border-gold-500 bg-gold-700/15" : "border-ink-600 hover:border-ink-400",
                        )}
                      >
                        <span>
                          {SKILLS[s].name} <span className="text-xs text-ink-400">({ABILITY_NAMES[SKILLS[s].ability].slice(0, 3)})</span>
                        </span>
                        {!onList && <span className="text-xs text-ink-400">off-class</span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {step === "abilities" && (
              <div className="space-y-6">
                <div>
                  <h3 className="mb-2 text-lg">Starting abilities ({draft.abilities.length}/{STARTING_ABILITY_PICKS})</h3>
                  <div className="grid gap-2">
                    {cls.abilities
                      .filter((a) => a.minLevel === 1)
                      .map((a) => {
                        const chosen = draft.abilities.includes(a.id);
                        return (
                          <button
                            key={a.id}
                            aria-pressed={chosen}
                            disabled={!chosen && draft.abilities.length >= STARTING_ABILITY_PICKS}
                            onClick={() => set("abilities", chosen ? draft.abilities.filter((x) => x !== a.id) : [...draft.abilities, a.id])}
                            className={cx(
                              "rounded-lg border px-3 py-2 text-left transition-colors disabled:opacity-35",
                              chosen ? "border-gold-500 bg-gold-700/15" : "border-ink-600 hover:border-ink-400",
                            )}
                          >
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-medium text-parchment">{a.name}</span>
                              <Badge>{a.kind}</Badge>
                              {a.focusCost > 0 ? <Badge tone="purple">{a.focusCost} Focus</Badge> : <Badge tone="green">At will</Badge>}
                              {a.dice && <Badge tone="red">{a.dice}</Badge>}
                            </div>
                            <p className="mt-1 text-sm text-ink-300">{a.description}</p>
                          </button>
                        );
                      })}
                  </div>
                  <p className="mt-2 text-xs text-ink-400">
                    You learn more at levels 3, 5, 7 and 9: {cls.abilities.filter((a) => a.minLevel > 1).map((a) => a.name).join(", ")}.
                  </p>
                </div>
                <div>
                  <h3 className="mb-2 text-lg">Starting kit</h3>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {cls.startingKits.map((k) => (
                      <Choice key={k.id} selected={draft.kitId === k.id} onClick={() => set("kitId", k.id)} title={k.name}>
                        <p>{k.items.map((i) => ITEM_CATALOG[i]?.name ?? i).join(", ")}</p>
                        <p className="mt-1 text-xs text-gold-300">{k.gold} gp</p>
                      </Choice>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {step === "story" && (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Appearance" className="sm:col-span-2">
                  <Textarea value={draft.appearance} onChange={(e) => set("appearance", e.target.value)} maxLength={1000} placeholder="Tall, freckled, a scar through one eyebrow…" />
                </Field>
                <Field label="Personality">
                  <Textarea value={draft.personality} onChange={(e) => set("personality", e.target.value)} maxLength={1000} />
                </Field>
                <Field label="Ideals">
                  <Textarea value={draft.ideals} onChange={(e) => set("ideals", e.target.value)} maxLength={500} />
                </Field>
                <Field label="Flaws">
                  <Textarea value={draft.flaws} onChange={(e) => set("flaws", e.target.value)} maxLength={500} />
                </Field>
                <Field label="Backstory" hint="The GM reads this and may weave it into the adventure." className="sm:col-span-2">
                  <Textarea value={draft.backstory} onChange={(e) => set("backstory", e.target.value)} maxLength={4000} className="min-h-40" />
                </Field>
              </div>
            )}

            <div className="mt-6 flex justify-between gap-2 border-t border-ink-700 pt-4">
              <Button variant="ghost" disabled={stepIndex === 0} onClick={() => setStep(STEPS[stepIndex - 1].id)}>
                Back
              </Button>
              {stepIndex < STEPS.length - 1 ? (
                <Button variant="primary" onClick={() => setStep(STEPS[stepIndex + 1].id)}>
                  Next
                </Button>
              ) : (
                <Button variant="primary" disabled={errors.length > 0} busy={busy} onClick={save}>
                  {rebuilding ? "Save build" : "Create character"}
                </Button>
              )}
            </div>
          </Card>
          <div className="mt-3">
            <ErrorText error={error} />
          </div>
        </div>

        <aside className="lg:sticky lg:top-20 lg:self-start">
          <Card className="p-4">
            <div className="flex items-center gap-3">
              <Portrait url={draft.portraitUrl} name={draft.name || "?"} />
              <div className="min-w-0">
                <div className="truncate font-serif text-lg text-parchment">{draft.name || "Unnamed hero"}</div>
                <div className="text-sm text-ink-300">
                  Level 1 {draft.ancestry === "custom" ? draft.customAncestryName || "Custom" : anc.name} {cls.name}
                </div>
              </div>
            </div>
            <div className="mt-4 grid grid-cols-3 gap-1.5">
              {ABILITIES.map((a) => (
                <div key={a} className="rounded-md bg-ink-800 py-1 text-center">
                  <div className="text-[0.6rem] font-semibold uppercase tracking-wider text-ink-400">{a}</div>
                  <div className="font-serif text-lg tabular-nums">{finalScores[a]}</div>
                  <div className="text-xs text-ink-300">{formatMod(abilityMod(finalScores[a]))}</div>
                </div>
              ))}
            </div>
            {preview && (
              <div className="mt-3 grid grid-cols-3 gap-1.5 text-center text-sm">
                <MiniStat label="HP" value={preview.maxHp} />
                <MiniStat label="Defense" value={preview.defense} />
                <MiniStat label="Focus" value={preview.maxFocus} />
              </div>
            )}
            {preview?.attacks.length ? (
              <div className="mt-3 space-y-1 text-sm">
                {preview.attacks.map((a) => (
                  <div key={a.name} className="flex justify-between text-ink-300">
                    <span>{a.name}</span>
                    <span className="font-mono text-xs">
                      {formatMod(a.bonus)} · {a.damage}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
            {errors.length > 0 && (
              <div className="mt-4 border-t border-ink-700 pt-3">
                <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-ink-400">Still to do</div>
                <ul className="space-y-1 text-sm text-gold-300">
                  {errors.slice(0, 6).map((e) => (
                    <li key={e}>• {e}</li>
                  ))}
                </ul>
              </div>
            )}
          </Card>
        </aside>
      </div>
    </div>
  );
}

function MiniStat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-md bg-ink-800 py-1">
      <div className="text-[0.6rem] font-semibold uppercase tracking-wider text-ink-400">{label}</div>
      <div className="font-serif text-lg tabular-nums">{value}</div>
    </div>
  );
}

function Choice({ selected, onClick, title, children }: { selected: boolean; onClick: () => void; title: string; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={selected}
      className={cx(
        "rounded-lg border p-3 text-left text-sm text-ink-200 transition-colors",
        selected ? "border-gold-500 bg-gold-700/15" : "border-ink-600 hover:border-ink-400",
      )}
    >
      <div className="mb-1 font-serif text-lg text-parchment">{title}</div>
      {children}
    </button>
  );
}

/** A legal 27-point spread that favors the class's key abilities. */
function standardArrayFor(classId: ClassId) {
  const order: Record<ClassId, Ability[]> = {
    warrior: ["str", "con", "dex", "wis", "cha", "int"],
    rogue: ["dex", "con", "int", "wis", "cha", "str"],
    mage: ["int", "con", "dex", "wis", "cha", "str"],
    cleric: ["wis", "con", "str", "cha", "dex", "int"],
    ranger: ["dex", "wis", "con", "str", "int", "cha"],
    bard: ["cha", "dex", "con", "wis", "int", "str"],
  };
  const values = [15, 14, 13, 12, 10, 8]; // 9+7+5+4+2+0 = 27
  const s = emptyScores();
  order[classId].forEach((a, i) => (s[a] = values[i]));
  return s;
}
