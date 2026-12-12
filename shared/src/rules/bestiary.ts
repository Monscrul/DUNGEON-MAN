import { z } from "zod";
import { AbilityScoresSchema } from "../schemas/character.js";
import { DamageType } from "../schemas/item.js";
import { diceMax, isValidDice, parseDice } from "./dice.js";

export const CR_VALUES = [0.125, 0.25, 0.5, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

interface CrRow {
  xp: number;
  defense: number;
  hpMax: number;
  attackBonus: number;
  /** Max damage of a single attack (dice max + modifier). */
  dmgMax: number;
}

export const CR_TABLE: Record<number, CrRow> = {
  0.125: { xp: 25, defense: 13, hpMax: 35, attackBonus: 3, dmgMax: 10 },
  0.25: { xp: 50, defense: 13, hpMax: 49, attackBonus: 4, dmgMax: 12 },
  0.5: { xp: 100, defense: 13, hpMax: 70, attackBonus: 4, dmgMax: 16 },
  1: { xp: 200, defense: 14, hpMax: 85, attackBonus: 5, dmgMax: 22 },
  2: { xp: 450, defense: 14, hpMax: 100, attackBonus: 5, dmgMax: 28 },
  3: { xp: 700, defense: 15, hpMax: 115, attackBonus: 6, dmgMax: 34 },
  4: { xp: 1100, defense: 16, hpMax: 130, attackBonus: 7, dmgMax: 40 },
  5: { xp: 1800, defense: 17, hpMax: 145, attackBonus: 8, dmgMax: 46 },
  6: { xp: 2300, defense: 17, hpMax: 160, attackBonus: 8, dmgMax: 52 },
  7: { xp: 2900, defense: 17, hpMax: 175, attackBonus: 8, dmgMax: 58 },
  8: { xp: 3900, defense: 18, hpMax: 190, attackBonus: 9, dmgMax: 64 },
  9: { xp: 5000, defense: 18, hpMax: 205, attackBonus: 9, dmgMax: 70 },
  10: { xp: 5900, defense: 19, hpMax: 220, attackBonus: 10, dmgMax: 76 },
};

export const MonsterAttack = z.object({
  name: z.string().min(1).max(60),
  bonus: z.number().int().min(-2).max(15),
  damage: z.string().max(16).refine(isValidDice, "Invalid dice notation"),
  damageType: DamageType,
  /** Saving-throw style attacks give a DC instead of using bonus. */
  saveDc: z.number().int().min(8).max(22).optional(),
});
export type MonsterAttack = z.infer<typeof MonsterAttack>;

export const MonsterDef = z.object({
  name: z.string().min(1).max(60),
  description: z.string().max(600).default(""),
  cr: z.union(CR_VALUES.map((v) => z.literal(v)) as unknown as [z.ZodLiteral<number>, z.ZodLiteral<number>, ...z.ZodLiteral<number>[]]),
  hp: z.number().int().min(1).max(300),
  defense: z.number().int().min(8).max(22),
  speed: z.string().max(40).default("30 ft"),
  scores: AbilityScoresSchema,
  attacks: z.array(MonsterAttack).min(1).max(4),
  traits: z.array(z.string().max(200)).max(6).default([]),
});
export type MonsterDef = z.infer<typeof MonsterDef>;

export function crXp(cr: number): number {
  return CR_TABLE[cr]?.xp ?? 0;
}

export function formatCr(cr: number): string {
  if (cr === 0.125) return "1/8";
  if (cr === 0.25) return "1/4";
  if (cr === 0.5) return "1/2";
  return String(cr);
}

/** Checks a monster's numbers are in line with its challenge rating. */
export function validateMonsterBudget(m: MonsterDef): string[] {
  const row = CR_TABLE[m.cr];
  if (!row) return [`Unknown challenge rating ${m.cr}.`];
  const errors: string[] = [];
  if (m.hp > row.hpMax) errors.push(`${m.name}: ${m.hp} HP is too high for CR ${formatCr(m.cr)} (max ${row.hpMax}).`);
  if (m.defense > row.defense + 2) errors.push(`${m.name}: Defense ${m.defense} is too high for CR ${formatCr(m.cr)} (max ${row.defense + 2}).`);
  for (const a of m.attacks) {
    if (a.bonus > row.attackBonus + 2)
      errors.push(`${m.name}: ${a.name} +${a.bonus} to hit is too high for CR ${formatCr(m.cr)} (max +${row.attackBonus + 2}).`);
    const s = parseDice(a.damage);
    if (s && diceMax(s) > row.dmgMax)
      errors.push(`${m.name}: ${a.name} can deal ${diceMax(s)} damage, too much for CR ${formatCr(m.cr)} (max ${row.dmgMax}).`);
  }
  return errors;
}

const sc = (str: number, dex: number, con: number, int: number, wis: number, cha: number) => ({ str, dex, con, int, wis, cha });
const atk = (name: string, bonus: number, damage: string, damageType: MonsterAttack["damageType"], saveDc?: number): MonsterAttack => ({
  name, bonus, damage, damageType, ...(saveDc ? { saveDc } : {}),
});
const m = (
  name: string, cr: number, hp: number, defense: number, scores: MonsterDef["scores"], attacks: MonsterAttack[],
  traits: string[] = [], description = "", speed = "30 ft",
): MonsterDef => ({ name, cr, hp, defense, scores, attacks, traits, description, speed });

/** Base bestiary. The GM may use these freely (within the encounter budget). */
export const BESTIARY: Record<string, MonsterDef> = {
  giant_rat: m("Giant Rat", 0.125, 7, 12, sc(7, 15, 11, 2, 10, 4), [atk("Bite", 4, "1d4+2", "piercing")], ["Pack Tactics: advantage when an ally is adjacent to the target."]),
  bandit: m("Bandit", 0.125, 11, 12, sc(11, 12, 12, 10, 10, 10), [atk("Scimitar", 3, "1d6+1", "slashing"), atk("Light Crossbow", 3, "1d8+1", "piercing")]),
  kobold: m("Kobold", 0.125, 5, 12, sc(7, 15, 9, 8, 7, 8), [atk("Dagger", 4, "1d4+2", "piercing"), atk("Sling", 4, "1d4+2", "bludgeoning")], ["Sunlight Sensitivity.", "Pack Tactics."]),
  cultist: m("Cultist", 0.125, 9, 12, sc(11, 12, 10, 10, 11, 10), [atk("Scimitar", 3, "1d6+1", "slashing")], ["Dark Devotion: advantage on saves against being charmed or frightened."]),
  goblin: m("Goblin", 0.25, 7, 15, sc(8, 14, 10, 10, 8, 8), [atk("Scimitar", 4, "1d6+2", "slashing"), atk("Shortbow", 4, "1d6+2", "piercing")], ["Nimble Escape: Disengage or Hide as a bonus action."]),
  skeleton: m("Skeleton", 0.25, 13, 13, sc(10, 14, 15, 6, 8, 5), [atk("Shortsword", 4, "1d6+2", "piercing"), atk("Shortbow", 4, "1d6+2", "piercing")], ["Vulnerable to bludgeoning.", "Immune to poison."]),
  zombie: m("Zombie", 0.25, 22, 8, sc(13, 6, 16, 3, 6, 5), [atk("Slam", 3, "1d6+1", "bludgeoning")], ["Undead Fortitude: when reduced to 0 HP, Con save (DC 5 + damage) to drop to 1 HP instead."], "", "20 ft"),
  wolf: m("Wolf", 0.25, 11, 13, sc(12, 15, 12, 3, 12, 6), [atk("Bite", 4, "2d4+2", "piercing")], ["Pack Tactics.", "On a bite hit, the target makes a DC 11 Str save or is knocked prone."], "", "40 ft"),
  giant_spider_small: m("Giant Wolf Spider", 0.25, 11, 13, sc(12, 16, 13, 3, 12, 4), [atk("Bite", 3, "1d6+1", "piercing")], ["Spider Climb.", "On a bite hit, DC 11 Con save or take 2d6 poison (half on success)."]),
  orc: m("Orc Raider", 0.5, 15, 13, sc(16, 12, 16, 7, 11, 10), [atk("Greataxe", 5, "1d12+3", "slashing"), atk("Javelin", 5, "1d6+3", "piercing")], ["Aggressive: move toward a foe as a bonus action."]),
  hobgoblin: m("Hobgoblin", 0.5, 11, 15, sc(13, 12, 12, 10, 10, 9), [atk("Longsword", 3, "1d8+1", "slashing"), atk("Longbow", 3, "1d8+1", "piercing")], ["Martial Advantage: +2d6 damage once per turn if an ally is next to the target."]),
  shadow: m("Shadow", 0.5, 16, 12, sc(6, 14, 13, 6, 10, 8), [atk("Strength Drain", 4, "2d6+2", "necrotic")], ["Amorphous; hides in dim light.", "Resistant to non-magical weapons."], "", "40 ft"),
  bugbear: m("Bugbear", 1, 27, 16, sc(15, 14, 13, 8, 11, 9), [atk("Morningstar", 4, "2d8+2", "piercing"), atk("Javelin", 4, "1d6+2", "piercing")], ["Surprise Attack: +2d6 damage against a surprised creature."]),
  ghoul: m("Ghoul", 1, 22, 12, sc(13, 15, 10, 7, 10, 6), [atk("Claws", 4, "2d4+2", "slashing"), atk("Bite", 2, "2d6+2", "piercing")], ["Claw hits: DC 10 Con save or paralyzed for 1 minute (not elves or undead)."]),
  dire_wolf: m("Dire Wolf", 1, 37, 14, sc(17, 15, 15, 3, 12, 7), [atk("Bite", 5, "2d6+3", "piercing")], ["Pack Tactics.", "Bite: DC 13 Str save or knocked prone."], "", "50 ft"),
  giant_spider: m("Giant Spider", 1, 26, 14, sc(14, 16, 12, 2, 11, 4), [atk("Bite", 5, "1d8+3", "piercing"), atk("Web", 5, "0", "bludgeoning")], ["Spider Climb, Web Sense.", "Bite also deals 2d8 poison on a failed DC 11 Con save."]),
  bandit_captain: m("Bandit Captain", 2, 65, 15, sc(15, 16, 14, 14, 11, 14), [atk("Scimitar", 5, "1d6+3", "slashing"), atk("Dagger", 5, "1d4+3", "piercing")], ["Multiattack: two scimitar strikes and one dagger.", "Parry: +2 Defense against one melee attack."]),
  ogre: m("Ogre", 2, 59, 11, sc(19, 8, 16, 5, 7, 7), [atk("Greatclub", 6, "2d8+4", "bludgeoning"), atk("Javelin", 6, "2d6+4", "piercing")], [], "", "40 ft"),
  gargoyle: m("Gargoyle", 2, 52, 15, sc(15, 11, 16, 6, 11, 7), [atk("Claws", 4, "1d6+2", "slashing"), atk("Bite", 4, "1d6+2", "piercing")], ["False Appearance: indistinguishable from a statue while motionless.", "Resistant to non-magical weapons."]),
  cult_fanatic: m("Cult Fanatic", 2, 33, 13, sc(11, 14, 12, 10, 13, 14), [atk("Dagger", 4, "1d4+2", "piercing"), atk("Inflict Wounds", 4, "2d10", "necrotic")], ["Casts minor dark magic (hold person DC 11)."]),
  owlbear: m("Owlbear", 3, 59, 13, sc(20, 12, 17, 3, 12, 7), [atk("Beak", 7, "1d10+5", "piercing"), atk("Claws", 7, "2d8+5", "slashing")], ["Multiattack: beak and claws.", "Keen Sight and Smell."], "", "40 ft"),
  wight: m("Wight", 3, 45, 14, sc(15, 14, 16, 10, 13, 15), [atk("Longsword", 4, "1d8+2", "slashing"), atk("Life Drain", 4, "1d6+2", "necrotic")], ["Sunlight Sensitivity.", "Resistant to non-magical weapons."]),
  hell_hound: m("Hell Hound", 3, 45, 15, sc(17, 12, 14, 6, 13, 6), [atk("Bite", 5, "1d8+3", "piercing"), atk("Fire Breath", 0, "5d6", "fire", 12)], ["Immune to fire.", "Pack Tactics."], "", "50 ft"),
  ettercap: m("Ettercap", 2, 44, 13, sc(14, 15, 13, 7, 12, 8), [atk("Bite", 4, "1d8+2", "piercing"), atk("Claws", 4, "2d4+2", "slashing")], ["Spider Climb, Web Walker."]),
  troll: m("Troll", 5, 84, 15, sc(18, 13, 20, 7, 9, 7), [atk("Bite", 7, "1d6+4", "piercing"), atk("Claw", 7, "2d6+4", "slashing")], ["Multiattack: one bite and two claws.", "Regeneration: regains 10 HP each turn unless hit by acid or fire."]),
  wraith: m("Wraith", 5, 67, 13, sc(6, 16, 16, 12, 14, 15), [atk("Life Drain", 6, "4d8+3", "necrotic")], ["Incorporeal Movement.", "Resistant to non-magical weapons; immune to necrotic and poison."]),
  young_dragon: m("Young Green Dragon", 8, 136, 18, sc(19, 12, 17, 16, 13, 15), [atk("Bite", 7, "2d10+4", "piercing"), atk("Claw", 7, "2d6+4", "slashing"), atk("Poison Breath", 0, "10d6", "poison", 14)], ["Multiattack: bite and two claws.", "Amphibious.", "Breath recharges on 5–6."], "", "40 ft, fly 80 ft"),
  mage_npc: m("Mage", 6, 40, 12, sc(9, 14, 11, 17, 12, 11), [atk("Dagger", 5, "1d4+2", "piercing"), atk("Fire Bolt", 6, "2d10", "fire"), atk("Fireball", 0, "8d6", "fire", 14)], ["Casts counterspell, misty step and shield."]),
  vampire_spawn: m("Vampire Spawn", 5, 82, 15, sc(16, 16, 16, 11, 10, 12), [atk("Claws", 6, "2d4+3", "slashing"), atk("Bite", 6, "1d6+3", "piercing")], ["Regeneration 10 unless in sunlight or running water.", "Spider Climb."]),
  stone_golem: m("Stone Golem", 9, 178, 17, sc(22, 9, 20, 3, 11, 1), [atk("Slam", 10, "3d8+6", "bludgeoning")], ["Multiattack: two slams.", "Immune to non-adamantine weapons and to most magic.", "Slow (recharge 5–6)."], "", "30 ft"),
};

export function bestiaryXp(id: string): number {
  const def = BESTIARY[id];
  return def ? crXp(def.cr) : 0;
}
