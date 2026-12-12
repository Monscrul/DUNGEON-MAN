import type { Ability } from "./abilities.js";

export interface Perk {
  id: string;
  name: string;
  description: string;
}

export const PERKS: Record<string, Perk> = {
  versatile: { id: "versatile", name: "Versatile", description: "Gain training in one extra skill of your choice." },
  keen_senses: { id: "keen_senses", name: "Keen Senses", description: "See in dim light as if it were bright, and have advantage on Perception checks to notice hidden things." },
  stonehide: { id: "stonehide", name: "Stonehide", description: "+1 maximum HP per level, and resistance to poison damage." },
  lucky: { id: "lucky", name: "Lucky", description: "Once per rest, reroll a natural 1 on a d20 and use the new roll." },
  relentless: { id: "relentless", name: "Relentless", description: "Once per rest, when you drop to 0 HP, drop to 1 HP instead." },
  fleet_footed: { id: "fleet_footed", name: "Fleet-Footed", description: "Your speed is 10 ft faster, and you have advantage on checks to chase or escape." },
  arcane_spark: { id: "arcane_spark", name: "Arcane Spark", description: "You know one minor magical trick: a light, a sound, or a puff of wind." },
  beast_tongue: { id: "beast_tongue", name: "Beast Tongue", description: "You can speak simply with animals." },
  thick_skull: { id: "thick_skull", name: "Thick Skull", description: "Advantage on saves against being stunned or knocked unconscious." },
};

export interface AncestryDef {
  id: AncestryId;
  name: string;
  description: string;
  /** Fixed +2/+1 bonuses; null means the player chooses. */
  bonuses: { plus2: Ability; plus1: Ability } | null;
  perk: string | null; // null = player chooses
}

export const ANCESTRY_IDS = ["human", "elf", "dwarf", "halfling", "orc", "custom"] as const;
export type AncestryId = (typeof ANCESTRY_IDS)[number];

export const ANCESTRIES: Record<AncestryId, AncestryDef> = {
  human: {
    id: "human",
    name: "Human",
    description: "Adaptable and ambitious, found in every corner of the world.",
    bonuses: null,
    perk: "versatile",
  },
  elf: {
    id: "elf",
    name: "Elf",
    description: "Long-lived and graceful, with senses sharpened by centuries.",
    bonuses: { plus2: "dex", plus1: "wis" },
    perk: "keen_senses",
  },
  dwarf: {
    id: "dwarf",
    name: "Dwarf",
    description: "Stout, stubborn folk of mountain halls, hard as the stone they carve.",
    bonuses: { plus2: "con", plus1: "str" },
    perk: "stonehide",
  },
  halfling: {
    id: "halfling",
    name: "Halfling",
    description: "Small, cheerful and uncannily fortunate.",
    bonuses: { plus2: "dex", plus1: "cha" },
    perk: "lucky",
  },
  orc: {
    id: "orc",
    name: "Orc",
    description: "Powerful and fierce, with a stubborn refusal to fall.",
    bonuses: { plus2: "str", plus1: "con" },
    perk: "relentless",
  },
  custom: {
    id: "custom",
    name: "Custom",
    description: "Invent your own people: choose both ability bonuses and a perk, and name it anything.",
    bonuses: null,
    perk: null,
  },
};

export function isAncestryId(s: string): s is AncestryId {
  return (ANCESTRY_IDS as readonly string[]).includes(s);
}
