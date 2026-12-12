export const MAX_LEVEL = 10;

/** Total XP needed to reach each level (index = level). */
export const XP_THRESHOLDS = [0, 0, 300, 900, 2000, 4000, 7000, 11000, 16000, 22000, 30000];

/** Levels at which a character gains an ability score increase (+2 to one, or +1/+1). */
export const ASI_LEVELS = [4, 8];

export function levelForXp(xp: number): number {
  let level = 1;
  for (let l = 2; l <= MAX_LEVEL; l++) if (xp >= XP_THRESHOLDS[l]) level = l;
  return level;
}

export function xpForNextLevel(level: number): number | null {
  return level >= MAX_LEVEL ? null : XP_THRESHOLDS[level + 1];
}

export function proficiencyBonus(level: number): number {
  if (level >= 9) return 4;
  if (level >= 5) return 3;
  return 2;
}

export function maxFocus(level: number): number {
  return 2 + Math.floor(level / 2);
}

export type RarityLevel = "common" | "uncommon" | "rare" | "very_rare" | "legendary";
export const RARITIES: RarityLevel[] = ["common", "uncommon", "rare", "very_rare", "legendary"];

/** Highest rarity the GM may hand out without host approval, by average party level. */
export function maxRarityForPartyLevel(level: number): RarityLevel {
  if (level >= 8) return "very_rare"; // legendary always needs host approval
  if (level >= 5) return "very_rare";
  if (level >= 3) return "rare";
  return "uncommon";
}

export function rarityRank(r: RarityLevel): number {
  return RARITIES.indexOf(r);
}

// ---------------------------------------------------------------------------
// Encounters & XP
// ---------------------------------------------------------------------------

/** Per-character XP budgets by level: [easy, medium, hard, deadly]. */
export const ENCOUNTER_BUDGET: Record<number, [number, number, number, number]> = {
  1: [25, 50, 75, 100],
  2: [50, 100, 150, 200],
  3: [75, 150, 225, 400],
  4: [125, 250, 375, 500],
  5: [250, 500, 750, 1100],
  6: [300, 600, 900, 1400],
  7: [350, 750, 1100, 1700],
  8: [450, 900, 1400, 2100],
  9: [550, 1100, 1600, 2400],
  10: [600, 1200, 1900, 2800],
};

export function partyEncounterBudget(levels: number[], tier: 0 | 1 | 2 | 3): number {
  return levels.reduce((sum, l) => sum + ENCOUNTER_BUDGET[Math.min(Math.max(l, 1), 10)][tier], 0);
}

/**
 * Upper bound on XP the GM may award one character in a single award_xp call:
 * a deadly encounter's share plus a milestone of up to half the gap to next level.
 */
export function maxXpAwardPerCall(level: number): number {
  const deadly = ENCOUNTER_BUDGET[Math.min(Math.max(level, 1), 10)][3];
  const next = xpForNextLevel(level);
  const gap = next === null ? 2000 : next - XP_THRESHOLDS[level];
  return deadly + Math.ceil(gap / 2);
}
