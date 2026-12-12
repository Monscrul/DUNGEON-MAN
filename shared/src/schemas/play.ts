/**
 * Types shared between server and client for live play.
 */
import type { MonsterAttack } from "../rules/bestiary.js";
import type { AbilityScores } from "../rules/abilities.js";

export type LogKind =
  | "narration" // GM prose
  | "action" // a player's in-character action
  | "ooc" // out-of-character chat (never sent to GM)
  | "roll" // dice result
  | "system" // state changes, joins, etc.
  | "recap";

export interface LogEntry {
  id: string;
  sessionId: string;
  seq: number;
  kind: LogKind;
  authorId: string | null;
  authorName: string | null;
  characterId: string | null;
  text: string;
  data?: Record<string, unknown> | null;
  turn: number;
  createdAt: number;
}

export interface MonsterInstance {
  id: string;
  name: string;
  bestiaryId: string | null;
  cr: number;
  hp: number;
  maxHp: number;
  defense: number;
  scores: AbilityScores;
  attacks: MonsterAttack[];
  traits: string[];
  conditions: { name: string; note: string }[];
  defeated: boolean;
}

export interface Combatant {
  kind: "pc" | "monster";
  id: string;
  name: string;
  initiative: number;
}

export interface CombatState {
  active: boolean;
  round: number;
  turnIndex: number;
  order: Combatant[];
  monsters: MonsterInstance[];
}

export interface PendingRoll {
  id: string;
  characterId: string;
  characterName: string;
  userId: string;
  kind: "check" | "save" | "attack";
  label: string;
  dc: number | null;
  mode: "normal" | "advantage" | "disadvantage";
  expiresAt: number;
}

export interface SceneState {
  location: string;
  description: string;
  timeOfDay: string;
}

export interface ActionDraft {
  characterId: string;
  userId: string;
  text: string;
  ready: boolean;
}

export type GmStatus = "idle" | "thinking" | "waiting_roll" | "verifying" | "error";

/** The live, persisted session state (stored as JSON on the session row). */
export interface LiveState {
  scene: SceneState;
  combat: CombatState;
  drafts: Record<string, ActionDraft>; // by characterId
  pendingRoll: PendingRoll | null;
  turn: number;
  gmStatus: GmStatus;
  gmError: string | null;
  flaggedTurn: { turn: number; issues: string[] } | null;
  /** Rolling summary of the session so far (updated by the summarizer). */
  sceneSummary: string;
  /** Log seq up to which the campaign's "Story So Far" has been summarized. */
  summarizedThroughSeq: number;
  lastActivityAt: number;
}

export function emptyLiveState(): LiveState {
  return {
    scene: { location: "", description: "", timeOfDay: "" },
    combat: { active: false, round: 0, turnIndex: 0, order: [], monsters: [] },
    drafts: {},
    pendingRoll: null,
    turn: 0,
    gmStatus: "idle",
    gmError: null,
    flaggedTurn: null,
    sceneSummary: "",
    summarizedThroughSeq: 0,
    lastActivityAt: Date.now(),
  };
}

export interface QuestEntry {
  title: string;
  status: "active" | "completed" | "failed";
  description: string;
  objective: string;
}
