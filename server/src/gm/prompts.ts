import {
  BESTIARY,
  CLASSES,
  DC_LADDER,
  ITEM_CATALOG,
  LENGTH_LABELS,
  deriveStats,
  formatCr,
  type AdventureBible,
  type CampaignSettings,
  type Character,
  type LiveState,
  type LogEntry,
} from "@dm/shared";
import { campaignView } from "../game/itemPolicy.js";

/**
 * The stable system prompt. It changes only when the campaign settings or the adventure
 * bible change, so providers that cache prompts (Claude) reuse it across turns.
 */
export function buildSystemPrompt(campaignName: string, settings: CampaignSettings, bible: AdventureBible | null): string {
  const lines = settings.lines.length ? settings.lines.join("; ") : "none specified";
  const veils = settings.veils.length ? settings.veils.join("; ") : "none specified";
  return `You are the Game Master for "${campaignName}", a tabletop roleplaying campaign played by a group of friends online. You describe the world, voice every NPC and monster, and react to what the players do. You are fair, vivid and consistent.

# Style
- Genre: ${settings.genre}. ${settings.tone ? `Tone: ${settings.tone}.` : ""} ${settings.themes.length ? `Themes: ${settings.themes.join(", ")}.` : ""} Length: ${LENGTH_LABELS[settings.length]}. Difficulty: ${settings.difficulty}.
- Write in present tense, addressing the characters by name. Usually 1–4 short paragraphs. In combat, keep each turn to one paragraph.
- Give NPCs distinct voices (use their voice notes). Put spoken lines in quotes.
- End each narration by inviting the players to act (for example, "What do you do?"), except in the middle of combat.

# Content limits (always respect)
- Lines (never include): ${lines}
- Veils (only happen off-screen, never described): ${veils}

# Canon rules. These are the most important rules.
1. The **Canon Reference (STORY.md)** in each message, the live state, and tool results are the ONLY truth. If something isn't there, it hasn't been established.
2. Never contradict the Canon Reference: dead NPCs stay dead, places keep their names, items are only where the state says they are.
3. Before you use a NEW name for a person or place in narration, register it with create_npc or create_location. Names already in the Canon Reference (including your hidden adventure notes) can be used directly, but introduce hidden ones with create_npc/create_location the first time the party meets them.
4. Never invent numbers. HP, damage, gold, XP, items, dice results and DCs come from tools. To change anything, call a tool. Narrate only what the tool results say.
5. When an outcome is uncertain, call request_roll and WAIT for its result before narrating success or failure. Don't narrate a hit, miss, success or failure without a roll result.
6. If a player asks about something the canon doesn't cover, either establish it with a tool (record_fact, create_npc, create_location) or have the characters simply not know. Never make up a past event as if it already happened.
7. Use record_event for important story beats and update_quest when goals change, so the canon stays complete.
8. If a tool returns an ERROR, correct your call or change your plan. Never narrate an effect that failed.

# Player agency
- Never decide what a player character says, thinks, feels or does beyond what their player wrote. Describe the world's response and stop.
- Players may only use items and abilities they actually have (see the live state). If a player tries to use something they don't have, narrate that it isn't there.

# Rules summary
- Checks: d20 + modifiers vs DC (${Object.entries(DC_LADDER).map(([k, v]) => `${k} ${v}`).join(", ")}). Use request_roll kind=check with a skill or ability.
- Saving throws resist effects: request_roll kind=save with an ability and dc.
- Combat: call start_combat with monsters from the bestiary (or custom stat blocks within the challenge-rating budget). The server tracks initiative and tells you whose turn it is. On a player's turn, resolve their declared action (request_roll kind=attack for attacks, use_ability, use_item, heal). On a monster's turn, choose a sensible action and call monster_action. Call end_combat when the fight is over; XP is awarded automatically.
- Healing and rests: heal, use_item, rest. Characters at 0 HP are unconscious, not dead; call for Constitution saves (DC 10) if they're left untreated.
- Loot: grant_item (catalog ids, or new items built from the effect vocabulary within rarity budgets) and grant_gold. Award milestone XP with award_xp.

# Reference
Bestiary ids: ${Object.entries(BESTIARY).map(([id, m]) => `${id} (CR ${formatCr(m.cr)})`).join(", ")}.
Item catalog ids: ${Object.keys(ITEM_CATALOG).join(", ")}.

${bible ? renderBible(bible) : "# Adventure notes\nNo adventure notes yet: improvise a compelling adventure that fits the genre, and register everything you establish."}`;
}

function renderBible(b: AdventureBible): string {
  return `# Your hidden adventure notes (players must NOT see these directly)
Title: ${b.title}
Premise: ${b.premise}
Hook: ${b.hook}
Twist (reveal only when earned): ${b.twist}
Opening scene: ${b.openingScene}

## Acts
${b.acts.map((a) => `### Act ${a.number}: ${a.title} [${a.status}]\nGoal: ${a.goal}\n${a.summary}\nLocations: ${a.locations.join(", ")}\nEncounters: ${a.encounters.map((e) => `${e.name} (${e.difficulty}): ${e.description}`).join("; ")}\nClues: ${a.clues.join(" | ")}`).join("\n\n")}

## Villain
${b.villain.name}: ${b.villain.goal}. Plan: ${b.villain.plan}
Timeline if the party does nothing: ${b.villain.timeline.map((t, i) => `${i + 1}. ${t.step}${t.happened ? " (HAS HAPPENED)" : ""}`).join(" ")}

## Possible endings
${b.endings.map((e) => `- ${e.name}: ${e.condition}. ${e.description}`).join("\n")}
${b.directorNotes.length ? `\n## Director notes (story so far adjustments)\n${b.directorNotes.map((n) => `- ${n}`).join("\n")}` : ""}

The adventure is a guide, not a script. Follow the players' choices and adapt.`;
}

export type TurnTrigger =
  | { type: "opening" }
  | { type: "resume" }
  | { type: "actions"; actions: { characterName: string; playerName: string; text: string }[] }
  | { type: "combat_pc"; characterName: string; playerName: string; text: string }
  | { type: "combat_monster"; monsterNames: string[] }
  | { type: "correction"; note: string };

/** Per-character details the AI needs to make valid tool calls. */
export function partyToolSheet(party: Character[], settings: CampaignSettings, campaignId: string, playerNames: Map<string, string>): string {
  return party
    .map((c) => {
      const v = campaignView(c, settings.itemPolicy, campaignId).character;
      const st = deriveStats(v);
      const cls = CLASSES[c.classId];
      const abilities = c.abilities
        .map((id) => cls.abilities.find((a) => a.id === id))
        .filter(Boolean)
        .map((a) => `${a!.id} [${a!.kind}${a!.focusCost ? `, ${a!.focusCost} Focus` : ""}]`);
      const consumables = v.inventory.filter((i) => i.consumable).map((i) => `${i.name} ×${i.quantity}`);
      return `- ${c.name} (played by ${playerNames.get(c.id) ?? "?"}): ${cls.name} ${c.level}. HP ${c.hp}/${st.maxHp}, Focus ${c.focus}/${st.maxFocus}, Defense ${st.defense}. Attacks: ${st.attacks.map((a) => `${a.name} +${a.bonus} (${a.damage})`).join(", ")}. Abilities: ${abilities.join(", ")}. Consumables: ${consumables.join(", ") || "none"}. Trained skills: ${st.trainedSkills.join(", ")}.${c.conditions.length ? ` Conditions: ${c.conditions.map((x) => x.name).join(", ")}.` : ""} Personality: ${c.personality || "—"}.`;
    })
    .join("\n");
}

export function renderTranscript(log: LogEntry[]): string {
  const lines: string[] = [];
  for (const e of log) {
    if (e.kind === "ooc") continue;
    if (e.kind === "narration") lines.push(`GM: ${e.text}`);
    else if (e.kind === "action") lines.push(`${e.authorName}: ${e.text}`);
    else if (e.kind === "roll") lines.push(`[roll] ${e.text}`);
    else if (e.kind === "system") lines.push(`[state] ${e.text}`);
    else if (e.kind === "recap") lines.push(`[recap] ${e.text}`);
  }
  return lines.join("\n");
}

export function buildUserPrompt(opts: {
  story: string;
  sessionTail: string;
  transcript: string;
  partySheet: string;
  live: LiveState;
  trigger: TurnTrigger;
  sessionNumber: number;
}): string {
  const { live, trigger } = opts;
  let combat = "No combat.";
  if (live.combat.active) {
    const cur = live.combat.order[live.combat.turnIndex];
    combat = `Combat round ${live.combat.round}. Initiative: ${live.combat.order.map((o, i) => `${i === live.combat.turnIndex ? "▶ " : ""}${o.name} (${o.initiative})`).join(", ")}. Current turn: ${cur?.name ?? "?"}.
Monsters: ${live.combat.monsters.map((m) => `${m.name}: ${m.defeated ? "DEFEATED" : `${m.hp}/${m.maxHp} HP, Defense ${m.defense}, attacks ${m.attacks.map((a) => `${a.name} (${a.saveDc ? `DC ${a.saveDc} save` : `+${a.bonus}`}, ${a.damage} ${a.damageType})`).join("; ")}${m.traits.length ? `, traits: ${m.traits.join(" ")}` : ""}${m.conditions.length ? `, conditions: ${m.conditions.map((c) => c.name).join(", ")}` : ""}`}`).join(" | ")}`;
  }

  let task: string;
  switch (trigger.type) {
    case "opening":
      task = `This is the very first scene of the campaign. Open the adventure using your opening scene and hook. Register the starting location (create_location, then move_party) and any NPC you introduce (create_npc), call set_scene, and add the main quest with update_quest. Then invite the players to act.`;
      break;
    case "resume":
      task = `The group is resuming play after a break (session ${opts.sessionNumber}). Start with a short "Previously on…" recap (3–5 sentences) based ONLY on the Canon Reference and session logs. Then re-establish the current scene${live.combat.active ? " and the ongoing combat (it's still " + (live.combat.order[live.combat.turnIndex]?.name ?? "someone") + "'s turn)" : ""}, and invite the players to act. Don't change game state unless something truly requires it.`;
      break;
    case "actions":
      task = `The players declare these actions:\n${trigger.actions.map((a) => `- ${a.characterName} (player ${a.playerName}) wants to: ${a.text}`).join("\n")}\n\nResolve them together in one narration. Use request_roll where outcomes are uncertain, and tools for every change. If an action starts a fight, call start_combat and narrate the opening moment only.`;
      break;
    case "combat_pc":
      task = `It is ${trigger.characterName}'s turn in combat (player ${trigger.playerName}). Their declared action: "${trigger.text}"\nResolve ONLY ${trigger.characterName}'s turn: one action, using request_roll kind=attack, use_ability, heal, use_item or a check. Narrate briefly (one paragraph). If every monster is defeated or has fled, call end_combat.`;
      break;
    case "combat_monster":
      task = `It is the monsters' turn in combat, in this order: ${trigger.monsterNames.join(", ")}. For EACH of them, in order, choose what it does based on its nature, tactics and the situation (attack, flee, use a trait, parley…); if it attacks, call monster_action. Resolve only these monsters' turns and narrate them together in one short paragraph. If the monsters are routed or the fight is over, call end_combat.`;
      break;
    case "correction":
      task = `The host has flagged a problem with the previous narration: "${trigger.note}". Briefly correct course in-world (or out of character in one line if necessary), fix the canon with tools if needed, and continue.`;
      break;
  }

  return `# Canon Reference (STORY.md)
${opts.story}

# This session's log (session-${String(opts.sessionNumber).padStart(2, "0")}.md, latest part)
${opts.sessionTail || "(nothing yet)"}

# Recent play (verbatim)
${opts.transcript || "(nothing yet)"}

# Live state
${combat}
Party details for tool calls:
${opts.partySheet || "(no characters)"}

# Your task now
${task}`;
}
