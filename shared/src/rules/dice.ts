/**
 * Dice notation: "NdS", "NdS+M", "NdS-M", or a flat integer "M".
 * Rolling itself takes an injectable RNG so the server can use crypto randomness
 * and tests can be deterministic.
 */
export interface DiceSpec {
  count: number;
  sides: number;
  modifier: number;
}

const DICE_RE = /^\s*(?:(\d{1,2})\s*d\s*(\d{1,3}))?\s*(?:([+-])\s*(\d{1,3}))?\s*$/i;
const ALLOWED_SIDES = new Set([2, 3, 4, 6, 8, 10, 12, 20, 100]);

export function parseDice(notation: string): DiceSpec | null {
  const trimmed = notation.trim();
  if (/^-?\d{1,3}$/.test(trimmed)) return { count: 0, sides: 0, modifier: Number(trimmed) };
  const m = DICE_RE.exec(trimmed);
  if (!m || !m[1]) return null;
  const count = Number(m[1]);
  const sides = Number(m[2]);
  if (count < 1 || count > 20 || !ALLOWED_SIDES.has(sides)) return null;
  const modifier = m[3] ? (m[3] === "-" ? -1 : 1) * Number(m[4]) : 0;
  return { count, sides, modifier };
}

export function isValidDice(notation: string): boolean {
  return parseDice(notation) !== null;
}

export function diceMax(spec: DiceSpec): number {
  return spec.count * spec.sides + spec.modifier;
}
export function diceMin(spec: DiceSpec): number {
  return spec.count + spec.modifier;
}
export function diceAvg(spec: DiceSpec): number {
  return (spec.count * (spec.sides + 1)) / 2 + spec.modifier;
}

export function formatDice(spec: DiceSpec): string {
  if (spec.count === 0) return String(spec.modifier);
  const mod = spec.modifier === 0 ? "" : spec.modifier > 0 ? `+${spec.modifier}` : `${spec.modifier}`;
  return `${spec.count}d${spec.sides}${mod}`;
}

/** Returns an integer in [1, sides]. */
export type DieRoller = (sides: number) => number;

export interface DiceRollResult {
  notation: string;
  rolls: number[];
  modifier: number;
  total: number;
}

export function rollDice(spec: DiceSpec, roll: DieRoller): DiceRollResult {
  const rolls: number[] = [];
  for (let i = 0; i < spec.count; i++) rolls.push(roll(spec.sides));
  const total = rolls.reduce((s, r) => s + r, 0) + spec.modifier;
  return { notation: formatDice(spec), rolls, modifier: spec.modifier, total };
}

/** Double the dice (not the modifier) on a critical hit. */
export function critSpec(spec: DiceSpec): DiceSpec {
  return { ...spec, count: spec.count * 2 };
}

export type RollMode = "normal" | "advantage" | "disadvantage";

export interface D20Result {
  rolls: number[];
  kept: number;
  mode: RollMode;
}

export function rollD20(mode: RollMode, roll: DieRoller): D20Result {
  if (mode === "normal") {
    const r = roll(20);
    return { rolls: [r], kept: r, mode };
  }
  const a = roll(20);
  const b = roll(20);
  return { rolls: [a, b], kept: mode === "advantage" ? Math.max(a, b) : Math.min(a, b), mode };
}
