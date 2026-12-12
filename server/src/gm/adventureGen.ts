import { eq } from "drizzle-orm";
import {
  AdventureBible,
  CLASSES,
  LENGTH_LABELS,
  STORY_ARCHETYPES,
  STORY_TWISTS,
  ancestryDisplayName,
  type CampaignSettings,
  type Character,
} from "@dm/shared";
import { providerForCampaign } from "../ai/registry.js";
import { getDb, schema } from "../db/client.js";
import { getCampaign, partyCharacters } from "../game/repo.js";
import { cryptoRandomInt } from "../lib/util.js";
import { seedLedgerFromBible } from "./ledger.js";
import { refreshStoryFiles } from "./storyFile.js";

function pick<T>(arr: readonly T[]): T {
  return arr[cryptoRandomInt(arr.length)];
}

/** Randomly mix 1–2 story archetypes and a twist so every campaign feels different. */
export function chooseIngredients() {
  const first = pick(STORY_ARCHETYPES);
  let second = pick(STORY_ARCHETYPES);
  const useTwo = cryptoRandomInt(3) > 0; // two archetypes two-thirds of the time
  while (useTwo && second.id === first.id) second = pick(STORY_ARCHETYPES);
  return { archetypes: useTwo ? [first, second] : [first], twist: pick(STORY_TWISTS) };
}

function actsFor(length: CampaignSettings["length"]): string {
  return length === "one_shot" ? "2 or 3 acts that can all be played in one 3–4 hour session" : length === "short" ? "3 or 4 acts spanning 3–5 sessions" : "4 or 5 acts with room to grow over many sessions";
}

export function adventurePrompt(name: string, settings: CampaignSettings, party: Character[], ingredients: ReturnType<typeof chooseIngredients>): string {
  return `Design a new tabletop RPG adventure called "${name}" for a group of friends.

Genre: ${settings.genre}
Tone: ${settings.tone || "the genre's natural tone"}
Themes: ${settings.themes.join(", ") || "your choice"}
Length: ${LENGTH_LABELS[settings.length]} (${actsFor(settings.length)})
Starting level: ${settings.minLevel}
Difficulty: ${settings.difficulty}
Players' idea for the campaign: ${settings.seedIdea || "(none: surprise them)"}

Story ingredients to combine (rolled at random): ${ingredients.archetypes.map((a) => `${a.name} (${a.pitch})`).join(" + ")}
Twist to build in: ${ingredients.twist}

Content limits. Lines (never include): ${settings.lines.join("; ") || "none"}. Veils (off-screen only): ${settings.veils.join("; ") || "none"}.

${party.length ? `The party (weave their backstories in where it fits):\n${party.map((c) => `- ${c.name}: ${ancestryDisplayName(c)} ${CLASSES[c.classId].name}. ${c.backstory.slice(0, 600)}`).join("\n")}` : "The party isn't known yet; keep hooks open to any adventurers."}

Requirements:
- Original names, places and characters (not from any existing published setting).
- Every act has clear goals, locations, 1–4 encounters (mix combat, social and puzzle) and clues.
- 3–8 memorable NPCs with motives, secrets and distinct voices; 2–6 locations; 1–3 factions.
- A villain with a plan and a timeline of what happens if the party does nothing.
- 2–4 possible endings that depend on the players' choices.
- Act 1 status "active", the rest "pending". directorNotes: empty list.
- "archetypes" lists the ingredient names used.`;
}

/** Generate (or regenerate) the adventure bible. Runs in the background after campaign creation. */
export async function generateAdventure(campaignId: string): Promise<void> {
  const db = getDb();
  const campaign = await getCampaign(campaignId);
  if (!campaign) return;
  await db.update(schema.campaigns).set({ bibleStatus: "generating", bibleError: null }).where(eq(schema.campaigns.id, campaignId));
  try {
    const settings = campaign.settings as CampaignSettings;
    const provider = await providerForCampaign(settings, campaign.hostId);
    const party = await partyCharacters(campaignId);
    const ingredients = chooseIngredients();
    const bible = await provider.generateJson({
      name: "AdventureBible",
      schema: AdventureBible,
      system: "You are an award-winning adventure designer for tabletop roleplaying games. You write tight, playable, surprising adventures with memorable characters.",
      prompt: adventurePrompt(campaign.name, settings, party, ingredients),
      maxTokens: 32000,
    });
    await db.update(schema.campaigns).set({ bible, bibleStatus: "ready", updatedAt: Date.now() }).where(eq(schema.campaigns.id, campaignId));
    await seedLedgerFromBible(campaignId, bible);
    const fresh = await getCampaign(campaignId);
    if (fresh) await refreshStoryFiles(fresh, null);
  } catch (e) {
    await db
      .update(schema.campaigns)
      .set({ bibleStatus: "error", bibleError: (e as Error).message.slice(0, 500) })
      .where(eq(schema.campaigns.id, campaignId));
  }
}
