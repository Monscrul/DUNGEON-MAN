import type { Effect, ItemDef } from "../schemas/item.js";
import { diceAvg, parseDice } from "./dice.js";
import { rarityRank, type RarityLevel } from "./progression.js";

type CatalogEntry = ItemDef;

const w = (
  name: string,
  damage: string,
  damageType: "slashing" | "piercing" | "bludgeoning",
  ability: "str" | "dex" | "finesse",
  value: number,
  opts: { ranged?: boolean; twoHanded?: boolean; description?: string } = {},
): CatalogEntry => ({
  name,
  description: opts.description ?? "",
  kind: "weapon",
  rarity: "common",
  weapon: { damage, damageType, ability, ranged: opts.ranged ?? false, twoHanded: opts.twoHanded ?? false },
  effects: [],
  consumable: false,
  value,
});

const a = (name: string, category: "light" | "medium" | "heavy", base: number, value: number): CatalogEntry => ({
  name,
  description: "",
  kind: "armor",
  rarity: "common",
  armor: { category, base },
  effects: [],
  consumable: false,
  value,
});

const g = (name: string, value: number, description = "", extra: Partial<CatalogEntry> = {}): CatalogEntry => ({
  name,
  description,
  kind: "gear",
  rarity: "common",
  effects: [],
  consumable: false,
  value,
  ...extra,
});

/** Mundane catalog. The GM may always hand these out. */
export const ITEM_CATALOG: Record<string, CatalogEntry> = {
  // Weapons
  dagger: w("Dagger", "1d4", "piercing", "finesse", 2),
  shortsword: w("Shortsword", "1d6", "piercing", "finesse", 10),
  rapier: w("Rapier", "1d8", "piercing", "finesse", 25),
  longsword: w("Longsword", "1d8", "slashing", "str", 15),
  greataxe: w("Greataxe", "1d12", "slashing", "str", 30, { twoHanded: true }),
  greatsword: w("Greatsword", "2d6", "slashing", "str", 50, { twoHanded: true }),
  mace: w("Mace", "1d6", "bludgeoning", "str", 5),
  warhammer: w("Warhammer", "1d8", "bludgeoning", "str", 15),
  handaxe: w("Handaxe", "1d6", "slashing", "str", 5),
  spear: w("Spear", "1d6", "piercing", "str", 1),
  javelin: w("Javelin", "1d6", "piercing", "str", 1),
  quarterstaff: w("Quarterstaff", "1d6", "bludgeoning", "str", 1),
  shortbow: w("Shortbow", "1d6", "piercing", "dex", 25, { ranged: true, twoHanded: true }),
  longbow: w("Longbow", "1d8", "piercing", "dex", 50, { ranged: true, twoHanded: true }),
  light_crossbow: w("Light Crossbow", "1d8", "piercing", "dex", 25, { ranged: true, twoHanded: true }),
  // Armor
  padded_armor: a("Padded Armor", "light", 1, 5),
  leather_armor: a("Leather Armor", "light", 1, 10),
  studded_leather: a("Studded Leather", "light", 2, 45),
  chain_shirt: a("Chain Shirt", "medium", 3, 50),
  scale_mail: a("Scale Mail", "medium", 4, 50),
  chain_mail: a("Chain Mail", "heavy", 6, 75),
  plate_armor: a("Plate Armor", "heavy", 8, 1500),
  shield: { name: "Shield", description: "", kind: "shield", rarity: "common", shieldBonus: 2, effects: [], consumable: false, value: 10 },
  // Consumables
  healing_potion: g("Potion of Healing", 50, "A red, shimmering liquid.", { kind: "consumable", consumable: true, effects: [{ type: "heal", dice: "2d4+2" }] }),
  greater_healing_potion: g("Potion of Greater Healing", 150, "", { kind: "consumable", consumable: true, rarity: "uncommon", effects: [{ type: "heal", dice: "4d4+4" }] }),
  focus_tonic: g("Focus Tonic", 75, "A bitter herbal draught that clears the mind.", { kind: "consumable", consumable: true, rarity: "uncommon", effects: [{ type: "restore_focus", amount: 2 }] }),
  antitoxin: g("Antitoxin", 50, "Advantage on saves against poison for an hour.", { kind: "consumable", consumable: true }),
  arrows: g("Arrows (20)", 1, "", { kind: "consumable", consumable: true }),
  // Gear
  rations: g("Rations (5 days)", 3),
  rope: g("Rope (50 ft)", 1),
  torch: g("Torch", 1, "", { effects: [{ type: "light" }] }),
  thieves_tools: g("Thieves' Tools", 25),
  healers_kit: g("Healer's Kit", 5, "Stabilize a dying creature without a check."),
  spellbook: g("Spellbook", 50),
  arcane_focus: g("Arcane Focus", 10, "A crystal or wand that channels arcane power."),
  holy_symbol: g("Holy Symbol", 5),
  lute: g("Lute", 35),
  lantern: g("Lantern", 5, "", { effects: [{ type: "light" }] }),
};

export function catalogItem(id: string): CatalogEntry | undefined {
  return ITEM_CATALOG[id];
}

// ---------------------------------------------------------------------------
// Rarity budget
// ---------------------------------------------------------------------------

/** Power points allowed per rarity. */
export const RARITY_BUDGET: Record<RarityLevel, number> = {
  common: 0,
  uncommon: 1,
  rare: 2,
  very_rare: 3,
  legendary: 5,
};

/** Power cost of a single effect. Consumable-only effects (heal, restore_focus) are free on consumables. */
export function effectPower(e: Effect, consumable: boolean): number {
  switch (e.type) {
    case "ability_bonus":
      return e.amount * 1.5;
    case "attack_bonus":
    case "damage_bonus":
    case "defense_bonus":
    case "save_bonus":
    case "focus_bonus":
      return e.amount;
    case "skill_advantage":
    case "resistance":
      return 1;
    case "extra_damage": {
      const s = parseDice(e.dice);
      return s ? Math.max(1, Math.round(diceAvg(s) / 3.5)) : 99;
    }
    case "hp_bonus":
      return Math.ceil(e.amount / 5);
    case "heal": {
      if (consumable) return 0;
      const s = parseDice(e.dice);
      return s ? Math.max(1, Math.round(diceAvg(s) / 7)) : 99;
    }
    case "restore_focus":
      return consumable ? 0 : e.amount;
    case "light":
      return 0;
    case "darkvision":
      return 0.5;
  }
}

export function itemPower(item: Pick<ItemDef, "effects" | "consumable">): number {
  return item.effects.reduce((s, e) => s + effectPower(e, item.consumable), 0);
}

/** Lowest rarity whose budget covers this item's power. */
export function minimumRarityFor(item: Pick<ItemDef, "effects" | "consumable">): RarityLevel {
  const p = itemPower(item);
  const order: RarityLevel[] = ["common", "uncommon", "rare", "very_rare", "legendary"];
  for (const r of order) if (p <= RARITY_BUDGET[r]) return r;
  return "legendary";
}

export function validateItemBudget(item: ItemDef): string[] {
  const errors: string[] = [];
  const power = itemPower(item);
  const budget = RARITY_BUDGET[item.rarity as RarityLevel];
  if (power > budget)
    errors.push(
      `"${item.name}" has power ${power} but ${item.rarity} items allow at most ${budget}. Use a higher rarity or weaker effects.`,
    );
  if (item.kind === "weapon" && !item.weapon) errors.push(`Weapon "${item.name}" needs weapon properties.`);
  if (item.kind === "armor" && !item.armor) errors.push(`Armor "${item.name}" needs armor properties.`);
  if (item.kind === "shield" && !item.shieldBonus) errors.push(`Shield "${item.name}" needs a shieldBonus.`);
  if (item.weapon) {
    const s = parseDice(item.weapon.damage);
    // Base weapon dice cap at 2d6 / 1d12; magic adds damage via effects.
    if (!s || s.modifier !== 0 || s.count * s.sides > 12)
      errors.push(`Weapon base damage must be a plain die up to 1d12 or 2d6 (got ${item.weapon.damage}).`);
  }
  if (item.armor) {
    const maxBase = { light: 2, medium: 5, heavy: 8 }[item.armor.category];
    if (item.armor.base > maxBase) errors.push(`${item.armor.category} armor base cannot exceed ${maxBase}.`);
  }
  if (item.shieldBonus && item.shieldBonus > 2 && rarityRank(item.rarity as RarityLevel) < 1)
    errors.push("Shields above +2 must be magical (uncommon or better).");
  return errors;
}
