import { z } from "zod";
import { ABILITIES } from "../rules/abilities.js";
import { SKILL_IDS } from "../rules/skills.js";
import { isValidDice } from "../rules/dice.js";

export const DAMAGE_TYPES = [
  "slashing", "piercing", "bludgeoning", "fire", "cold", "lightning", "thunder",
  "poison", "acid", "necrotic", "radiant", "force", "psychic",
] as const;
export const DamageType = z.enum(DAMAGE_TYPES);
export type DamageType = z.infer<typeof DamageType>;

const dice = z.string().max(16).refine(isValidDice, "Invalid dice notation (use e.g. 1d8, 2d6+2)");

/**
 * The fixed effect vocabulary. The AI can describe an item however it likes, but its
 * mechanics must be built from these, so the engine can apply them and budget them.
 */
export const Effect = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ability_bonus"), ability: z.enum(ABILITIES), amount: z.number().int().min(1).max(2) }),
  z.object({ type: z.literal("attack_bonus"), amount: z.number().int().min(1).max(3) }),
  z.object({ type: z.literal("damage_bonus"), amount: z.number().int().min(1).max(3) }),
  z.object({ type: z.literal("defense_bonus"), amount: z.number().int().min(1).max(3) }),
  z.object({ type: z.literal("save_bonus"), amount: z.number().int().min(1).max(3) }),
  z.object({ type: z.literal("skill_advantage"), skill: z.enum(SKILL_IDS as [string, ...string[]]) }),
  z.object({ type: z.literal("resistance"), damageType: DamageType }),
  z.object({ type: z.literal("extra_damage"), dice, damageType: DamageType }),
  z.object({ type: z.literal("heal"), dice }),
  z.object({ type: z.literal("restore_focus"), amount: z.number().int().min(1).max(4) }),
  z.object({ type: z.literal("focus_bonus"), amount: z.number().int().min(1).max(2) }),
  z.object({ type: z.literal("hp_bonus"), amount: z.number().int().min(1).max(20) }),
  z.object({ type: z.literal("light") }),
  z.object({ type: z.literal("darkvision") }),
]);
export type Effect = z.infer<typeof Effect>;

export const ITEM_KINDS = ["weapon", "armor", "shield", "consumable", "gear", "trinket", "treasure"] as const;
export const ItemKind = z.enum(ITEM_KINDS);
export type ItemKind = z.infer<typeof ItemKind>;

export const Rarity = z.enum(["common", "uncommon", "rare", "very_rare", "legendary"]);

export const WeaponProps = z.object({
  damage: dice,
  damageType: DamageType,
  /** str, dex, or finesse (the better of the two) */
  ability: z.enum(["str", "dex", "finesse"]),
  ranged: z.boolean().default(false),
  twoHanded: z.boolean().default(false),
});
export type WeaponProps = z.infer<typeof WeaponProps>;

export const ArmorProps = z.object({
  category: z.enum(["light", "medium", "heavy"]),
  base: z.number().int().min(1).max(8),
});
export type ArmorProps = z.infer<typeof ArmorProps>;

/** Item definition (catalog entry or AI-created). */
export const ItemDef = z.object({
  name: z.string().min(1).max(80),
  description: z.string().max(600).default(""),
  kind: ItemKind,
  rarity: Rarity.default("common"),
  weapon: WeaponProps.optional(),
  armor: ArmorProps.optional(),
  shieldBonus: z.number().int().min(1).max(3).optional(),
  effects: z.array(Effect).max(4).default([]),
  /** Consumed on use (potions, scrolls, ammo). */
  consumable: z.boolean().default(false),
  value: z.number().int().min(0).max(100000).default(0),
});
export type ItemDef = z.infer<typeof ItemDef>;

/** An owned item instance on a character. */
export const ItemInstance = ItemDef.extend({
  id: z.string(),
  catalogId: z.string().nullable().default(null),
  quantity: z.number().int().min(1).max(999).default(1),
  equipped: z.boolean().default(false),
  /** Where it came from (campaign name), for the sheet. */
  origin: z.string().max(120).nullable().default(null),
  /** Campaign the item was found in (null = starting kit / purchased). Used by item-import policies. */
  originCampaignId: z.string().nullable().default(null),
});
export type ItemInstance = z.infer<typeof ItemInstance>;
