import { z } from "zod";
import { ABILITIES } from "../rules/abilities.js";
import { SKILL_IDS } from "../rules/skills.js";
import { isValidDice } from "../rules/dice.js";
import { DamageType, ItemDef } from "./item.js";
import { MonsterDef } from "../rules/bestiary.js";

const dice = z.string().max(16).refine(isValidDice, "Invalid dice notation (e.g. 2d6+1)");
const target = z.string().min(1).max(80).describe("A character's or monster's exact name as shown in the state snapshot");
const reason = z.string().max(300).describe("Short in-world reason, shown in the log");

/**
 * Every change to game state goes through one of these tools. The server validates each
 * call against this schema and then against the rules; invalid calls are returned to the
 * AI as errors with the reason.
 */
export const GM_TOOLS = {
  request_roll: {
    description:
      "Ask a player character to roll. The server rolls and computes modifiers from the sheet, and attacks are resolved automatically (hit, damage, HP). Call this whenever an outcome is uncertain. NEVER decide the result yourself. Wait for the result before narrating the outcome.",
    input: z.object({
      character: target,
      kind: z.enum(["check", "save", "attack"]),
      skill: z.enum(SKILL_IDS as [string, ...string[]]).optional().describe("For skill checks"),
      ability: z.enum(ABILITIES).optional().describe("For raw ability checks and saves"),
      dc: z.number().int().min(5).max(30).optional().describe("Difficulty for checks and saves: 8 trivial, 12 easy, 15 moderate, 18 hard, 22 extreme"),
      attackTarget: z.string().max(80).optional().describe("For attacks: the monster's exact name"),
      weaponOrAbility: z.string().max(80).optional().describe("For attacks: an equipped weapon name or class ability id"),
      mode: z.enum(["normal", "advantage", "disadvantage"]).default("normal"),
      reason,
    }),
  },
  monster_action: {
    description:
      "Resolve one monster's attack against a character during combat. The server rolls the attack (or the character's save) and the damage, then applies it.",
    input: z.object({
      monster: target,
      attack: z.string().max(60).describe("Name of one of the monster's attacks"),
      character: target,
      mode: z.enum(["normal", "advantage", "disadvantage"]).default("normal"),
    }),
  },
  apply_damage: {
    description:
      "Deal environmental or hazard damage (traps, falls, fire). The server rolls the dice you give, which must fit the party's level. Do not use this for weapon attacks: use request_roll or monster_action.",
    input: z.object({ target, dice, damageType: DamageType, reason }),
  },
  heal: {
    description:
      "Heal a character. Give casterAbility (a class ability id the caster knows, which spends Focus), or dice for other healing such as a shrine. The server rolls the dice.",
    input: z.object({
      target,
      caster: z.string().max(80).optional(),
      casterAbility: z.string().max(60).optional(),
      dice: dice.optional(),
      reason,
    }),
  },
  use_item: {
    description: "A character uses a consumable item they own (potion, tonic). The server applies its effects and removes it.",
    input: z.object({ character: target, item: z.string().max(80).describe("Exact item name from their inventory") }),
  },
  use_ability: {
    description:
      "A character uses a non-attack class ability (buff, control or utility). Spends its Focus cost. Attack abilities go through request_roll kind=attack.",
    input: z.object({ character: target, ability: z.string().max(60).describe("Class ability id"), reason }),
  },
  rest: {
    description: "The party rests. short: regain half max HP and 1 Focus. long: full HP and Focus, and conditions clear.",
    input: z.object({ kind: z.enum(["short", "long"]) }),
  },
  add_condition: {
    description: "Give a character or monster a condition (poisoned, prone, frightened, restrained, blinded, charmed and so on).",
    input: z.object({ target, condition: z.string().max(40), note: z.string().max(200).default("") }),
  },
  remove_condition: {
    description: "Remove a condition from a character or monster.",
    input: z.object({ target, condition: z.string().max(40) }),
  },
  grant_item: {
    description:
      "Give a character an item. Use catalogId for mundane gear (longsword, healing_potion, rope…), or describe a new item with effects from the effect vocabulary. Rarity must fit the item's power and the party's level.",
    input: z.object({
      character: target,
      catalogId: z.string().max(60).optional(),
      item: ItemDef.optional(),
      quantity: z.number().int().min(1).max(50).default(1),
      reason,
    }),
  },
  remove_item: {
    description: "Remove an item a character owns (lost, broken, given away, sold).",
    input: z.object({ character: target, item: z.string().max(80), quantity: z.number().int().min(1).max(50).default(1), reason }),
  },
  grant_gold: {
    description: "Give gold (positive) or take gold (negative, e.g. a purchase) from a character. 'party' splits evenly.",
    input: z.object({ character: z.string().max(80).describe("Character name or 'party'"), amount: z.number().int().min(-100000).max(100000), reason }),
  },
  award_xp: {
    description:
      "Award milestone or non-combat XP (clever solutions, social victories, story milestones). Combat XP is awarded automatically by end_combat.",
    input: z.object({ character: z.string().max(80).describe("Character name or 'party'"), amount: z.number().int().min(1).max(10000), reason }),
  },
  start_combat: {
    description:
      "Start combat. List monsters by bestiary id or as custom stat blocks; they must fit the party's encounter budget. The server rolls initiative for everyone and gives each monster a unique name (e.g. 'Goblin 2').",
    input: z.object({
      monsters: z
        .array(
          z.object({
            bestiaryId: z.string().max(60).optional(),
            custom: MonsterDef.optional(),
            count: z.number().int().min(1).max(8).default(1),
            name: z.string().max(60).optional().describe("Optional display name, e.g. 'Grisha the Bandit Chief'"),
          }),
        )
        .min(1)
        .max(6),
      surprise: z.enum(["none", "party_surprised", "monsters_surprised"]).default("none"),
      reason,
    }),
  },
  end_combat: {
    description: "End combat. XP for defeated monsters is awarded automatically.",
    input: z.object({ outcome: z.enum(["victory", "fled", "parley", "defeat"]), summary: z.string().max(400) }),
  },
  create_npc: {
    description:
      "Register a new named NPC as canon BEFORE using their name in narration. Never name an NPC who isn't in the Canon Reference without calling this first.",
    input: z.object({
      name: z.string().min(1).max(80),
      role: z.string().max(120),
      description: z.string().max(500),
      attitude: z.enum(["friendly", "neutral", "wary", "hostile"]),
      voice: z.string().max(200).describe("How they talk: accent, verbal tics, tone"),
      secret: z.string().max(300).default(""),
      location: z.string().max(80).default(""),
    }),
  },
  update_npc: {
    description: "Change a known NPC's status, attitude or location, or add a note about what happened with them.",
    input: z.object({
      name: z.string().max(80),
      status: z.enum(["alive", "dead", "missing", "captured", "departed"]).optional(),
      attitude: z.enum(["friendly", "neutral", "wary", "hostile"]).optional(),
      location: z.string().max(80).optional(),
      note: z.string().max(300).optional(),
    }),
  },
  create_location: {
    description: "Register a new named place as canon BEFORE using its name in narration.",
    input: z.object({ name: z.string().min(1).max(80), description: z.string().max(600), region: z.string().max(80).default("") }),
  },
  move_party: {
    description: "Move the party to a known location (create it first if it's new).",
    input: z.object({ location: z.string().max(80) }),
  },
  set_scene: {
    description: "Update the current situation: what's around the party right now, and the time of day.",
    input: z.object({ description: z.string().max(800), timeOfDay: z.string().max(40).optional() }),
  },
  update_quest: {
    description: "Create or update a quest in the party's quest log.",
    input: z.object({
      title: z.string().max(100),
      status: z.enum(["active", "completed", "failed"]),
      description: z.string().max(500).optional(),
      objective: z.string().max(300).optional(),
    }),
  },
  record_fact: {
    description:
      "Pin an established fact as canon (e.g. 'The bridge at Elmsford is destroyed'). Pinned facts must never be contradicted. visibility=gm keeps it hidden from players.",
    input: z.object({ fact: z.string().max(400), visibility: z.enum(["party", "gm"]).default("party") }),
  },
  record_event: {
    description: "Add a key story event to the timeline (major decisions, discoveries, deaths, betrayals).",
    input: z.object({ summary: z.string().max(400) }),
  },
  read_story: {
    description:
      "Read a section of STORY.md (the canon reference) or an earlier session log when you need detail not in your context. Sections: situation, party, quests, story, timeline, npcs, locations, factions, facts, threads, host_notes; or 'session:N'.",
    input: z.object({ section: z.string().max(40) }),
  },
} as const;

export type GmToolName = keyof typeof GM_TOOLS;
export const GM_TOOL_NAMES = Object.keys(GM_TOOLS) as GmToolName[];

export type GmToolInput<N extends GmToolName> = z.infer<(typeof GM_TOOLS)[N]["input"]>;

/** JSON Schema for a tool's input, for providers that need it. */
export function toolJsonSchema(name: GmToolName): Record<string, unknown> {
  const schema = z.toJSONSchema(GM_TOOLS[name].input, { target: "draft-7", io: "input" }) as Record<string, unknown>;
  delete schema.$schema;
  return schema;
}
