/**
 * Pure character mutations. Used by the REST routes and by the GM tool executors.
 * Every function returns a human-readable summary of what changed.
 */
import {
  CLASSES,
  ITEM_CATALOG,
  ItemInstance,
  deriveStats,
  levelForXp,
  maxFocus,
  pendingChoices,
  validateBuild,
  validateDraft,
  type Character,
  type CharacterDraft,
  type ItemDef,
  type LevelUpChoice,
} from "@dm/shared";
import { badRequest, newId } from "../lib/util.js";

export function itemFromCatalog(catalogId: string, quantity = 1, origin: string | null = null, originCampaignId: string | null = null): ItemInstance {
  const def = ITEM_CATALOG[catalogId];
  if (!def) throw badRequest(`Unknown catalog item "${catalogId}".`);
  return ItemInstance.parse({ ...def, id: newId("i_"), catalogId, quantity, equipped: false, origin, originCampaignId });
}

export function itemFromDef(def: ItemDef, quantity = 1, origin: string | null = null, originCampaignId: string | null = null): ItemInstance {
  return ItemInstance.parse({ ...def, id: newId("i_"), catalogId: null, quantity, equipped: false, origin, originCampaignId });
}

/** Builds a new level-1 character from a validated draft. */
export function buildCharacter(ownerId: string, draft: CharacterDraft): Character {
  const errors = validateDraft(draft);
  if (errors.length) throw badRequest("Character isn't valid yet.", errors);
  const cls = CLASSES[draft.classId];
  const kit = cls.startingKits.find((k) => k.id === draft.kitId)!;
  const inventory: ItemInstance[] = [];
  for (const id of kit.items) {
    const existing = inventory.find((i) => i.catalogId === id);
    if (existing) existing.quantity++;
    else inventory.push(itemFromCatalog(id, 1, "Starting kit"));
  }
  const now = Date.now();
  const c: Character = {
    ...draft,
    id: newId("c_"),
    ownerId,
    level: 1,
    xp: 0,
    gold: kit.gold,
    hp: 1,
    tempHp: 0,
    focus: maxFocus(1),
    conditions: [],
    asi: [],
    inventory,
    pendingLevelUps: 0,
    createdAt: now,
    updatedAt: now,
  };
  autoEquip(c);
  const s = deriveStats(c);
  c.hp = s.maxHp;
  c.focus = s.maxFocus;
  return c;
}

/** Equip the best starting weapon, armor and shield the class can use. */
function autoEquip(c: Character) {
  const cls = CLASSES[c.classId];
  const armorRank = { none: 0, light: 1, medium: 2, heavy: 3 } as const;
  const armor = c.inventory.filter((i) => i.armor && armorRank[i.armor.category] <= armorRank[cls.armor]).sort((a, b) => (b.armor!.base - a.armor!.base))[0];
  if (armor) armor.equipped = true;
  const weapons = c.inventory.filter((i) => i.weapon);
  const shield = c.inventory.find((i) => i.kind === "shield");
  const main = weapons.find((w) => !w.weapon!.twoHanded) && shield && cls.shields ? weapons.find((w) => !w.weapon!.twoHanded) : weapons[0];
  if (main) main.equipped = true;
  // A second light weapon (e.g. a dagger) is also ready.
  for (const w of weapons) if (w !== main && !w.weapon!.twoHanded && !w.weapon!.ranged) w.equipped = true;
  // Ranged backup stays equipped too; two-handers exclude shields.
  for (const w of weapons) if (w !== main && w.weapon!.ranged && !main?.weapon?.twoHanded) w.equipped = true;
  if (shield && cls.shields && !c.inventory.some((i) => i.equipped && i.weapon?.twoHanded)) shield.equipped = true;
}

export function equipItem(c: Character, itemId: string, equipped: boolean): string {
  const item = c.inventory.find((i) => i.id === itemId);
  if (!item) throw badRequest("You don't have that item.");
  if (!equipped) {
    item.equipped = false;
    clampResources(c);
    return `${item.name} unequipped.`;
  }
  if (item.consumable) throw badRequest("Consumables are used, not equipped.");
  const cls = CLASSES[c.classId];
  const rank = { none: 0, light: 1, medium: 2, heavy: 3 } as const;
  if (item.armor) {
    if (rank[item.armor.category] > rank[cls.armor]) throw badRequest(`${cls.name}s aren't trained in ${item.armor.category} armor.`);
    for (const i of c.inventory) if (i.armor && i.equipped) i.equipped = false;
  }
  if (item.kind === "shield") {
    if (!cls.shields) throw badRequest(`${cls.name}s aren't trained with shields.`);
    if (c.inventory.some((i) => i.equipped && i.weapon?.twoHanded)) throw badRequest("You can't use a shield with a two-handed weapon equipped.");
    for (const i of c.inventory) if (i.kind === "shield" && i.equipped) i.equipped = false;
  }
  if (item.weapon?.twoHanded && !item.weapon.ranged) {
    for (const i of c.inventory) if (i.kind === "shield") i.equipped = false;
  }
  item.equipped = true;
  clampResources(c);
  return `${item.name} equipped.`;
}

/** Keep HP/Focus within new maximums after equipment or level changes. */
export function clampResources(c: Character) {
  const s = deriveStats(c);
  c.hp = Math.min(c.hp, s.maxHp);
  c.focus = Math.min(c.focus, s.maxFocus);
}

export interface XpResult {
  summary: string;
  leveledTo: number | null;
}

export function addXp(c: Character, amount: number): XpResult {
  const before = deriveStats(c).maxHp;
  const oldLevel = c.level;
  c.xp = Math.max(0, c.xp + amount);
  const newLevel = levelForXp(c.xp);
  if (newLevel > oldLevel) {
    c.level = newLevel;
    const after = deriveStats(c);
    c.hp += after.maxHp - before; // gain the new HP immediately
    c.focus = Math.min(after.maxFocus, c.focus + (maxFocus(newLevel) - maxFocus(oldLevel)));
    c.pendingLevelUps += newLevel - oldLevel;
    return { summary: `${c.name} gains ${amount} XP and reaches level ${newLevel}!`, leveledTo: newLevel };
  }
  return { summary: `${c.name} gains ${amount} XP.`, leveledTo: null };
}

/** Apply the player's level-up choices (ASI and/or new ability), validated against the caps. */
export function applyLevelUpChoice(c: Character, choice: LevelUpChoice): string {
  const pending = pendingChoices(c);
  const changes: string[] = [];
  const next: Character = structuredClone(c);
  if (choice.asi) {
    const level = pending.asiLevels[0];
    if (level === undefined) throw badRequest("You have no ability score increase to spend.");
    next.asi.push({ level, increases: choice.asi });
    changes.push("ability scores increased");
  }
  if (choice.newAbility) {
    if (pending.abilityPicks < 1) throw badRequest("You have no new ability to choose.");
    if (next.abilities.includes(choice.newAbility)) throw badRequest("You already have that ability.");
    next.abilities.push(choice.newAbility);
    const def = CLASSES[c.classId].abilities.find((a) => a.id === choice.newAbility);
    changes.push(`learned ${def?.name ?? choice.newAbility}`);
  }
  if (!changes.length) {
    // Levels with no choices (just more HP and Focus) only need acknowledging.
    if (pending.asiLevels.length === 0 && pending.abilityPicks === 0) {
      c.pendingLevelUps = 0;
      return `${c.name} is now level ${c.level}.`;
    }
    throw badRequest("Choose something to apply.");
  }
  const errors = validateBuild(next);
  if (errors.length) throw badRequest("That level-up choice isn't allowed.", errors);
  const before = deriveStats(c);
  Object.assign(c, next);
  const after = deriveStats(c);
  c.hp += Math.max(0, after.maxHp - before.maxHp);
  const stillPending = pendingChoices(c);
  if (stillPending.asiLevels.length === 0 && stillPending.abilityPicks === 0) c.pendingLevelUps = 0;
  return `${c.name} ${changes.join(" and ")}.`;
}
