import type { Ability } from "./abilities.js";
import type { Skill } from "./skills.js";

export type ArmorTraining = "none" | "light" | "medium" | "heavy";
export type AbilityKind = "attack" | "heal" | "buff" | "control" | "utility" | "passive";

export interface ClassAbility {
  id: string;
  name: string;
  /** Level at which this ability may be chosen. Level-1 abilities are the starting picks. */
  minLevel: number;
  /** Focus points spent to use it (0 = at will / passive). */
  focusCost: number;
  kind: AbilityKind;
  /** Damage or healing dice, if any. Used by the GM tool validators as an upper bound. */
  dice?: string;
  /** Ability used for its attack roll or save DC, if any. */
  ability?: Ability;
  description: string;
}

export interface ClassDef {
  id: ClassId;
  name: string;
  tagline: string;
  primary: Ability[];
  baseHp: number;
  hpPerLevel: number;
  armor: ArmorTraining;
  shields: boolean;
  saves: [Ability, Ability];
  skillPicks: number;
  skillOptions: Skill[] | "any";
  spellAbility: Ability | null;
  abilities: ClassAbility[];
  startingKits: StartingKit[];
}

export interface StartingKit {
  id: string;
  name: string;
  items: string[]; // catalog ids
  gold: number;
}

export const CLASS_IDS = ["warrior", "rogue", "mage", "cleric", "ranger", "bard"] as const;
export type ClassId = (typeof CLASS_IDS)[number];

/** Number of starting abilities chosen at level 1. */
export const STARTING_ABILITY_PICKS = 2;
/** Levels at which a new class ability is gained. */
export const ABILITY_GAIN_LEVELS = [3, 5, 7, 9];

export const CLASSES: Record<ClassId, ClassDef> = {
  warrior: {
    id: "warrior",
    name: "Warrior",
    tagline: "A trained fighter who wins through steel, grit and tactics.",
    primary: ["str", "con"],
    baseHp: 12,
    hpPerLevel: 7,
    armor: "heavy",
    shields: true,
    saves: ["str", "con"],
    skillPicks: 2,
    skillOptions: ["athletics", "acrobatics", "intimidation", "perception", "survival"],
    spellAbility: null,
    abilities: [
      { id: "second_wind", name: "Second Wind", minLevel: 1, focusCost: 1, kind: "heal", dice: "1d10+5", description: "Catch your breath and regain 1d10 + your level HP." },
      { id: "power_strike", name: "Power Strike", minLevel: 1, focusCost: 1, kind: "attack", dice: "1d8", ability: "str", description: "On a hit, deal an extra 1d8 damage." },
      { id: "shield_wall", name: "Shield Wall", minLevel: 1, focusCost: 1, kind: "buff", description: "You and one adjacent ally gain +2 Defense until your next turn." },
      { id: "battle_cry", name: "Battle Cry", minLevel: 1, focusCost: 1, kind: "buff", description: "Allies who can hear you have advantage on their next attack." },
      { id: "cleave", name: "Cleave", minLevel: 1, focusCost: 0, kind: "passive", description: "When you drop a foe to 0 HP, make one attack against another adjacent foe." },
      { id: "action_surge", name: "Action Surge", minLevel: 3, focusCost: 2, kind: "utility", description: "Take one additional action on your turn." },
      { id: "riposte", name: "Riposte", minLevel: 3, focusCost: 1, kind: "attack", dice: "1d8", ability: "str", description: "When a foe misses you in melee, strike back immediately." },
      { id: "extra_attack", name: "Extra Attack", minLevel: 5, focusCost: 0, kind: "passive", description: "Attack twice when you take the Attack action." },
      { id: "indomitable", name: "Indomitable", minLevel: 7, focusCost: 1, kind: "utility", description: "Reroll a failed saving throw and keep the new roll." },
      { id: "champions_strike", name: "Champion's Strike", minLevel: 9, focusCost: 2, kind: "attack", dice: "3d8", ability: "str", description: "A devastating blow dealing an extra 3d8 damage; scores a critical hit on 18–20." },
    ],
    startingKits: [
      { id: "sword_board", name: "Sword & Board", items: ["longsword", "shield", "chain_mail", "healing_potion", "rations", "rope"], gold: 10 },
      { id: "two_hander", name: "Two-Hander", items: ["greataxe", "scale_mail", "javelin", "healing_potion", "rations", "torch"], gold: 10 },
    ],
  },
  rogue: {
    id: "rogue",
    name: "Rogue",
    tagline: "A quick, sly specialist who strikes where it hurts.",
    primary: ["dex", "cha"],
    baseHp: 8,
    hpPerLevel: 5,
    armor: "light",
    shields: false,
    saves: ["dex", "int"],
    skillPicks: 4,
    skillOptions: ["acrobatics", "stealth", "deception", "persuasion", "perception", "investigation", "athletics", "intimidation"],
    spellAbility: null,
    abilities: [
      { id: "sneak_attack", name: "Sneak Attack", minLevel: 1, focusCost: 0, kind: "attack", dice: "2d6", ability: "dex", description: "Once per turn, deal +2d6 when you have advantage or an ally is next to your target." },
      { id: "cunning_action", name: "Cunning Action", minLevel: 1, focusCost: 0, kind: "utility", description: "Dash, Disengage or Hide as a bonus action." },
      { id: "dirty_trick", name: "Dirty Trick", minLevel: 1, focusCost: 1, kind: "control", ability: "dex", description: "Blind, trip or disarm a foe who fails a Dexterity save." },
      { id: "silver_tongue", name: "Silver Tongue", minLevel: 1, focusCost: 1, kind: "utility", description: "Gain advantage on one Deception or Persuasion check." },
      { id: "lockbreaker", name: "Lockbreaker", minLevel: 1, focusCost: 0, kind: "passive", description: "Double proficiency on checks to pick locks and disarm traps." },
      { id: "uncanny_dodge", name: "Uncanny Dodge", minLevel: 3, focusCost: 1, kind: "utility", description: "Halve the damage of one attack that hits you." },
      { id: "shadow_step", name: "Shadow Step", minLevel: 3, focusCost: 1, kind: "utility", description: "Move from one shadow to another you can see within 60 ft." },
      { id: "evasion", name: "Evasion", minLevel: 5, focusCost: 0, kind: "passive", description: "Take no damage instead of half when you succeed on a Dexterity save." },
      { id: "assassinate", name: "Assassinate", minLevel: 7, focusCost: 2, kind: "attack", dice: "4d6", ability: "dex", description: "Against a surprised foe, your first hit deals an extra 4d6." },
      { id: "slippery_mind", name: "Slippery Mind", minLevel: 9, focusCost: 0, kind: "passive", description: "Gain proficiency in Wisdom and Charisma saves." },
    ],
    startingKits: [
      { id: "burglar", name: "Burglar", items: ["shortsword", "dagger", "leather_armor", "thieves_tools", "rope", "healing_potion"], gold: 15 },
      { id: "sharpshooter", name: "Sharpshooter", items: ["shortbow", "dagger", "leather_armor", "arrows", "healing_potion", "rations"], gold: 15 },
    ],
  },
  mage: {
    id: "mage",
    name: "Mage",
    tagline: "A scholar of arcane forces who bends reality with spells.",
    primary: ["int", "dex"],
    baseHp: 6,
    hpPerLevel: 4,
    armor: "none",
    shields: false,
    saves: ["int", "wis"],
    skillPicks: 2,
    skillOptions: ["arcana", "lore", "investigation", "medicine", "perception"],
    spellAbility: "int",
    abilities: [
      { id: "arcane_bolt", name: "Arcane Bolt", minLevel: 1, focusCost: 0, kind: "attack", dice: "1d10", ability: "int", description: "A ranged spell attack dealing 1d10 force damage. At will." },
      { id: "fireball_minor", name: "Flame Burst", minLevel: 1, focusCost: 1, kind: "attack", dice: "3d6", ability: "int", description: "Creatures in a 10-ft burst make a Dexterity save or take 3d6 fire (half on success)." },
      { id: "arcane_shield", name: "Arcane Shield", minLevel: 1, focusCost: 1, kind: "buff", description: "As a reaction, gain +5 Defense until your next turn." },
      { id: "sleep", name: "Slumber", minLevel: 1, focusCost: 1, kind: "control", ability: "int", description: "One creature makes a Wisdom save or falls asleep for 1 minute." },
      { id: "mage_hand", name: "Minor Magic", minLevel: 1, focusCost: 0, kind: "utility", description: "Light, a spectral hand, small illusions and other cantrip tricks." },
      { id: "misty_step", name: "Misty Step", minLevel: 3, focusCost: 1, kind: "utility", description: "Teleport up to 30 ft to a spot you can see." },
      { id: "lightning_arc", name: "Lightning Arc", minLevel: 3, focusCost: 2, kind: "attack", dice: "4d6", ability: "int", description: "Lightning leaps between up to 3 foes, 4d6 each on a failed Dex save." },
      { id: "counterspell", name: "Counterspell", minLevel: 5, focusCost: 2, kind: "control", ability: "int", description: "Interrupt a creature casting a spell; contested Intelligence check." },
      { id: "polymorph", name: "Polymorph", minLevel: 7, focusCost: 3, kind: "control", ability: "int", description: "Transform a creature into a harmless beast on a failed Wisdom save." },
      { id: "meteor", name: "Falling Star", minLevel: 9, focusCost: 4, kind: "attack", dice: "8d6", ability: "int", description: "A blazing meteor deals 8d6 fire in a 20-ft burst (Dex save for half)." },
    ],
    startingKits: [
      { id: "scholar", name: "Scholar", items: ["quarterstaff", "spellbook", "arcane_focus", "healing_potion", "rations"], gold: 20 },
      { id: "battle_mage", name: "Battle Mage", items: ["dagger", "arcane_focus", "padded_armor", "healing_potion", "torch"], gold: 15 },
    ],
  },
  cleric: {
    id: "cleric",
    name: "Cleric",
    tagline: "A devoted servant of a higher power who heals and smites.",
    primary: ["wis", "con"],
    baseHp: 10,
    hpPerLevel: 5,
    armor: "medium",
    shields: true,
    saves: ["wis", "cha"],
    skillPicks: 2,
    skillOptions: ["medicine", "lore", "persuasion", "perception", "arcana"],
    spellAbility: "wis",
    abilities: [
      { id: "healing_word", name: "Healing Word", minLevel: 1, focusCost: 1, kind: "heal", dice: "2d8", ability: "wis", description: "A creature within 60 ft regains 2d8 + your Wisdom modifier HP." },
      { id: "sacred_flame", name: "Sacred Flame", minLevel: 1, focusCost: 0, kind: "attack", dice: "1d8", ability: "wis", description: "A foe makes a Dexterity save or takes 1d8 radiant. At will." },
      { id: "bless", name: "Bless", minLevel: 1, focusCost: 1, kind: "buff", description: "Up to three allies add 1d4 to attacks and saves for 1 minute." },
      { id: "turn_undead", name: "Turn Undead", minLevel: 1, focusCost: 1, kind: "control", ability: "wis", description: "Undead within 30 ft make a Wisdom save or flee for 1 minute." },
      { id: "guiding_bolt", name: "Guiding Bolt", minLevel: 1, focusCost: 1, kind: "attack", dice: "4d6", ability: "wis", description: "Ranged spell attack dealing 4d6 radiant; the next attack on the target has advantage." },
      { id: "spiritual_weapon", name: "Spiritual Weapon", minLevel: 3, focusCost: 2, kind: "attack", dice: "1d8", ability: "wis", description: "Summon a floating weapon that attacks each turn for 1 minute." },
      { id: "mass_heal", name: "Mass Healing", minLevel: 3, focusCost: 2, kind: "heal", dice: "2d8", ability: "wis", description: "Up to five allies regain 2d8 + Wisdom modifier HP." },
      { id: "revivify", name: "Revivify", minLevel: 5, focusCost: 3, kind: "heal", description: "Return a creature that died within the last minute to life with 1 HP." },
      { id: "divine_shield", name: "Divine Ward", minLevel: 7, focusCost: 2, kind: "buff", description: "Allies within 10 ft gain resistance to all damage until your next turn." },
      { id: "divine_intervention", name: "Divine Intervention", minLevel: 9, focusCost: 4, kind: "utility", description: "Call on your deity for a miracle. The GM decides its form." },
    ],
    startingKits: [
      { id: "templar", name: "Templar", items: ["mace", "shield", "scale_mail", "holy_symbol", "healing_potion", "rations"], gold: 10 },
      { id: "pilgrim", name: "Pilgrim", items: ["quarterstaff", "chain_shirt", "holy_symbol", "healers_kit", "healing_potion"], gold: 15 },
    ],
  },
  ranger: {
    id: "ranger",
    name: "Ranger",
    tagline: "A wilderness hunter and tracker with a keen eye and a steady aim.",
    primary: ["dex", "wis"],
    baseHp: 10,
    hpPerLevel: 6,
    armor: "medium",
    shields: true,
    saves: ["str", "dex"],
    skillPicks: 3,
    skillOptions: ["survival", "perception", "stealth", "athletics", "lore", "medicine"],
    spellAbility: "wis",
    abilities: [
      { id: "hunters_mark", name: "Hunter's Mark", minLevel: 1, focusCost: 1, kind: "attack", dice: "1d6", ability: "wis", description: "Mark a foe; your hits deal +1d6 damage to it for 1 hour." },
      { id: "volley", name: "Volley", minLevel: 1, focusCost: 1, kind: "attack", dice: "1d8", ability: "dex", description: "Make a ranged attack against every foe in a 10-ft area." },
      { id: "natural_explorer", name: "Natural Explorer", minLevel: 1, focusCost: 0, kind: "passive", description: "Advantage on Survival checks to track and navigate; you can't get lost by non-magical means." },
      { id: "animal_bond", name: "Animal Bond", minLevel: 1, focusCost: 0, kind: "utility", description: "A loyal beast companion (wolf, hawk or similar) aids you." },
      { id: "camouflage", name: "Camouflage", minLevel: 1, focusCost: 1, kind: "utility", description: "Advantage on Stealth checks in natural terrain for 1 hour." },
      { id: "snare", name: "Snare", minLevel: 3, focusCost: 1, kind: "control", ability: "wis", description: "Set a trap; a creature that triggers it is restrained on a failed Dex save." },
      { id: "healing_herbs", name: "Healing Herbs", minLevel: 3, focusCost: 1, kind: "heal", dice: "1d8", ability: "wis", description: "Tend a wound: a creature regains 1d8 + Wisdom modifier HP." },
      { id: "extra_attack_r", name: "Extra Attack", minLevel: 5, focusCost: 0, kind: "passive", description: "Attack twice when you take the Attack action." },
      { id: "vanish", name: "Vanish", minLevel: 7, focusCost: 1, kind: "utility", description: "Hide as a bonus action, and you can't be tracked by non-magical means." },
      { id: "foe_slayer", name: "Foe Slayer", minLevel: 9, focusCost: 2, kind: "attack", dice: "2d10", ability: "dex", description: "Your next hit against a marked foe deals an extra 2d10." },
    ],
    startingKits: [
      { id: "archer", name: "Archer", items: ["longbow", "arrows", "shortsword", "leather_armor", "healing_potion", "rations"], gold: 10 },
      { id: "skirmisher", name: "Skirmisher", items: ["shortsword", "handaxe", "chain_shirt", "rope", "healing_potion", "rations"], gold: 10 },
    ],
  },
  bard: {
    id: "bard",
    name: "Bard",
    tagline: "A charismatic performer whose words and music are magic.",
    primary: ["cha", "dex"],
    baseHp: 8,
    hpPerLevel: 5,
    armor: "light",
    shields: false,
    saves: ["dex", "cha"],
    skillPicks: 3,
    skillOptions: "any",
    spellAbility: "cha",
    abilities: [
      { id: "inspiration", name: "Bardic Inspiration", minLevel: 1, focusCost: 1, kind: "buff", dice: "1d6", description: "An ally adds 1d6 to one check, attack or save within the next 10 minutes." },
      { id: "vicious_mockery", name: "Vicious Mockery", minLevel: 1, focusCost: 0, kind: "attack", dice: "1d4", ability: "cha", description: "A foe makes a Wisdom save or takes 1d4 psychic and has disadvantage on its next attack." },
      { id: "charm", name: "Charm", minLevel: 1, focusCost: 1, kind: "control", ability: "cha", description: "A humanoid makes a Wisdom save or regards you as a friend for 1 hour." },
      { id: "song_of_rest", name: "Song of Rest", minLevel: 1, focusCost: 1, kind: "heal", dice: "1d6", description: "During a short rest, allies regain an extra 1d6 HP." },
      { id: "jack_of_all_trades", name: "Jack of All Trades", minLevel: 1, focusCost: 0, kind: "passive", description: "Add half your proficiency bonus to checks you're not trained in." },
      { id: "thunderwave", name: "Thunderwave", minLevel: 3, focusCost: 1, kind: "attack", dice: "2d8", ability: "cha", description: "Creatures in a 15-ft cube make a Con save or take 2d8 thunder and are pushed back." },
      { id: "cutting_words", name: "Cutting Words", minLevel: 3, focusCost: 1, kind: "control", dice: "1d6", description: "Subtract 1d6 from a foe's attack, check or damage roll." },
      { id: "hypnotic_pattern", name: "Hypnotic Pattern", minLevel: 5, focusCost: 2, kind: "control", ability: "cha", description: "Creatures in a 30-ft cube make a Wisdom save or are dazed for 1 minute." },
      { id: "greater_invisibility", name: "Greater Invisibility", minLevel: 7, focusCost: 2, kind: "buff", description: "A creature becomes invisible for 1 minute, even while attacking." },
      { id: "mass_suggestion", name: "Mass Suggestion", minLevel: 9, focusCost: 3, kind: "control", ability: "cha", description: "Up to twelve creatures follow a reasonable suggestion on a failed Wisdom save." },
    ],
    startingKits: [
      { id: "minstrel", name: "Minstrel", items: ["rapier", "leather_armor", "lute", "healing_potion", "rations"], gold: 20 },
      { id: "swashbuckler", name: "Swashbuckler", items: ["rapier", "dagger", "leather_armor", "healing_potion", "rope"], gold: 15 },
    ],
  },
};

export function isClassId(s: string): s is ClassId {
  return (CLASS_IDS as readonly string[]).includes(s);
}

export function findClassAbility(classId: ClassId, abilityId: string): ClassAbility | undefined {
  return CLASSES[classId].abilities.find((a) => a.id === abilityId);
}
