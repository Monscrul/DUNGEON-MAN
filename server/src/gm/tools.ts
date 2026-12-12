/**
 * GM tool executors. Every change to game state happens here, and every call is validated:
 *   1. against the tool's zod schema,
 *   2. against the rules (dice bounds, rarity budgets, encounter budgets, ownership…).
 * Invalid calls return an error string to the AI explaining why, so it can correct itself.
 * Each successful change is saved to the database immediately (autosave).
 */
import { z } from "zod";
import {
  ABILITY_NAMES,
  BESTIARY,
  CLASSES,
  DAMAGE_TYPES,
  GM_TOOLS,
  ITEM_CATALOG,
  MonsterDef,
  SKILLS,
  abilityMod,
  critSpec,
  crXp,
  deriveStats,
  diceMax,
  formatCr,
  maxRarityForPartyLevel,
  maxXpAwardPerCall,
  parseDice,
  partyEncounterBudget,
  rarityRank,
  rollD20,
  rollDice,
  validateItemBudget,
  validateMonsterBudget,
  type Ability,
  type CampaignSettings,
  type Character,
  type ClassAbility,
  type Combatant,
  type DiceSpec,
  type GmToolName,
  type LiveState,
  type LogKind,
  type MonsterInstance,
  type PendingRoll,
  type RarityLevel,
  type Skill,
} from "@dm/shared";
import { addXp, itemFromCatalog, itemFromDef } from "../game/characters.js";
import { campaignView } from "../game/itemPolicy.js";
import { saveCharacter, saveLive, type CampaignRow, type SessionRow } from "../game/repo.js";
import { getDb, schema } from "../db/client.js";
import { eq } from "drizzle-orm";
import { cryptoDie, newId } from "../lib/util.js";
import {
  addEntry,
  findEntry,
  norm,
  updateEntry,
  type EventData,
  type FactData,
  type LocationData,
  type NpcData,
  type QuestData,
} from "./ledger.js";
import { readStorySection } from "./storyFile.js";

export class ToolError extends Error {}

export interface TurnHooks {
  log(kind: LogKind, text: string, extra?: { characterId?: string | null; data?: Record<string, unknown> }): Promise<void>;
  /** Push current party + live state to everyone in the room. */
  broadcast(): void;
  /** Wait for the player to click "Roll" (or the timeout). */
  awaitRoll(pending: PendingRoll): Promise<void>;
}

export interface TurnContext {
  campaign: CampaignRow;
  settings: CampaignSettings;
  session: SessionRow;
  live: LiveState;
  party: Map<string, Character>;
  /** userId owning each character */
  owners: Map<string, string>;
  turn: number;
  /** Rolls/attacks resolved this turn (for the verifier). */
  rolls: number;
  /** Human-readable changes made this turn. */
  changes: string[];
  /** Names registered this turn via create_npc / create_location. */
  registered: string[];
  hooks: TurnHooks;
}

// ---------------------------------------------------------------------------
// Lookup helpers
// ---------------------------------------------------------------------------

function findPc(ctx: TurnContext, name: string): Character {
  const n = norm(name);
  const all = [...ctx.party.values()];
  const exact = all.find((c) => norm(c.name) === n || c.id === name);
  if (exact) return exact;
  const first = all.filter((c) => norm(c.name).split(" ")[0] === n.split(" ")[0]);
  if (first.length === 1) return first[0];
  throw new ToolError(`No player character named "${name}". Party: ${all.map((c) => c.name).join(", ") || "none"}.`);
}

function findMonster(ctx: TurnContext, name: string): MonsterInstance {
  const n = norm(name);
  const m = ctx.live.combat.monsters.find((x) => norm(x.name) === n || x.id === name);
  if (!m) {
    const names = ctx.live.combat.monsters.filter((x) => !x.defeated).map((x) => x.name);
    throw new ToolError(`No monster named "${name}" in this combat. Active monsters: ${names.join(", ") || "none"}.`);
  }
  return m;
}

function findTarget(ctx: TurnContext, name: string): { pc?: Character; monster?: MonsterInstance } {
  try {
    return { pc: findPc(ctx, name) };
  } catch {
    try {
      return { monster: findMonster(ctx, name) };
    } catch {
      throw new ToolError(`No character or monster named "${name}".`);
    }
  }
}

function view(ctx: TurnContext, c: Character) {
  return campaignView(c, ctx.settings.itemPolicy, ctx.campaign.id);
}
function stats(ctx: TurnContext, c: Character) {
  return deriveStats(view(ctx, c).character);
}

function avgPartyLevel(ctx: TurnContext): number {
  const ls = [...ctx.party.values()].map((c) => c.level);
  return ls.length ? Math.round(ls.reduce((a, b) => a + b, 0) / ls.length) : 1;
}

function dice(notation: string): DiceSpec {
  const s = parseDice(notation);
  if (!s) throw new ToolError(`"${notation}" isn't valid dice notation.`);
  return s;
}

const roll = (spec: DiceSpec) => rollDice(spec, cryptoDie);

async function persistPc(ctx: TurnContext, c: Character) {
  await saveCharacter(c);
}
async function persistLive(ctx: TurnContext) {
  ctx.live.lastActivityAt = Date.now();
  await saveLive(ctx.session.id, ctx.live);
}

async function change(ctx: TurnContext, text: string, extra?: { characterId?: string | null; data?: Record<string, unknown> }) {
  ctx.changes.push(text);
  await ctx.hooks.log("system", text, extra);
  ctx.hooks.broadcast();
}

function guessSaveAbility(text: string): Ability | null {
  const m = /(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) save/i.exec(text);
  if (!m) return null;
  const map: Record<string, Ability> = { strength: "str", dexterity: "dex", constitution: "con", intelligence: "int", wisdom: "wis", charisma: "cha" };
  return map[m[1].toLowerCase()];
}

function saveAbilityForDamage(type: string): Ability {
  if (["poison", "necrotic"].includes(type)) return "con";
  if (["psychic"].includes(type)) return "wis";
  return "dex";
}

// ---------------------------------------------------------------------------
// Damage & healing
// ---------------------------------------------------------------------------

async function damagePc(ctx: TurnContext, c: Character, amount: number, type: string): Promise<string> {
  const st = stats(ctx, c);
  let dmg = amount;
  let note = "";
  if (st.resistances.includes(type)) {
    dmg = Math.floor(dmg / 2);
    note = ` (halved by ${type} resistance)`;
  }
  if (c.tempHp > 0) {
    const absorbed = Math.min(c.tempHp, dmg);
    c.tempHp -= absorbed;
    dmg -= absorbed;
  }
  c.hp = Math.max(0, c.hp - dmg);
  let tail = "";
  if (c.hp === 0) {
    if (st.perk === "relentless" && !c.conditions.some((x) => x.name === "Relentless spent")) {
      c.hp = 1;
      c.conditions.push({ name: "Relentless spent", note: "Recovers on a long rest" });
      tail = ` ${c.name} should have fallen, but Relentless keeps them standing at 1 HP!`;
    } else if (!c.conditions.some((x) => x.name === "Unconscious")) {
      c.conditions.push({ name: "Unconscious", note: "At 0 HP. Needs healing; the GM may call for Constitution saves (DC 10) to stay alive." });
      tail = ` ${c.name} drops to 0 HP and falls unconscious!`;
    }
  }
  await persistPc(ctx, c);
  return `${c.name} takes ${dmg} ${type} damage${note}: ${c.hp}/${st.maxHp} HP.${tail}`;
}

async function damageMonster(ctx: TurnContext, m: MonsterInstance, amount: number, type: string): Promise<string> {
  m.hp = Math.max(0, m.hp - amount);
  let tail = "";
  if (m.hp === 0 && !m.defeated) {
    m.defeated = true;
    tail = ` ${m.name} is defeated!`;
  }
  await persistLive(ctx);
  return `${m.name} takes ${amount} ${type} damage (${m.hp}/${m.maxHp} HP).${tail}`;
}

async function healPc(ctx: TurnContext, c: Character, amount: number): Promise<string> {
  const st = stats(ctx, c);
  const before = c.hp;
  c.hp = Math.min(st.maxHp, c.hp + amount);
  if (c.hp > 0) c.conditions = c.conditions.filter((x) => x.name !== "Unconscious");
  await persistPc(ctx, c);
  return `${c.name} regains ${c.hp - before} HP (${c.hp}/${st.maxHp}).`;
}

function knownAbility(c: Character, id: string): ClassAbility {
  const def = CLASSES[c.classId].abilities.find((a) => a.id === id || norm(a.name) === norm(id));
  if (!def || !c.abilities.includes(def.id))
    throw new ToolError(`${c.name} doesn't know an ability called "${id}". Known: ${c.abilities.join(", ")}.`);
  return def;
}

function spendFocus(ctx: TurnContext, c: Character, ab: ClassAbility) {
  if (ab.focusCost > c.focus) throw new ToolError(`${c.name} needs ${ab.focusCost} Focus for ${ab.name} but has ${c.focus}. They can't use it right now.`);
  c.focus -= ab.focusCost;
}

// ---------------------------------------------------------------------------
// Executors
// ---------------------------------------------------------------------------

type Exec<N extends GmToolName> = (ctx: TurnContext, input: z.infer<(typeof GM_TOOLS)[N]["input"]>) => Promise<string>;

const requestRoll: Exec<"request_roll"> = async (ctx, input) => {
  const c = findPc(ctx, input.character);
  const st = stats(ctx, c);
  if (c.hp <= 0 && input.kind !== "save") throw new ToolError(`${c.name} is unconscious and can only make saving throws.`);
  let modifier = 0;
  let label = "";
  let dc: number | null = input.dc ?? null;
  let monster: MonsterInstance | null = null;
  let attackInfo: { name: string; damage: DiceSpec; damageMod: number; damageType: string; ability: ClassAbility | null; extra: { spec: DiceSpec; type: string }[]; critMin: number } | null = null;

  if (input.kind === "check") {
    if (input.dc === undefined) throw new ToolError("Checks need a dc.");
    if (input.skill) {
      modifier = st.skills[input.skill as Skill];
      label = `${SKILLS[input.skill as Skill].name} check`;
    } else if (input.ability) {
      modifier = st.mods[input.ability];
      label = `${ABILITY_NAMES[input.ability]} check`;
    } else throw new ToolError("Checks need a skill or an ability.");
  } else if (input.kind === "save") {
    if (!input.ability || input.dc === undefined) throw new ToolError("Saving throws need an ability and a dc.");
    modifier = st.saves[input.ability];
    label = `${ABILITY_NAMES[input.ability]} saving throw`;
  } else {
    if (!ctx.live.combat.active) throw new ToolError("Attacks happen in combat. Call start_combat first.");
    if (!input.attackTarget) throw new ToolError("Attacks need an attackTarget (a monster's name).");
    monster = findMonster(ctx, input.attackTarget);
    if (monster.defeated) throw new ToolError(`${monster.name} is already defeated.`);
    dc = monster.defense;
    const items = view(ctx, c).character.inventory.filter((i) => i.equipped && i.weapon);
    const wanted = input.weaponOrAbility?.trim();
    const classAb = wanted ? CLASSES[c.classId].abilities.find((a) => (a.id === wanted || norm(a.name) === norm(wanted)) && a.kind === "attack") : undefined;
    let ab: ClassAbility | null = null;
    if (classAb) {
      ab = knownAbility(c, classAb.id);
      if (ab.focusCost > c.focus) throw new ToolError(`${c.name} needs ${ab.focusCost} Focus for ${ab.name} but has ${c.focus}.`);
    }
    const cls = CLASSES[c.classId];
    const isSpell = ab && ab.ability && ab.ability === cls.spellAbility;
    if (isSpell && ab) {
      modifier = st.spellAttack ?? st.mods[ab.ability!] + st.proficiency;
      const dtype = DAMAGE_TYPES.find((t) => ab!.description.toLowerCase().includes(t)) ?? "force";
      attackInfo = { name: ab.name, damage: dice(ab.dice ?? "1d6"), damageMod: st.mods[ab.ability!], damageType: dtype, ability: ab, extra: [], critMin: 20 };
    } else {
      const weapon = wanted && !classAb ? items.find((i) => norm(i.name).includes(norm(wanted))) : items[0];
      if (wanted && !classAb && !weapon) throw new ToolError(`${c.name} has no equipped weapon or attack ability called "${wanted}". Equipped: ${items.map((i) => i.name).join(", ") || "none (unarmed)"}.`);
      const atk = weapon ? st.attacks.find((a) => a.name === weapon.name) : st.attacks[0];
      modifier = atk?.bonus ?? st.mods.str + st.proficiency;
      const abil: Ability = weapon?.weapon ? (weapon.weapon.ability === "finesse" ? (st.mods.dex >= st.mods.str ? "dex" : "str") : weapon.weapon.ability) : "str";
      const dmgBonus = (weapon?.effects ?? []).filter((e) => e.type === "damage_bonus").reduce((s, e) => s + (e.type === "damage_bonus" ? e.amount : 0), 0);
      attackInfo = {
        name: ab ? `${ab.name} (${weapon?.name ?? "unarmed"})` : weapon?.name ?? "Unarmed Strike",
        damage: weapon?.weapon ? dice(weapon.weapon.damage) : { count: 0, sides: 0, modifier: 1 },
        damageMod: st.mods[abil] + dmgBonus,
        damageType: weapon?.weapon?.damageType ?? "bludgeoning",
        ability: ab,
        extra: [
          ...(weapon?.effects ?? []).filter((e) => e.type === "extra_damage").map((e) => (e.type === "extra_damage" ? { spec: dice(e.dice), type: e.damageType } : null)!),
          ...(ab?.dice ? [{ spec: dice(ab.dice), type: weapon?.weapon?.damageType ?? "bludgeoning" }] : []),
        ],
        critMin: ab?.id === "champions_strike" ? 18 : 20,
      };
    }
    label = `Attack on ${monster.name} with ${attackInfo.name}`;
  }

  // Ask the player to roll (the server generates the number).
  const owner = ctx.owners.get(c.id) ?? "";
  const pending: PendingRoll = {
    id: newId("r_"),
    characterId: c.id,
    characterName: c.name,
    userId: owner,
    kind: input.kind,
    label,
    dc,
    mode: input.mode,
    expiresAt: Date.now(),
  };
  await ctx.hooks.awaitRoll(pending);

  const d20 = rollD20(input.mode, cryptoDie);
  const total = d20.kept + modifier;
  ctx.rolls++;
  const modeNote = input.mode === "normal" ? "" : ` (${input.mode}: ${d20.rolls.join(" & ")})`;
  const modStr = modifier >= 0 ? `+${modifier}` : `${modifier}`;

  if (input.kind !== "attack") {
    const nat20 = d20.kept === 20;
    const nat1 = d20.kept === 1;
    const success = total >= (dc ?? 10);
    const outcome = nat20 ? "CRITICAL SUCCESS" : nat1 ? "FUMBLE (natural 1)" : success ? "SUCCESS" : "FAILURE";
    const text = `${c.name}: ${label}, rolled ${d20.kept}${modStr} = ${total} vs DC ${dc}: ${outcome}${modeNote}.`;
    await ctx.hooks.log("roll", text, { characterId: c.id, data: { d20: d20.rolls, kept: d20.kept, modifier, total, dc, outcome, label, reason: input.reason } });
    ctx.hooks.broadcast();
    return `${text} Narrate the outcome to match this result.`;
  }

  // Attack resolution
  const info = attackInfo!;
  const m = monster!;
  const crit = d20.kept >= info.critMin;
  const hit = crit || (d20.kept !== 1 && total >= m.defense);
  if (info.ability) spendFocus(ctx, c, info.ability);
  if (!hit) {
    await persistPc(ctx, c);
    const text = `${c.name} attacks ${m.name} with ${info.name}: rolled ${d20.kept}${modStr} = ${total} vs Defense ${m.defense}: MISS${d20.kept === 1 ? " (natural 1)" : ""}${modeNote}.`;
    await ctx.hooks.log("roll", text, { characterId: c.id, data: { d20: d20.rolls, kept: d20.kept, modifier, total, dc: m.defense, outcome: "MISS", label } });
    ctx.hooks.broadcast();
    return text;
  }
  const base = roll(crit ? critSpec(info.damage) : info.damage);
  let dmg = Math.max(1, base.total + info.damageMod);
  const parts = [`${base.rolls.join("+") || base.total}${info.damageMod ? (info.damageMod > 0 ? `+${info.damageMod}` : info.damageMod) : ""}`];
  for (const x of info.extra) {
    const r = roll(crit ? critSpec(x.spec) : x.spec);
    dmg += r.total;
    parts.push(`${r.total} ${x.type}`);
  }
  await persistPc(ctx, c);
  const dmgText = await damageMonster(ctx, m, dmg, info.damageType);
  const text = `${c.name} attacks ${m.name} with ${info.name}: rolled ${d20.kept}${modStr} = ${total} vs Defense ${m.defense}: ${crit ? "CRITICAL HIT" : "HIT"}${modeNote}. Damage ${dmg} (${parts.join(" + ")}). ${dmgText}`;
  await ctx.hooks.log("roll", text, { characterId: c.id, data: { d20: d20.rolls, kept: d20.kept, modifier, total, dc: m.defense, outcome: crit ? "CRIT" : "HIT", damage: dmg, label } });
  ctx.hooks.broadcast();
  return text;
};

const monsterAction: Exec<"monster_action"> = async (ctx, input) => {
  if (!ctx.live.combat.active) throw new ToolError("No combat is active.");
  const m = findMonster(ctx, input.monster);
  if (m.defeated) throw new ToolError(`${m.name} is defeated and can't act.`);
  const atk = m.attacks.find((a) => norm(a.name) === norm(input.attack)) ?? m.attacks.find((a) => norm(a.name).includes(norm(input.attack)));
  if (!atk) throw new ToolError(`${m.name} has no attack called "${input.attack}". Its attacks: ${m.attacks.map((a) => a.name).join(", ")}.`);
  const c = findPc(ctx, input.character);
  const st = stats(ctx, c);
  ctx.rolls++;
  const spec = dice(atk.damage);
  if (atk.saveDc) {
    const ab = saveAbilityForDamage(atk.damageType);
    const save = rollD20("normal", cryptoDie);
    const total = save.kept + st.saves[ab];
    const ok = total >= atk.saveDc;
    const r = roll(spec);
    const amount = ok ? Math.floor(r.total / 2) : r.total;
    const dmgText = amount > 0 ? await damagePc(ctx, c, amount, atk.damageType) : `${c.name} takes no damage.`;
    const text = `${m.name} uses ${atk.name} on ${c.name}. ${c.name} rolls a ${ABILITY_NAMES[ab]} save: ${save.kept}+${st.saves[ab]} = ${total} vs DC ${atk.saveDc}: ${ok ? "SAVED (half damage)" : "FAILED"}. ${dmgText}`;
    await ctx.hooks.log("roll", text, { characterId: c.id, data: { d20: save.rolls, kept: save.kept, total, dc: atk.saveDc, outcome: ok ? "SUCCESS" : "FAILURE", label: `${atk.name} save` } });
    ctx.hooks.broadcast();
    return text;
  }
  const d20 = rollD20(input.mode, cryptoDie);
  const total = d20.kept + atk.bonus;
  const crit = d20.kept === 20;
  const hit = crit || (d20.kept !== 1 && total >= st.defense);
  if (!hit) {
    const text = `${m.name} attacks ${c.name} with ${atk.name}: ${d20.kept}+${atk.bonus} = ${total} vs Defense ${st.defense}: MISS.`;
    await ctx.hooks.log("roll", text, { characterId: c.id, data: { d20: d20.rolls, kept: d20.kept, total, dc: st.defense, outcome: "MISS", label: `${m.name}: ${atk.name}` } });
    ctx.hooks.broadcast();
    return text;
  }
  const r = roll(crit ? critSpec(spec) : spec);
  const dmgText = await damagePc(ctx, c, Math.max(0, r.total), atk.damageType);
  const text = `${m.name} attacks ${c.name} with ${atk.name}: ${d20.kept}+${atk.bonus} = ${total} vs Defense ${st.defense}: ${crit ? "CRITICAL HIT" : "HIT"} for ${r.total}. ${dmgText}`;
  await ctx.hooks.log("roll", text, { characterId: c.id, data: { d20: d20.rolls, kept: d20.kept, total, dc: st.defense, outcome: crit ? "CRIT" : "HIT", damage: r.total, label: `${m.name}: ${atk.name}` } });
  ctx.hooks.broadcast();
  return text;
};

const applyDamage: Exec<"apply_damage"> = async (ctx, input) => {
  const spec = dice(input.dice);
  const lvl = avgPartyLevel(ctx);
  const cap = lvl <= 4 ? 40 : 100;
  if (diceMax(spec) > cap)
    throw new ToolError(`${input.dice} can deal ${diceMax(spec)} damage; hazards for a level-${lvl} party max out at ${cap} (e.g. ${lvl <= 4 ? "1d10 setback, 2d10 dangerous, 4d10 deadly" : "2d10 setback, 4d10 dangerous, 10d10 deadly"}).`);
  const t = findTarget(ctx, input.target);
  const r = roll(spec);
  ctx.rolls++;
  const text = t.pc ? await damagePc(ctx, t.pc, r.total, input.damageType) : await damageMonster(ctx, t.monster!, r.total, input.damageType);
  await change(ctx, `${input.reason}: ${text}`, { characterId: t.pc?.id, data: { dice: input.dice, rolls: r.rolls } });
  return text;
};

const heal: Exec<"heal"> = async (ctx, input) => {
  const target = findPc(ctx, input.target);
  let amount: number;
  if (input.casterAbility) {
    const caster = input.caster ? findPc(ctx, input.caster) : target;
    const ab = knownAbility(caster, input.casterAbility);
    if (ab.kind !== "heal") throw new ToolError(`${ab.name} isn't a healing ability.`);
    if (!ab.dice) throw new ToolError(`${ab.name} doesn't restore a set amount of HP. Narrate its effect instead.`);
    spendFocus(ctx, caster, ab);
    const r = roll(dice(ab.dice));
    const st = stats(ctx, caster);
    amount = r.total + (ab.ability ? st.mods[ab.ability] : 0) + (ab.id === "second_wind" ? caster.level - 5 : 0);
    await persistPc(ctx, caster);
  } else if (input.dice) {
    const spec = dice(input.dice);
    const cap = 30 + 5 * avgPartyLevel(ctx);
    if (diceMax(spec) > cap) throw new ToolError(`Healing of ${input.dice} is too strong for this party's level (max ${cap}).`);
    amount = roll(spec).total;
  } else throw new ToolError("Give either casterAbility (with caster) or dice.");
  ctx.rolls++;
  const text = await healPc(ctx, target, Math.max(1, amount));
  await change(ctx, `${input.reason}: ${text}`, { characterId: target.id });
  return text;
};

const useItem: Exec<"use_item"> = async (ctx, input) => {
  const c = findPc(ctx, input.character);
  const usable = view(ctx, c).character.inventory;
  const item = usable.find((i) => norm(i.name) === norm(input.item)) ?? usable.find((i) => norm(i.name).includes(norm(input.item)));
  if (!item) throw new ToolError(`${c.name} doesn't have "${input.item}". Their items: ${usable.map((i) => i.name).join(", ") || "none"}.`);
  if (!item.consumable) throw new ToolError(`${item.name} isn't a consumable. Equipped gear applies its bonuses automatically.`);
  const results: string[] = [];
  for (const e of item.effects) {
    if (e.type === "heal") results.push(await healPc(ctx, c, roll(dice(e.dice)).total));
    if (e.type === "restore_focus") {
      const st = stats(ctx, c);
      const before = c.focus;
      c.focus = Math.min(st.maxFocus, c.focus + e.amount);
      results.push(`${c.name} regains ${c.focus - before} Focus.`);
    }
  }
  const real = c.inventory.find((i) => i.id === item.id)!;
  real.quantity -= 1;
  if (real.quantity <= 0) c.inventory = c.inventory.filter((i) => i.id !== item.id);
  await persistPc(ctx, c);
  const text = `${c.name} uses ${item.name}. ${results.join(" ") || "(No automatic effect: narrate it.)"}`;
  await change(ctx, text, { characterId: c.id });
  return text;
};

const useAbility: Exec<"use_ability"> = async (ctx, input) => {
  const c = findPc(ctx, input.character);
  const ab = knownAbility(c, input.ability);
  if (ab.kind === "attack") throw new ToolError(`${ab.name} is an attack ability. Use request_roll kind=attack with weaponOrAbility="${ab.id}".`);
  if (ab.kind === "passive") throw new ToolError(`${ab.name} is passive and always on; no need to activate it.`);
  if (ab.kind === "heal") throw new ToolError(`${ab.name} heals. Use the heal tool with casterAbility="${ab.id}".`);
  spendFocus(ctx, c, ab);
  await persistPc(ctx, c);
  const st = stats(ctx, c);
  let extra = "";
  const saveAb = guessSaveAbility(ab.description);
  if (saveAb && ab.ability) {
    const dc = 8 + st.proficiency + st.mods[ab.ability];
    extra = ` Save DC ${dc} (${ABILITY_NAMES[saveAb]}). If the target is a monster in combat, its save is rolled now:`;
    const targets = ctx.live.combat.active ? ctx.live.combat.monsters.filter((m) => !m.defeated && input.reason.toLowerCase().includes(m.name.toLowerCase())) : [];
    if (targets.length) {
      for (const m of targets) {
        const r = rollD20("normal", cryptoDie);
        const total = r.kept + abilityMod(m.scores[saveAb]);
        extra += ` ${m.name} rolls ${total}: ${total >= dc ? "SAVES (unaffected)" : "FAILS (affected)"}.`;
        ctx.rolls++;
      }
    } else extra += " (no monster named in reason; if needed, narrate per the DC).";
  }
  const text = `${c.name} uses ${ab.name} (${ab.focusCost} Focus, ${c.focus} left): ${ab.description}${extra}`;
  await change(ctx, text, { characterId: c.id });
  return text;
};

const rest: Exec<"rest"> = async (ctx, input) => {
  if (ctx.live.combat.active) throw new ToolError("You can't rest during combat.");
  const out: string[] = [];
  for (const c of ctx.party.values()) {
    const st = stats(ctx, c);
    if (input.kind === "long") {
      c.hp = st.maxHp;
      c.focus = st.maxFocus;
      c.tempHp = 0;
      c.conditions = [];
    } else {
      c.hp = Math.min(st.maxHp, c.hp + Math.ceil(st.maxHp / 2));
      c.focus = Math.min(st.maxFocus, c.focus + 1);
      if (c.hp > 0) c.conditions = c.conditions.filter((x) => x.name !== "Unconscious");
    }
    await persistPc(ctx, c);
    out.push(`${c.name} ${c.hp}/${st.maxHp} HP, ${c.focus} Focus`);
  }
  const text = `The party takes a ${input.kind} rest. ${out.join("; ")}.`;
  await change(ctx, text);
  return text;
};

const addCondition: Exec<"add_condition"> = async (ctx, input) => {
  const t = findTarget(ctx, input.target);
  const list = t.pc ? t.pc.conditions : t.monster!.conditions;
  if (!list.some((x) => norm(x.name) === norm(input.condition))) list.push({ name: input.condition, note: input.note });
  if (t.pc) await persistPc(ctx, t.pc);
  else await persistLive(ctx);
  const text = `${t.pc?.name ?? t.monster!.name} is now ${input.condition}.`;
  await change(ctx, text, { characterId: t.pc?.id });
  return text;
};

const removeCondition: Exec<"remove_condition"> = async (ctx, input) => {
  const t = findTarget(ctx, input.target);
  if (t.pc) {
    t.pc.conditions = t.pc.conditions.filter((x) => norm(x.name) !== norm(input.condition));
    await persistPc(ctx, t.pc);
  } else {
    t.monster!.conditions = t.monster!.conditions.filter((x) => norm(x.name) !== norm(input.condition));
    await persistLive(ctx);
  }
  const text = `${t.pc?.name ?? t.monster!.name} is no longer ${input.condition}.`;
  await change(ctx, text, { characterId: t.pc?.id });
  return text;
};

const grantItem: Exec<"grant_item"> = async (ctx, input) => {
  const c = findPc(ctx, input.character);
  const origin = ctx.campaign.name;
  let item;
  if (input.catalogId) {
    if (!ITEM_CATALOG[input.catalogId]) throw new ToolError(`No catalog item "${input.catalogId}". Catalog ids: ${Object.keys(ITEM_CATALOG).join(", ")}. Or describe a new item with "item".`);
    item = itemFromCatalog(input.catalogId, input.quantity, origin, ctx.campaign.id);
  } else if (input.item) {
    const errs = validateItemBudget(input.item);
    if (errs.length) throw new ToolError(errs.join(" "));
    const maxR = maxRarityForPartyLevel(avgPartyLevel(ctx));
    if (input.item.rarity === "legendary")
      throw new ToolError("Legendary items need the host's approval. Give a lesser item, or record_fact that the party has found something legendary the host can award.");
    if (rarityRank(input.item.rarity as RarityLevel) > rarityRank(maxR))
      throw new ToolError(`A ${input.item.rarity} item is too rare for a level-${avgPartyLevel(ctx)} party (max ${maxR}).`);
    item = itemFromDef(input.item, input.quantity, origin, ctx.campaign.id);
  } else throw new ToolError("Give catalogId or item.");
  const stack = item.catalogId ? c.inventory.find((i) => i.catalogId === item.catalogId && i.originCampaignId === item.originCampaignId) : undefined;
  if (stack) stack.quantity += item.quantity;
  else c.inventory.push(item);
  await persistPc(ctx, c);
  const text = `${c.name} receives ${item.name}${item.quantity > 1 ? ` ×${item.quantity}` : ""}${item.rarity !== "common" ? ` (${item.rarity.replace("_", " ")})` : ""}. ${input.reason}`;
  await change(ctx, text, { characterId: c.id, data: { loot: item } });
  return text;
};

const removeItem: Exec<"remove_item"> = async (ctx, input) => {
  const c = findPc(ctx, input.character);
  const item = c.inventory.find((i) => norm(i.name) === norm(input.item)) ?? c.inventory.find((i) => norm(i.name).includes(norm(input.item)));
  if (!item) throw new ToolError(`${c.name} doesn't have "${input.item}". Their items: ${c.inventory.map((i) => i.name).join(", ") || "none"}.`);
  if (input.quantity > item.quantity) throw new ToolError(`${c.name} only has ${item.quantity} ${item.name}.`);
  item.quantity -= input.quantity;
  if (item.quantity <= 0) c.inventory = c.inventory.filter((i) => i.id !== item.id);
  await persistPc(ctx, c);
  const text = `${c.name} loses ${item.name}${input.quantity > 1 ? ` ×${input.quantity}` : ""}. ${input.reason}`;
  await change(ctx, text, { characterId: c.id });
  return text;
};

const grantGold: Exec<"grant_gold"> = async (ctx, input) => {
  const targets = norm(input.character) === "party" ? [...ctx.party.values()] : [findPc(ctx, input.character)];
  if (!targets.length) throw new ToolError("The party is empty.");
  const each = Math.trunc(input.amount / targets.length);
  const lvl = avgPartyLevel(ctx);
  const cap = 100 + 150 * lvl * lvl;
  if (Math.abs(each) > cap) throw new ToolError(`${Math.abs(each)} gp per character is too much treasure at level ${lvl} (max ${cap} per award).`);
  for (const c of targets) if (each < 0 && c.gold + each < 0) throw new ToolError(`${c.name} only has ${c.gold} gp.`);
  for (const c of targets) {
    c.gold += each;
    await persistPc(ctx, c);
  }
  const text = `${targets.map((c) => c.name).join(", ")} ${each >= 0 ? "gain" : "spend"} ${Math.abs(each)} gp${targets.length > 1 ? " each" : ""}. ${input.reason}`;
  await change(ctx, text);
  return text;
};

const awardXp: Exec<"award_xp"> = async (ctx, input) => {
  const targets = norm(input.character) === "party" ? [...ctx.party.values()] : [findPc(ctx, input.character)];
  const out: string[] = [];
  for (const c of targets) {
    const cap = maxXpAwardPerCall(c.level);
    if (input.amount > cap) throw new ToolError(`${input.amount} XP is too much for one award at level ${c.level} (max ${cap}).`);
  }
  for (const c of targets) {
    const r = addXp(c, input.amount);
    await persistPc(ctx, c);
    out.push(r.summary);
  }
  const text = `${out.join(" ")} (${input.reason})`;
  await change(ctx, text);
  return text;
};

const startCombat: Exec<"start_combat"> = async (ctx, input) => {
  if (ctx.live.combat.active) throw new ToolError("Combat is already active. Use monster_action / request_roll, or end_combat first.");
  const party = [...ctx.party.values()];
  if (!party.length) throw new ToolError("No characters are in the party.");
  const defs: { def: MonsterDef; bestiaryId: string | null; count: number; name?: string }[] = [];
  for (const spec of input.monsters) {
    if (spec.bestiaryId) {
      const def = BESTIARY[spec.bestiaryId];
      if (!def) throw new ToolError(`Unknown bestiary id "${spec.bestiaryId}". Options: ${Object.keys(BESTIARY).join(", ")}. Or give a custom stat block.`);
      defs.push({ def, bestiaryId: spec.bestiaryId, count: spec.count, name: spec.name });
    } else if (spec.custom) {
      const errs = validateMonsterBudget(spec.custom);
      if (errs.length) throw new ToolError(errs.join(" "));
      defs.push({ def: spec.custom, bestiaryId: null, count: spec.count, name: spec.name });
    } else throw new ToolError("Each monster needs a bestiaryId or a custom stat block.");
  }
  const xpTotal = defs.reduce((s, d) => s + crXp(d.def.cr) * d.count, 0);
  const factor = { story: 0.6, normal: 1, hard: 1.4 }[ctx.settings.difficulty];
  const budget = Math.round(partyEncounterBudget(party.map((c) => c.level), 3) * factor);
  if (xpTotal > budget)
    throw new ToolError(`That encounter is worth ${xpTotal} XP, over this party's deadly budget of ${budget} XP (${ctx.settings.difficulty} difficulty). Use fewer or weaker monsters.`);

  const monsters: MonsterInstance[] = [];
  for (const d of defs) {
    const baseName = d.name || d.def.name;
    for (let i = 1; i <= d.count; i++) {
      let name = d.count > 1 ? `${baseName} ${i}` : baseName;
      let n = 2;
      while (monsters.some((m) => m.name === name) || party.some((p) => norm(p.name) === norm(name))) name = `${baseName} ${n++}`;
      monsters.push({
        id: newId("m_"), name, bestiaryId: d.bestiaryId, cr: d.def.cr, hp: d.def.hp, maxHp: d.def.hp, defense: d.def.defense,
        scores: d.def.scores, attacks: d.def.attacks, traits: d.def.traits, conditions: [], defeated: false,
      });
    }
  }
  const order: Combatant[] = [];
  const surprisedMonsters = input.surprise === "monsters_surprised";
  const surprisedParty = input.surprise === "party_surprised";
  for (const c of party) {
    const init = rollD20("normal", cryptoDie).kept + stats(ctx, c).initiative + (surprisedParty ? -10 : 0);
    order.push({ kind: "pc", id: c.id, name: c.name, initiative: init });
  }
  for (const m of monsters) {
    const init = rollD20("normal", cryptoDie).kept + abilityMod(m.scores.dex) + (surprisedMonsters ? -10 : 0);
    order.push({ kind: "monster", id: m.id, name: m.name, initiative: init });
  }
  order.sort((a, b) => b.initiative - a.initiative || (a.kind === "pc" ? -1 : 1));
  ctx.live.combat = { active: true, round: 1, turnIndex: 0, order, monsters };
  await persistLive(ctx);
  const roster = monsters
    .map((m) => `${m.name} (CR ${formatCr(m.cr)}, ${m.hp} HP, Defense ${m.defense}; attacks: ${m.attacks.map((a) => `${a.name} ${a.saveDc ? `DC ${a.saveDc}` : `+${a.bonus}`} ${a.damage} ${a.damageType}`).join(", ")})`)
    .join("; ");
  const text = `Combat begins! ${input.reason}. Initiative order: ${order.map((o) => `${o.name} ${o.initiative}`).join(", ")}. Monsters: ${roster}. ${order[0].name} acts first.`;
  await change(ctx, text);
  return `${text} Narrate the start of the fight. Don't resolve anyone's turn yet; the server runs the turn order.`;
};

const endCombat: Exec<"end_combat"> = async (ctx, input) => {
  if (!ctx.live.combat.active) throw new ToolError("No combat is active.");
  const defeated = ctx.live.combat.monsters.filter((m) => m.defeated);
  const xp = defeated.reduce((s, m) => s + crXp(m.cr), 0);
  const party = [...ctx.party.values()];
  const share = party.length ? Math.floor(xp / party.length) : 0;
  const results: string[] = [];
  if (share > 0) for (const c of party) {
    const r = addXp(c, share);
    await persistPc(ctx, c);
    results.push(r.summary);
  }
  ctx.live.combat = { active: false, round: 0, turnIndex: 0, order: [], monsters: [] };
  await persistLive(ctx);
  const text = `Combat ends (${input.outcome}). ${input.summary}${share ? ` Defeated foes are worth ${xp} XP: ${results.join(" ")}` : ""}`;
  await change(ctx, text);
  return text;
};

const createNpc: Exec<"create_npc"> = async (ctx, input) => {
  const existing = await findEntry<NpcData>(ctx.campaign.id, "npc", input.name);
  if (existing) {
    const updated = await updateEntry(existing, {
      met: true,
      role: existing.data.role || input.role,
      description: existing.data.description || input.description,
      voice: existing.data.voice || input.voice,
      location: input.location || existing.data.location,
    }, "party");
    ctx.registered.push(input.name);
    return `${input.name} was already canon${existing.data.met ? "" : " (from your adventure notes); the party has now met them"}. Keep them consistent: ${updated.data.role}. ${updated.data.description} Voice: ${updated.data.voice}. Status: ${updated.data.status}.${updated.data.secret ? ` Secret: ${updated.data.secret}` : ""}`;
  }
  await addEntry<NpcData>(ctx.campaign.id, "npc", input.name, {
    role: input.role, description: input.description, attitude: input.attitude, voice: input.voice,
    secret: input.secret, location: input.location, status: "alive", notes: [], met: true,
  }, { sessionNumber: ctx.session.number });
  ctx.registered.push(input.name);
  await change(ctx, `New NPC: ${input.name}, ${input.role}.`);
  return `${input.name} is now canon.`;
};

const updateNpc: Exec<"update_npc"> = async (ctx, input) => {
  const existing = await findEntry<NpcData>(ctx.campaign.id, "npc", input.name);
  if (!existing) throw new ToolError(`No NPC named "${input.name}" in the canon. Use create_npc first.`);
  const patch: Partial<NpcData> = {};
  if (input.status) patch.status = input.status;
  if (input.attitude) patch.attitude = input.attitude;
  if (input.location) patch.location = input.location;
  if (input.note) patch.notes = [...existing.data.notes, input.note].slice(-12);
  await updateEntry(existing, patch);
  const text = `${existing.name}: ${[input.status && `now ${input.status}`, input.attitude && `attitude ${input.attitude}`, input.location && `at ${input.location}`, input.note].filter(Boolean).join("; ")}.`;
  await change(ctx, text);
  return text;
};

const createLocation: Exec<"create_location"> = async (ctx, input) => {
  const existing = await findEntry<LocationData>(ctx.campaign.id, "location", input.name);
  ctx.registered.push(input.name);
  if (existing) {
    await updateEntry(existing, { description: existing.data.description || input.description }, "party");
    return `${input.name} was already canon: ${existing.data.description}${existing.data.secrets ? ` Secret: ${existing.data.secrets}` : ""}`;
  }
  await addEntry<LocationData>(ctx.campaign.id, "location", input.name, { description: input.description, region: input.region, secrets: "", visited: false }, { sessionNumber: ctx.session.number });
  await change(ctx, `New location: ${input.name}.`);
  return `${input.name} is now canon.`;
};

const moveParty: Exec<"move_party"> = async (ctx, input) => {
  const loc = await findEntry<LocationData>(ctx.campaign.id, "location", input.location);
  if (!loc) throw new ToolError(`"${input.location}" isn't a known location. Call create_location first.`);
  await updateEntry(loc, { visited: true }, "party");
  ctx.live.scene.location = loc.name;
  await persistLive(ctx);
  await getDb().update(schema.campaigns).set({ currentLocation: loc.name }).where(eq(schema.campaigns.id, ctx.campaign.id));
  ctx.campaign.currentLocation = loc.name;
  await change(ctx, `The party arrives at ${loc.name}.`);
  return `Party is now at ${loc.name}: ${loc.data.description}${loc.data.secrets ? ` (Secret: ${loc.data.secrets})` : ""}`;
};

const setScene: Exec<"set_scene"> = async (ctx, input) => {
  ctx.live.scene.description = input.description;
  if (input.timeOfDay) ctx.live.scene.timeOfDay = input.timeOfDay;
  await persistLive(ctx);
  ctx.hooks.broadcast();
  return "Scene updated.";
};

const updateQuest: Exec<"update_quest"> = async (ctx, input) => {
  const existing = await findEntry<QuestData>(ctx.campaign.id, "quest", input.title);
  if (existing) {
    await updateEntry(existing, {
      status: input.status,
      ...(input.description ? { description: input.description } : {}),
      ...(input.objective ? { objective: input.objective } : {}),
    });
  } else {
    await addEntry<QuestData>(ctx.campaign.id, "quest", input.title, { status: input.status, description: input.description ?? "", objective: input.objective ?? "" }, { sessionNumber: ctx.session.number });
  }
  const text = `Quest ${existing ? "updated" : "added"}: ${input.title} [${input.status}].`;
  await change(ctx, text);
  return text;
};

const recordFact: Exec<"record_fact"> = async (ctx, input) => {
  await addEntry<FactData>(ctx.campaign.id, "fact", input.fact.slice(0, 80), { fact: input.fact }, { visibility: input.visibility, sessionNumber: ctx.session.number });
  if (input.visibility === "party") await change(ctx, `Established: ${input.fact}`);
  return "Fact pinned as canon.";
};

const recordEvent: Exec<"record_event"> = async (ctx, input) => {
  await addEntry<EventData>(ctx.campaign.id, "event", input.summary.slice(0, 80), { summary: input.summary, turn: ctx.turn }, { sessionNumber: ctx.session.number });
  await change(ctx, `📜 ${input.summary}`);
  return "Event added to the timeline.";
};

const readStory: Exec<"read_story"> = async (ctx, input) => readStorySection(ctx.campaign, ctx.session, input.section);

const EXECUTORS: { [N in GmToolName]: Exec<N> } = {
  request_roll: requestRoll,
  monster_action: monsterAction,
  apply_damage: applyDamage,
  heal,
  use_item: useItem,
  use_ability: useAbility,
  rest,
  add_condition: addCondition,
  remove_condition: removeCondition,
  grant_item: grantItem,
  remove_item: removeItem,
  grant_gold: grantGold,
  award_xp: awardXp,
  start_combat: startCombat,
  end_combat: endCombat,
  create_npc: createNpc,
  update_npc: updateNpc,
  create_location: createLocation,
  move_party: moveParty,
  set_scene: setScene,
  update_quest: updateQuest,
  record_fact: recordFact,
  record_event: recordEvent,
  read_story: readStory,
};

/** Validate and run one tool call. Never throws: errors come back as { isError: true }. */
export async function executeTool(ctx: TurnContext, name: string, rawInput: unknown, allowed?: Set<string>): Promise<{ content: string; isError: boolean }> {
  if (!(name in GM_TOOLS)) return { content: `Unknown tool "${name}".`, isError: true };
  if (allowed && !allowed.has(name)) return { content: `The ${name} tool isn't available right now.`, isError: true };
  const tool = GM_TOOLS[name as GmToolName];
  const parsed = tool.input.safeParse(rawInput);
  if (!parsed.success) return { content: `Invalid input for ${name}: ${z.prettifyError(parsed.error)}`, isError: true };
  try {
    const exec = EXECUTORS[name as GmToolName] as Exec<GmToolName>;
    return { content: await exec(ctx, parsed.data as never), isError: false };
  } catch (e) {
    if (e instanceof ToolError) return { content: e.message, isError: true };
    throw e;
  }
}
