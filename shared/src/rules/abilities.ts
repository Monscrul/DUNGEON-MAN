/**
 * The six ability scores. Scores use the familiar 3–20 scale; the modifier is
 * floor((score - 10) / 2).
 */
export const ABILITIES = ["str", "dex", "con", "int", "wis", "cha"] as const;
export type Ability = (typeof ABILITIES)[number];
export type AbilityScores = Record<Ability, number>;

export const ABILITY_NAMES: Record<Ability, string> = {
  str: "Strength",
  dex: "Dexterity",
  con: "Constitution",
  int: "Intelligence",
  wis: "Wisdom",
  cha: "Charisma",
};

export const ABILITY_BLURBS: Record<Ability, string> = {
  str: "Raw power: melee attacks, lifting, grappling, breaking things.",
  dex: "Agility and reflexes: ranged and finesse attacks, stealth, Defense, initiative.",
  con: "Endurance: hit points and resisting poison, disease and exhaustion.",
  int: "Reasoning and memory: arcane magic, lore, investigation.",
  wis: "Perception and intuition: divine and nature magic, noticing things, survival.",
  cha: "Force of personality: persuasion, deception, bardic magic.",
};

export function abilityMod(score: number): number {
  return Math.floor((score - 10) / 2);
}

export function formatMod(mod: number): string {
  return mod >= 0 ? `+${mod}` : `${mod}`;
}

// ---------------------------------------------------------------------------
// Point buy (level 1)
// ---------------------------------------------------------------------------

export const POINT_BUY_BUDGET = 27;
export const POINT_BUY_MIN = 8;
export const POINT_BUY_MAX = 15;
/** No ability score may exceed this at level 1, after ancestry bonuses. */
export const LEVEL1_SCORE_CAP = 17;
/** Absolute maximum for any ability score at any level. */
export const ABSOLUTE_SCORE_CAP = 20;

export const POINT_BUY_COST: Readonly<Record<number, number>> = {
  8: 0,
  9: 1,
  10: 2,
  11: 3,
  12: 4,
  13: 5,
  14: 7,
  15: 9,
};

export function emptyScores(value = POINT_BUY_MIN): AbilityScores {
  return { str: value, dex: value, con: value, int: value, wis: value, cha: value };
}

/** Total points spent; throws nothing — returns NaN-free result for valid scores only. */
export function pointBuyTotal(base: AbilityScores): number {
  let total = 0;
  for (const a of ABILITIES) {
    const cost = POINT_BUY_COST[base[a]];
    if (cost === undefined) return Number.POSITIVE_INFINITY;
    total += cost;
  }
  return total;
}

export function validatePointBuy(base: AbilityScores): string[] {
  const errors: string[] = [];
  for (const a of ABILITIES) {
    const v = base[a];
    if (!Number.isInteger(v)) errors.push(`${ABILITY_NAMES[a]} must be a whole number.`);
    else if (v < POINT_BUY_MIN || v > POINT_BUY_MAX)
      errors.push(
        `${ABILITY_NAMES[a]} must be between ${POINT_BUY_MIN} and ${POINT_BUY_MAX} before ancestry bonuses (got ${v}).`,
      );
  }
  if (errors.length) return errors;
  const spent = pointBuyTotal(base);
  if (spent > POINT_BUY_BUDGET)
    errors.push(`Point buy is over budget: ${spent} of ${POINT_BUY_BUDGET} points spent.`);
  return errors;
}

/**
 * Highest ability score a character of this level may have from build choices
 * (base + ancestry + ability score increases). Items can't push past ABSOLUTE_SCORE_CAP.
 */
export function scoreCapForLevel(level: number): number {
  if (level >= 8) return ABSOLUTE_SCORE_CAP;
  if (level >= 4) return 19;
  return LEVEL1_SCORE_CAP;
}

export function addScores(a: AbilityScores, b: Partial<AbilityScores>): AbilityScores {
  const out = { ...a };
  for (const k of ABILITIES) out[k] += b[k] ?? 0;
  return out;
}
