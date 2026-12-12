import { z } from "zod";
import { Rarity } from "./item.js";

export const GENRES = [
  "High Fantasy", "Dark Fantasy", "Horror", "Swashbuckling Pirates", "Mystery & Intrigue",
  "Wilderness Survival", "Comedic Romp", "Mythic Epic", "Urban Fantasy City", "Desert & Ruins",
] as const;

export const LENGTHS = ["one_shot", "short", "long"] as const;
export const LENGTH_LABELS: Record<(typeof LENGTHS)[number], string> = {
  one_shot: "One-shot (1 session)",
  short: "Short (3–5 sessions)",
  long: "Long (ongoing)",
};

export const ProviderChoice = z.object({
  configId: z.string().nullable().default(null),
  model: z.string().max(200).default(""),
  effort: z.enum(["low", "medium", "high", "xhigh", "max"]).default("medium"),
});
export type ProviderChoice = z.infer<typeof ProviderChoice>;

export const CampaignSettings = z.object({
  genre: z.string().max(60).default("High Fantasy"),
  tone: z.string().max(200).default(""),
  length: z.enum(LENGTHS).default("short"),
  themes: z.array(z.string().max(60)).max(8).default([]),
  seedIdea: z.string().max(2000).default(""),
  /** Lines: content that never appears. Veils: content that happens off-screen only. */
  lines: z.array(z.string().max(100)).max(20).default([]),
  veils: z.array(z.string().max(100)).max(20).default([]),
  difficulty: z.enum(["story", "normal", "hard"]).default("normal"),
  itemPolicy: z
    .object({ mode: z.enum(["all", "max_rarity", "none"]), maxRarity: Rarity.default("uncommon") })
    .default({ mode: "all", maxRarity: "uncommon" }),
  minLevel: z.number().int().min(1).max(10).default(1),
  maxLevel: z.number().int().min(1).max(10).default(10),
  joinApproval: z.boolean().default(false),
  membersCanResume: z.boolean().default(true),
  verifier: z.enum(["off", "rules", "full"]).default("rules"),
  maxPlayers: z.number().int().min(1).max(8).default(6),
  provider: ProviderChoice.default({ configId: null, model: "", effort: "medium" }),
});
export type CampaignSettings = z.infer<typeof CampaignSettings>;

export const NewCampaignInput = z.object({
  name: z.string().trim().min(1).max(80),
  settings: CampaignSettings,
  /** Generate the adventure bible with the AI right away. */
  generate: z.boolean().default(true),
});
export type NewCampaignInput = z.infer<typeof NewCampaignInput>;

export type SessionStatus = "lobby" | "live" | "paused" | "ended";
export type CampaignRole = "host" | "player";
