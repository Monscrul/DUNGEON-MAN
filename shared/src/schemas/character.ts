import { z } from "zod";
import { ABILITIES } from "../rules/abilities.js";
import { ANCESTRY_IDS } from "../rules/ancestries.js";
import { CLASS_IDS } from "../rules/classes.js";
import { SKILL_IDS } from "../rules/skills.js";
import { ItemInstance } from "./item.js";

export const AbilityEnum = z.enum(ABILITIES);
export const AbilityScoresSchema = z.object({
  str: z.number().int(),
  dex: z.number().int(),
  con: z.number().int(),
  int: z.number().int(),
  wis: z.number().int(),
  cha: z.number().int(),
});

const shortText = (max: number) => z.string().trim().max(max).default("");

/** What a player submits from the character builder. */
export const CharacterDraft = z.object({
  name: z.string().trim().min(1, "Name is required").max(60),
  pronouns: shortText(30),
  portraitUrl: z
    .string()
    .trim()
    .max(2_000_000)
    .refine((s) => s === "" || /^(https?:\/\/|data:image\/(png|jpeg|webp|gif);base64,)/.test(s), "Portrait must be an http(s) URL or an uploaded image")
    .default(""),
  appearance: shortText(1000),
  personality: shortText(1000),
  ideals: shortText(500),
  flaws: shortText(500),
  backstory: shortText(4000),
  ancestry: z.enum(ANCESTRY_IDS),
  customAncestryName: shortText(40),
  /** Required for Human and Custom; ignored for fixed ancestries. */
  ancestryBonuses: z.object({ plus2: AbilityEnum, plus1: AbilityEnum }).optional(),
  /** Required for Custom. */
  customPerk: z.string().optional(),
  classId: z.enum(CLASS_IDS),
  baseScores: AbilityScoresSchema,
  skills: z.array(z.enum(SKILL_IDS as [string, ...string[]])).max(8),
  abilities: z.array(z.string()).max(8),
  kitId: z.string(),
});
export type CharacterDraft = z.infer<typeof CharacterDraft>;

export const AsiChoice = z.object({
  level: z.number().int(),
  increases: z.partialRecord(AbilityEnum, z.number().int().min(1).max(2)),
});
export type AsiChoice = z.infer<typeof AsiChoice>;

export const Condition = z.object({
  name: z.string().max(40),
  note: z.string().max(200).default(""),
});

/** Full stored character. */
export const CharacterSchema = CharacterDraft.extend({
  id: z.string(),
  ownerId: z.string(),
  level: z.number().int().min(1).max(10),
  xp: z.number().int().min(0),
  gold: z.number().int().min(0),
  hp: z.number().int(),
  tempHp: z.number().int().min(0).default(0),
  focus: z.number().int().min(0),
  conditions: z.array(Condition).default([]),
  asi: z.array(AsiChoice).default([]),
  inventory: z.array(ItemInstance).default([]),
  /** Level-ups earned but not yet chosen by the player. */
  pendingLevelUps: z.number().int().min(0).default(0),
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type Character = z.infer<typeof CharacterSchema>;

/** Choices made in the level-up modal. */
export const LevelUpChoice = z.object({
  newAbility: z.string().optional(),
  asi: z.partialRecord(AbilityEnum, z.number().int().min(1).max(2)).optional(),
});
export type LevelUpChoice = z.infer<typeof LevelUpChoice>;
