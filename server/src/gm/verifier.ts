/**
 * Checks a GM narration against the canon before it's finalized.
 *  - Deterministic checks always run (when the verifier isn't off).
 *  - An optional AI review ("full" mode) compares narration with STORY.md and state.
 */
import { z } from "zod";
import {
  ABILITY_NAMES,
  ANCESTRIES,
  BESTIARY,
  CLASSES,
  ITEM_CATALOG,
  SKILLS,
  type AdventureBible,
  type Character,
  type LiveState,
} from "@dm/shared";
import type { LLMProvider } from "../ai/provider.js";
import { byKind, norm, type LedgerEntry, type NpcData } from "./ledger.js";

export interface VerifyInput {
  narration: string;
  party: Character[];
  ledger: LedgerEntry[];
  bible: AdventureBible | null;
  live: LiveState;
  /** Rolls / resolved attacks this turn. */
  rolls: number;
  /** Names registered this turn. */
  registered: string[];
  /** Was a roll expected (players declared actions)? */
  actionTurn: boolean;
}

export interface VerifyResult {
  ok: boolean;
  issues: string[];
}

// Capitalized words that are fine without being registered.
const COMMON = new Set(
  `I A An The You Your Yours We Our They Them Their He She It His Her Its This That These Those There Here What Who Whom Whose Which When Where Why How
  If Then But And Or Nor So Yet For Not No Yes As At By In On Of To Up Down Out Off Over Under With Without Within Into Onto From Upon Each Every Some Any All Both
  One Two Three Four Five Six Seven Eight Nine Ten First Second Third Last Next Previously Meanwhile Suddenly Somewhere Perhaps Maybe Still Even Just Only Now Later
  Monday Tuesday Wednesday Thursday Friday Saturday Sunday Spring Summer Autumn Fall Winter Dawn Dusk Midnight Noon
  North South East West Northern Southern Eastern Western Sun Moon Stars God Gods Goddess Lord Lady Sir Dame King Queen Prince Princess Captain Elder Father Mother Brother Sister
  GM HP XP DC OK Ah Oh Hmm Well Alas Behold Welcome Roll Round Turn Act Chapter Session Recap Previously What Settings`.split(/\s+/),
);

function knownVocabulary(input: VerifyInput): Set<string> {
  const v = new Set<string>();
  const add = (s: string) => {
    for (const w of s.split(/[^A-Za-z'-]+/)) if (w) v.add(w.toLowerCase().replace(/'s$/, ""));
  };
  for (const c of input.party) {
    add(c.name);
    add(c.customAncestryName);
    for (const i of c.inventory) add(i.name);
  }
  for (const e of input.ledger) add(e.name);
  for (const r of input.registered) add(r);
  for (const m of input.live.combat.monsters) add(m.name);
  for (const m of Object.values(BESTIARY)) add(m.name);
  for (const i of Object.values(ITEM_CATALOG)) add(i.name);
  for (const c of Object.values(CLASSES)) {
    add(c.name);
    for (const a of c.abilities) add(a.name);
  }
  for (const a of Object.values(ANCESTRIES)) add(a.name);
  for (const s of Object.values(SKILLS)) add(s.name);
  for (const a of Object.values(ABILITY_NAMES)) add(a);
  if (input.bible) {
    add(input.bible.title);
    for (const n of input.bible.npcs) add(n.name);
    for (const l of input.bible.locations) add(l.name);
    for (const f of input.bible.factions) add(f.name);
    add(input.bible.villain.name);
    for (const a of input.bible.acts) for (const l of a.locations) add(l);
  }
  return v;
}

/** Proper-noun candidates: capitalized words not at the start of a sentence or quote. */
export function properNounCandidates(text: string): string[] {
  const out = new Set<string>();
  const re = /\b([A-Z][a-z'’]+(?:[ -](?:of|the|de|du|von|van)?\s?[A-Z][a-z'’]+)*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const before = text.slice(0, m.index).replace(/[\s*_(\[]+$/, "");
    const sentenceStart = before === "" || /[.!?:"“”—…\n]$/.test(before);
    const phrase = m[1].replace(/['’]s$/, "");
    const words = phrase.split(/[\s-]+/).filter((w) => !/^(of|the|de|du|von|van)$/.test(w));
    // At a sentence start, a single capitalized word is usually just the first word.
    if (sentenceStart && words.length < 2) continue;
    const candidate = sentenceStart ? words.slice(1).join(" ") || words.join(" ") : words.join(" ");
    if (candidate) out.add(candidate);
  }
  return [...out];
}

const SPEECH_VERBS = /\b(says|said|asks|asked|replies|replied|whispers|shouts|nods|smiles|laughs|grins|winks|walks|steps|arrives|attacks|draws|speaks)\b/i;
const OUTCOME_WORDS = /\b(you|they|he|she|it)\s+(succeed|succeeds|fail|fails|manage[sd]? to|miss(es)?|hit(s)?)\b/i;

export function deterministicChecks(input: VerifyInput): string[] {
  const issues: string[] = [];
  const text = input.narration;
  if (!text.trim()) return ["The narration was empty. Describe what happens."];

  // 1. Unregistered names
  const vocab = knownVocabulary(input);
  const unknown = properNounCandidates(text).filter((cand) => {
    const words = cand.split(/\s+/);
    return words.every((w) => !COMMON.has(w) && !vocab.has(w.toLowerCase().replace(/['’]s$/, "")));
  });
  if (unknown.length)
    issues.push(
      `These names aren't in the Canon Reference: ${unknown.slice(0, 8).join(", ")}. Register each new person with create_npc or place with create_location, or reword the narration without inventing names.`,
    );

  // 2. Dead NPCs acting
  for (const npc of byKind<NpcData>(input.ledger, "npc")) {
    if (npc.data.status !== "dead") continue;
    const sentences = text.split(/(?<=[.!?])\s+/);
    for (const s of sentences)
      if (s.toLowerCase().includes(norm(npc.name)) && SPEECH_VERBS.test(s) && !/\b(corpse|body|ghost|spirit|memory|remember|dead|grave|remains|undead)\b/i.test(s)) {
        issues.push(`${npc.name} is dead according to the canon, but the narration has them acting ("${s.slice(0, 120)}"). Fix this, or if they've truly returned, record it with update_npc first.`);
        break;
      }
  }

  // 3. Player agency: GM writing dialogue for player characters
  for (const c of input.party) {
    const first = c.name.split(" ")[0];
    const re = new RegExp(`\\b${escapeRe(first)}\\b[^.!?"“]{0,40}\\b(says|said|replies|shouts|whispers|exclaims|asks)\\b[^.!?]{0,10}["“]`, "i");
    if (re.test(text)) issues.push(`The narration puts words in ${c.name}'s mouth. Only their player decides what they say. Describe the world's reaction instead.`);
  }

  // 4. Outcomes narrated without a roll
  if (input.actionTurn && input.rolls === 0 && OUTCOME_WORDS.test(text))
    issues.push("The narration states a success, failure, hit or miss, but no roll was made this turn. Call request_roll for uncertain outcomes, or describe the attempt without deciding the result.");

  return issues;
}

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const VerifierReport = z.object({
  ok: z.boolean(),
  issues: z.array(z.string().max(400)).max(8),
});

/** Optional AI cross-check against the canon (mode "full"). */
export async function aiReview(provider: LLMProvider, narration: string, story: string, stateSummary: string): Promise<string[]> {
  try {
    const r = await provider.generateJson({
      name: "VerifierReport",
      schema: VerifierReport,
      system:
        "You are a strict continuity checker for a tabletop RPG. Compare the GM's new narration with the canon reference and the state. Report ONLY clear contradictions: a dead character acting, wrong names or places, items or abilities a character doesn't have, events that contradict the timeline, or results stated with no roll. Style, pacing and new flavor details are fine. If nothing contradicts the canon, return ok=true with no issues.",
      prompt: `# Canon Reference\n${story}\n\n# State\n${stateSummary}\n\n# New narration to check\n${narration}`,
      maxTokens: 4000,
    });
    return r.ok ? [] : r.issues;
  } catch {
    return []; // A failing reviewer must never block play.
  }
}
