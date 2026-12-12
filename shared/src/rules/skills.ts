import type { Ability } from "./abilities.js";

export const SKILLS = {
  athletics: { name: "Athletics", ability: "str" },
  acrobatics: { name: "Acrobatics", ability: "dex" },
  stealth: { name: "Stealth", ability: "dex" },
  arcana: { name: "Arcana", ability: "int" },
  investigation: { name: "Investigation", ability: "int" },
  lore: { name: "Lore", ability: "int" },
  perception: { name: "Perception", ability: "wis" },
  survival: { name: "Survival", ability: "wis" },
  medicine: { name: "Medicine", ability: "wis" },
  persuasion: { name: "Persuasion", ability: "cha" },
  deception: { name: "Deception", ability: "cha" },
  intimidation: { name: "Intimidation", ability: "cha" },
} as const satisfies Record<string, { name: string; ability: Ability }>;

export type Skill = keyof typeof SKILLS;
export const SKILL_IDS = Object.keys(SKILLS) as Skill[];

export function isSkill(s: string): s is Skill {
  return s in SKILLS;
}

/** Difficulty class ladder used by the GM. */
export const DC_LADDER = {
  trivial: 8,
  easy: 12,
  moderate: 15,
  hard: 18,
  extreme: 22,
} as const;
export type Difficulty = keyof typeof DC_LADDER;
export const DC_VALUES = Object.values(DC_LADDER);
