import {
  ABILITIES,
  ABILITY_NAMES,
  ABSOLUTE_SCORE_CAP,
  abilityMod,
  addScores,
  emptyScores,
  scoreCapForLevel,
  validatePointBuy,
  type Ability,
  type AbilityScores,
} from "./abilities.js";
import { ANCESTRIES, PERKS } from "./ancestries.js";
import { ABILITY_GAIN_LEVELS, CLASSES, STARTING_ABILITY_PICKS, type ClassDef } from "./classes.js";
import { ASI_LEVELS, maxFocus, proficiencyBonus } from "./progression.js";
import { SKILLS, SKILL_IDS, type Skill } from "./skills.js";
import type { Character, CharacterDraft } from "../schemas/character.js";
import type { ItemInstance } from "../schemas/item.js";

// ---------------------------------------------------------------------------
// Ancestry
// ---------------------------------------------------------------------------

export function ancestryBonuses(
  draft: Pick<CharacterDraft, "ancestry" | "ancestryBonuses">,
): Partial<AbilityScores> {
  const def = ANCESTRIES[draft.ancestry];
  const b = def.bonuses ?? draft.ancestryBonuses;
  if (!b) return {};
  return { [b.plus2]: 2, [b.plus1]: 1 } as Partial<AbilityScores>;
}

export function ancestryPerk(draft: Pick<CharacterDraft, "ancestry" | "customPerk">): string | null {
  return ANCESTRIES[draft.ancestry].perk ?? draft.customPerk ?? null;
}

export function ancestryDisplayName(c: Pick<CharacterDraft, "ancestry" | "customAncestryName">): string {
  if (c.ancestry === "custom" && c.customAncestryName) return c.customAncestryName;
  return ANCESTRIES[c.ancestry].name;
}

// ---------------------------------------------------------------------------
// Scores
// ---------------------------------------------------------------------------

/** Build scores: base + ancestry + ability score increases (no items). */
export function buildScores(c: Pick<Character, "baseScores" | "ancestry" | "ancestryBonuses" | "asi">): AbilityScores {
  let s = addScores(c.baseScores, ancestryBonuses(c));
  for (const choice of c.asi ?? []) s = addScores(s, choice.increases);
  return s;
}

export function usableItems(inventory: ItemInstance[]): ItemInstance[] {
  return inventory.filter((i) => i.equipped && !i.consumable);
}

/** Scores including equipped item bonuses, capped at the absolute maximum. */
export function effectiveScores(c: Character, items: ItemInstance[] = usableItems(c.inventory)): AbilityScores {
  const s = buildScores(c);
  for (const item of items)
    for (const e of item.effects) if (e.type === "ability_bonus") s[e.ability] += e.amount;
  for (const a of ABILITIES) s[a] = Math.min(s[a], ABSOLUTE_SCORE_CAP);
  return s;
}

// ---------------------------------------------------------------------------
// Derived stats
// ---------------------------------------------------------------------------

export interface DerivedStats {
  scores: AbilityScores;
  mods: AbilityScores;
  proficiency: number;
  maxHp: number;
  maxFocus: number;
  defense: number;
  initiative: number;
  saves: Record<Ability, number>;
  skills: Record<Skill, number>;
  trainedSkills: Skill[];
  spellAttack: number | null;
  spellDc: number | null;
  attacks: { name: string; bonus: number; damage: string; damageType: string }[];
  perk: string | null;
  resistances: string[];
}

export function deriveStats(c: Character): DerivedStats {
  const cls = CLASSES[c.classId];
  const items = usableItems(c.inventory);
  const scores = effectiveScores(c, items);
  const mods = emptyScores(0);
  for (const a of ABILITIES) mods[a] = abilityMod(scores[a]);
  const prof = proficiencyBonus(c.level);
  const perk = ancestryPerk(c);

  // HP
  const conMod = mods.con;
  let maxHp = cls.baseHp + conMod + (c.level - 1) * Math.max(1, cls.hpPerLevel + conMod);
  if (perk === "stonehide") maxHp += c.level;
  let focusBonus = 0;
  let defenseBonus = 0;
  let saveBonus = 0;
  let attackBonus = 0;
  let damageBonus = 0;
  const resistances: string[] = [];
  for (const item of items)
    for (const e of item.effects) {
      if (e.type === "hp_bonus") maxHp += e.amount;
      if (e.type === "focus_bonus") focusBonus += e.amount;
      if (e.type === "defense_bonus") defenseBonus += e.amount;
      if (e.type === "save_bonus") saveBonus += e.amount;
      if (e.type === "attack_bonus") attackBonus += e.amount;
      if (e.type === "damage_bonus") damageBonus += e.amount;
      if (e.type === "resistance") resistances.push(e.damageType);
    }
  if (perk === "stonehide") resistances.push("poison");
  maxHp = Math.max(1, maxHp);

  // Defense
  const armor = items.find((i) => i.kind === "armor" && i.armor);
  const shield = items.find((i) => i.kind === "shield");
  let defense = 10 + mods.dex;
  if (armor?.armor) {
    const dexPart =
      armor.armor.category === "light" ? mods.dex : armor.armor.category === "medium" ? Math.min(2, mods.dex) : 0;
    defense = 10 + armor.armor.base + dexPart;
  }
  if (shield) defense += shield.shieldBonus ?? 2;
  defense += defenseBonus;

  // Saves
  const saves = emptyScores(0);
  for (const a of ABILITIES) saves[a] = mods[a] + (cls.saves.includes(a) ? prof : 0) + saveBonus;

  // Skills
  const trained = trainedSkills(c);
  const skills = {} as Record<Skill, number>;
  for (const s of SKILL_IDS) {
    const base = mods[SKILLS[s].ability];
    const jack = c.abilities.includes("jack_of_all_trades") ? Math.floor(prof / 2) : 0;
    skills[s] = base + (trained.includes(s) ? prof : jack);
  }

  // Attacks
  const attacks: DerivedStats["attacks"] = [];
  for (const item of items) {
    if (item.kind !== "weapon" || !item.weapon) continue;
    const abil = item.weapon.ability === "finesse" ? (mods.dex >= mods.str ? "dex" : "str") : item.weapon.ability;
    const extra = item.effects.filter((e) => e.type === "extra_damage").map((e) => (e.type === "extra_damage" ? `+${e.dice} ${e.damageType}` : ""));
    const flat = mods[abil] + damageBonus;
    attacks.push({
      name: item.name,
      bonus: mods[abil] + prof + attackBonus,
      damage: `${item.weapon.damage}${flat === 0 ? "" : flat > 0 ? `+${flat}` : flat}${extra.length ? " " + extra.join(" ") : ""}`,
      damageType: item.weapon.damageType,
    });
  }
  if (attacks.length === 0)
    attacks.push({ name: "Unarmed Strike", bonus: mods.str + prof, damage: `${Math.max(1, 1 + mods.str)}`, damageType: "bludgeoning" });

  const spellAttack = cls.spellAbility ? mods[cls.spellAbility] + prof + attackBonus : null;
  const spellDc = cls.spellAbility ? 8 + mods[cls.spellAbility] + prof : null;

  return {
    scores,
    mods,
    proficiency: prof,
    maxHp,
    maxFocus: maxFocus(c.level) + focusBonus,
    defense,
    initiative: mods.dex,
    saves,
    skills,
    trainedSkills: trained,
    spellAttack,
    spellDc,
    attacks,
    perk,
    resistances,
  };
}

export function trainedSkills(c: Pick<CharacterDraft, "skills">): Skill[] {
  return c.skills as Skill[];
}

export function skillPicksAllowed(draft: Pick<CharacterDraft, "classId" | "ancestry" | "customPerk">): number {
  const cls = CLASSES[draft.classId];
  return cls.skillPicks + (ancestryPerk(draft) === "versatile" ? 1 : 0);
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

/**
 * Validates a level-1 character draft. Enforces point buy, the level-1 score cap,
 * ancestry rules, skill and ability picks, and starting kit. Returns a list of
 * human-readable errors (empty = valid).
 */
export function validateDraft(draft: CharacterDraft): string[] {
  const errors: string[] = [];
  const cls: ClassDef | undefined = CLASSES[draft.classId];
  if (!cls) return [`Unknown class ${draft.classId}`];

  errors.push(...validatePointBuy(draft.baseScores));

  // Ancestry
  const anc = ANCESTRIES[draft.ancestry];
  if (!anc.bonuses) {
    if (!draft.ancestryBonuses) errors.push(`${anc.name} requires you to choose a +2 and a +1 ability bonus.`);
    else if (draft.ancestryBonuses.plus2 === draft.ancestryBonuses.plus1)
      errors.push("The +2 and +1 ancestry bonuses must go to different abilities.");
  }
  if (draft.ancestry === "custom") {
    if (!draft.customPerk || !PERKS[draft.customPerk]) errors.push("Custom ancestry requires choosing a perk.");
    if (!draft.customAncestryName) errors.push("Give your custom ancestry a name.");
  }

  // Score cap after ancestry
  if (!errors.length) {
    const final = addScores(draft.baseScores, ancestryBonuses(draft));
    for (const a of ABILITIES)
      if (final[a] > scoreCapForLevel(1))
        errors.push(`${ABILITY_NAMES[a]} would be ${final[a]}; the level 1 maximum is ${scoreCapForLevel(1)}.`);
  }

  // Skills
  const picks = skillPicksAllowed(draft);
  const uniqueSkills = new Set(draft.skills);
  if (uniqueSkills.size !== draft.skills.length) errors.push("Each skill can only be chosen once.");
  if (draft.skills.length !== picks) errors.push(`Choose exactly ${picks} trained skills (you chose ${draft.skills.length}).`);
  if (cls.skillOptions !== "any") {
    const versatile = ancestryPerk(draft) === "versatile";
    const offList = draft.skills.filter((s) => !(cls.skillOptions as string[]).includes(s));
    // The versatile perk's extra skill may come from any skill.
    if (offList.length > (versatile ? 1 : 0))
      errors.push(`${cls.name}s can only train: ${(cls.skillOptions as string[]).map((s) => SKILLS[s as Skill].name).join(", ")}.`);
  }

  // Abilities
  const uniqueAbilities = new Set(draft.abilities);
  if (uniqueAbilities.size !== draft.abilities.length) errors.push("Each class ability can only be chosen once.");
  if (draft.abilities.length !== STARTING_ABILITY_PICKS)
    errors.push(`Choose exactly ${STARTING_ABILITY_PICKS} starting abilities.`);
  for (const id of draft.abilities) {
    const ab = cls.abilities.find((x) => x.id === id);
    if (!ab) errors.push(`"${id}" is not a ${cls.name} ability.`);
    else if (ab.minLevel > 1) errors.push(`${ab.name} requires level ${ab.minLevel}.`);
  }

  // Kit
  if (!cls.startingKits.some((k) => k.id === draft.kitId)) errors.push("Choose a valid starting kit.");

  return errors;
}

/** Validates the full character's build at its current level (used after level-ups and imports). */
export function validateBuild(c: Character): string[] {
  const errors = validateDraftCore(c);
  const cls = CLASSES[c.classId];
  // ASIs only at the right levels, once each
  const asiLevels = c.asi.map((x) => x.level);
  if (new Set(asiLevels).size !== asiLevels.length) errors.push("Duplicate ability score increase.");
  for (const choice of c.asi) {
    if (!ASI_LEVELS.includes(choice.level) || choice.level > c.level)
      errors.push(`No ability score increase is available at level ${choice.level}.`);
    const total = Object.values(choice.increases).reduce((s, v) => s + (v ?? 0), 0);
    if (total !== 2) errors.push("An ability score increase must add exactly 2 points (+2 to one, or +1 to two).");
  }
  const scores = buildScores(c);
  for (const a of ABILITIES)
    if (scores[a] > scoreCapForLevel(c.level))
      errors.push(`${ABILITY_NAMES[a]} ${scores[a]} exceeds the level ${c.level} maximum of ${scoreCapForLevel(c.level)}.`);
  // Abilities count
  // Fewer abilities than earned is fine (a level-up may still be pending); more is not.
  const gained = ABILITY_GAIN_LEVELS.filter((l) => l <= c.level).length;
  if (c.abilities.length > STARTING_ABILITY_PICKS + gained)
    errors.push("Too many class abilities for this level.");
  for (const id of c.abilities) {
    const ab = cls.abilities.find((x) => x.id === id);
    if (!ab) errors.push(`"${id}" is not a ${cls.name} ability.`);
    else if (ab.minLevel > c.level) errors.push(`${ab.name} requires level ${ab.minLevel}.`);
  }
  return errors;
}

function validateDraftCore(c: Character): string[] {
  // Same as validateDraft but abilities may exceed 2 at higher levels.
  const errs = validateDraft({ ...c, abilities: c.abilities.slice(0, STARTING_ABILITY_PICKS) });
  return errs.filter((e) => !e.startsWith("Choose a valid starting kit") && !/requires level/.test(e));
}

/** Level-up choices the player has earned but not yet made. */
export function pendingChoices(c: Pick<Character, "level" | "asi" | "abilities">): { asiLevels: number[]; abilityPicks: number } {
  const asiLevels = ASI_LEVELS.filter((l) => l <= c.level && !c.asi.some((a) => a.level === l));
  const earned = STARTING_ABILITY_PICKS + ABILITY_GAIN_LEVELS.filter((l) => l <= c.level).length;
  return { asiLevels, abilityPicks: Math.max(0, earned - c.abilities.length) };
}

/** What a level-up at `newLevel` grants. */
export function levelUpGrants(newLevel: number) {
  return {
    asi: ASI_LEVELS.includes(newLevel),
    newAbility: ABILITY_GAIN_LEVELS.includes(newLevel),
  };
}
