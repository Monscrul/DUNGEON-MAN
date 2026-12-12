import { describe, expect, it } from "vitest";
import {
  BESTIARY,
  CLASSES,
  CLASS_IDS,
  GM_TOOL_NAMES,
  ITEM_CATALOG,
  JOIN_CODE_ALPHABET,
  abilityMod,
  diceMax,
  generateJoinCode,
  isWellFormedJoinCode,
  levelForXp,
  parseDice,
  pointBuyTotal,
  rollD20,
  rollDice,
  toolJsonSchema,
  validateBuild,
  validateDraft,
  validateItemBudget,
  validateMonsterBudget,
  validatePointBuy,
  deriveStats,
  type Character,
  type CharacterDraft,
  ItemDef,
  ItemInstance,
} from "../src/index.js";

const baseDraft = (over: Partial<CharacterDraft> = {}): CharacterDraft => ({
  name: "Aria",
  pronouns: "she/her",
  portraitUrl: "",
  appearance: "",
  personality: "",
  ideals: "",
  flaws: "",
  backstory: "",
  ancestry: "elf",
  customAncestryName: "",
  classId: "rogue",
  // 15,14,13,12,10,8 => 9+7+5+4+2+0 = 27
  baseScores: { str: 8, dex: 15, con: 14, int: 12, wis: 13, cha: 10 },
  skills: ["stealth", "acrobatics", "perception", "deception"],
  abilities: ["sneak_attack", "cunning_action"],
  kitId: "burglar",
  ...over,
});

describe("ability modifiers", () => {
  it("computes floor((score-10)/2)", () => {
    expect(abilityMod(8)).toBe(-1);
    expect(abilityMod(9)).toBe(-1);
    expect(abilityMod(10)).toBe(0);
    expect(abilityMod(15)).toBe(2);
    expect(abilityMod(17)).toBe(3);
    expect(abilityMod(20)).toBe(5);
  });
});

describe("point buy", () => {
  it("accepts the standard 27-point spread", () => {
    expect(pointBuyTotal(baseDraft().baseScores)).toBe(27);
    expect(validatePointBuy(baseDraft().baseScores)).toEqual([]);
  });
  it("rejects scores above 15 before ancestry", () => {
    const errs = validatePointBuy({ str: 16, dex: 8, con: 8, int: 8, wis: 8, cha: 8 });
    expect(errs.join()).toMatch(/between 8 and 15/);
  });
  it("rejects scores below 8", () => {
    expect(validatePointBuy({ str: 7, dex: 15, con: 15, int: 8, wis: 8, cha: 8 }).length).toBeGreaterThan(0);
  });
  it("rejects over-budget builds", () => {
    const errs = validatePointBuy({ str: 15, dex: 15, con: 15, int: 8, wis: 8, cha: 8 }); // 27, ok
    expect(errs).toEqual([]);
    const over = validatePointBuy({ str: 15, dex: 15, con: 15, int: 9, wis: 8, cha: 8 }); // 28
    expect(over.join()).toMatch(/over budget/);
  });
});

describe("character draft validation", () => {
  it("accepts a valid elf rogue", () => {
    expect(validateDraft(baseDraft())).toEqual([]);
  });
  it("caps at 17 after ancestry (15 + 2 = 17 ok)", () => {
    expect(validateDraft(baseDraft())).toEqual([]); // dex 15 + 2 = 17
  });
  it("requires human bonuses on different abilities", () => {
    const d = baseDraft({ ancestry: "human", ancestryBonuses: { plus2: "dex", plus1: "dex" }, skills: ["stealth", "acrobatics", "perception", "deception", "lore"] });
    expect(validateDraft(d).join()).toMatch(/different abilities/);
  });
  it("gives humans one extra skill that may be off-list", () => {
    const d = baseDraft({ ancestry: "human", ancestryBonuses: { plus2: "dex", plus1: "con" }, skills: ["stealth", "acrobatics", "perception", "deception", "lore"] });
    expect(validateDraft(d)).toEqual([]);
  });
  it("rejects wrong skill count and off-list skills", () => {
    expect(validateDraft(baseDraft({ skills: ["stealth"] })).join()).toMatch(/exactly 4/);
    expect(validateDraft(baseDraft({ skills: ["stealth", "acrobatics", "perception", "arcana"] })).join()).toMatch(/can only train/);
  });
  it("rejects higher-level abilities at level 1", () => {
    expect(validateDraft(baseDraft({ abilities: ["sneak_attack", "evasion"] })).join()).toMatch(/requires level 5/);
  });
  it("custom ancestry needs a name and perk", () => {
    const d = baseDraft({ ancestry: "custom", ancestryBonuses: { plus2: "dex", plus1: "wis" } });
    const errs = validateDraft(d).join();
    expect(errs).toMatch(/perk/);
    expect(errs).toMatch(/name/);
  });
});

function makeCharacter(over: Partial<Character> = {}): Character {
  const d = baseDraft();
  return {
    ...d,
    id: "c1",
    ownerId: "u1",
    level: 1,
    xp: 0,
    gold: 0,
    hp: 9,
    tempHp: 0,
    focus: 2,
    conditions: [],
    asi: [],
    inventory: [],
    pendingLevelUps: 0,
    createdAt: 0,
    updatedAt: 0,
    ...over,
  };
}

describe("build validation at higher levels", () => {
  it("allows an ASI at level 4 up to 19", () => {
    const c = makeCharacter({ level: 4, asi: [{ level: 4, increases: { dex: 2 } }] });
    expect(validateBuild(c)).toEqual([]);
  });
  it("rejects an ASI before level 4", () => {
    const c = makeCharacter({ level: 3, asi: [{ level: 4, increases: { dex: 2 } }] });
    expect(validateBuild(c).join()).toMatch(/No ability score increase/);
  });
  it("never exceeds 20", () => {
    const c = makeCharacter({ level: 8, asi: [{ level: 4, increases: { dex: 2 } }, { level: 8, increases: { dex: 2 } }] });
    // 17 + 4 = 21 > 20
    expect(validateBuild(c).join()).toMatch(/exceeds/);
  });
});

describe("derived stats", () => {
  it("computes HP, defense and attacks", () => {
    const leather = ItemInstance.parse({ ...ITEM_CATALOG.leather_armor, id: "i1", equipped: true });
    const sword = ItemInstance.parse({ ...ITEM_CATALOG.shortsword, id: "i2", equipped: true });
    const c = makeCharacter({ inventory: [leather, sword] });
    const s = deriveStats(c);
    // rogue base 8 + con mod (14 -> +2) = 10
    expect(s.maxHp).toBe(10);
    // 10 + 1 leather + dex 17 (+3) = 14
    expect(s.defense).toBe(14);
    expect(s.attacks[0].bonus).toBe(3 + 2);
    expect(s.skills.stealth).toBe(3 + 2);
    expect(s.saves.dex).toBe(5);
  });
});

describe("dice", () => {
  it("parses notation", () => {
    expect(parseDice("2d6+3")).toEqual({ count: 2, sides: 6, modifier: 3 });
    expect(parseDice("1d20")).toEqual({ count: 1, sides: 20, modifier: 0 });
    expect(parseDice("4")).toEqual({ count: 0, sides: 0, modifier: 4 });
    expect(parseDice("1d7")).toBeNull();
    expect(parseDice("99d6")).toBeNull();
    expect(parseDice("hello")).toBeNull();
  });
  it("rolls within range", () => {
    const spec = parseDice("3d6+2")!;
    for (let i = 0; i < 500; i++) {
      const r = rollDice(spec, (s) => 1 + Math.floor(Math.random() * s));
      expect(r.total).toBeGreaterThanOrEqual(5);
      expect(r.total).toBeLessThanOrEqual(20);
    }
    expect(diceMax(spec)).toBe(20);
  });
  it("advantage keeps the higher", () => {
    const seq = [4, 17];
    const r = rollD20("advantage", () => seq.shift()!);
    expect(r.kept).toBe(17);
  });
});

describe("progression", () => {
  it("maps XP to level", () => {
    expect(levelForXp(0)).toBe(1);
    expect(levelForXp(299)).toBe(1);
    expect(levelForXp(300)).toBe(2);
    expect(levelForXp(30000)).toBe(10);
    expect(levelForXp(999999)).toBe(10);
  });
});

describe("content data integrity", () => {
  it("every class has valid starting kits and enough starting abilities", () => {
    for (const id of CLASS_IDS) {
      const c = CLASSES[id];
      expect(c.abilities.filter((a) => a.minLevel === 1).length).toBeGreaterThanOrEqual(2);
      for (const kit of c.startingKits) for (const item of kit.items) expect(ITEM_CATALOG[item], `${id} kit item ${item}`).toBeDefined();
    }
  });
  it("every catalog item fits its rarity budget", () => {
    for (const [id, item] of Object.entries(ITEM_CATALOG)) expect(validateItemBudget(ItemDef.parse(item)), id).toEqual([]);
  });
  it("every bestiary monster fits its CR budget", () => {
    for (const [id, mon] of Object.entries(BESTIARY)) expect(validateMonsterBudget(mon), id).toEqual([]);
  });
  it("every GM tool has a JSON schema", () => {
    for (const name of GM_TOOL_NAMES) {
      const s = toolJsonSchema(name);
      expect(s.type).toBe("object");
    }
  });
});

describe("item budget", () => {
  it("rejects an over-powered uncommon item", () => {
    const item = ItemDef.parse({ name: "Sword of Doom", kind: "weapon", rarity: "uncommon", weapon: { damage: "1d8", damageType: "slashing", ability: "str" }, effects: [{ type: "attack_bonus", amount: 3 }] });
    expect(validateItemBudget(item).join()).toMatch(/power 3/);
  });
  it("accepts a +1 uncommon weapon", () => {
    const item = ItemDef.parse({ name: "Fine Blade", kind: "weapon", rarity: "uncommon", weapon: { damage: "1d8", damageType: "slashing", ability: "str" }, effects: [{ type: "attack_bonus", amount: 1 }] });
    expect(validateItemBudget(item)).toEqual([]);
  });
  it("rejects absurd base weapon dice", () => {
    const item = ItemDef.parse({ name: "Big", kind: "weapon", rarity: "common", weapon: { damage: "4d12", damageType: "slashing", ability: "str" } });
    expect(validateItemBudget(item).length).toBeGreaterThan(0);
  });
});

describe("join codes", () => {
  it("uses only unambiguous characters", () => {
    for (let i = 0; i < 200; i++) {
      const code = generateJoinCode((n) => Math.floor(Math.random() * n));
      expect(isWellFormedJoinCode(code)).toBe(true);
      expect(code).not.toMatch(/[0O1IL5S2Z8B]/);
    }
    expect(JOIN_CODE_ALPHABET).not.toMatch(/[0O1IL]/);
  });
});
