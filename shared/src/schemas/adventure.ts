import { z } from "zod";

const s = (max: number) => z.string().max(max);

/**
 * The hidden Adventure Bible. Generated once by the AI (structured output, validated),
 * revised by the director pass after each session. Players never see it.
 */
export const AdventureBible = z.object({
  title: s(120),
  premise: s(1500),
  hook: s(1000),
  archetypes: z.array(s(60)).max(3),
  twist: s(800),
  openingScene: s(1500),
  acts: z
    .array(
      z.object({
        number: z.number().int().min(1).max(8),
        title: s(120),
        goal: s(500),
        summary: s(1200),
        locations: z.array(s(80)).max(8),
        encounters: z
          .array(z.object({ name: s(100), description: s(500), difficulty: z.enum(["easy", "medium", "hard", "deadly", "social", "puzzle"]) }))
          .max(8),
        clues: z.array(s(300)).max(10),
        status: z.enum(["pending", "active", "complete"]),
      }),
    )
    .min(1)
    .max(8),
  npcs: z
    .array(
      z.object({
        name: s(80),
        role: s(120),
        description: s(500),
        motive: s(400),
        secret: s(400),
        voice: s(300),
        attitude: z.enum(["friendly", "neutral", "wary", "hostile"]),
      }),
    )
    .max(20),
  locations: z.array(z.object({ name: s(80), description: s(600), secrets: s(400) })).max(20),
  factions: z.array(z.object({ name: s(80), goal: s(400), attitude: s(120) })).max(8),
  villain: z.object({
    name: s(80),
    goal: s(500),
    plan: s(1000),
    timeline: z.array(z.object({ step: s(300), happened: z.boolean() })).max(10),
  }),
  endings: z.array(z.object({ name: s(80), condition: s(400), description: s(600) })).min(1).max(5),
  directorNotes: z.array(s(500)).max(30),
});
export type AdventureBible = z.infer<typeof AdventureBible>;

/** Updates proposed by the director pass after a session (merged into the bible server-side). */
export const DirectorUpdate = z.object({
  actStatus: z.array(z.object({ number: z.number().int(), status: z.enum(["pending", "active", "complete"]) })).max(8),
  villainStepsHappened: z.array(z.number().int().min(0)).max(10),
  newHooks: z.array(s(400)).max(5),
  newNotes: z.array(s(500)).max(5),
  newNpcs: z
    .array(
      z.object({
        name: s(80), role: s(120), description: s(500), motive: s(400), secret: s(400), voice: s(300),
        attitude: z.enum(["friendly", "neutral", "wary", "hostile"]),
      }),
    )
    .max(4),
});
export type DirectorUpdate = z.infer<typeof DirectorUpdate>;

export const STORY_ARCHETYPES = [
  { id: "heist", name: "Heist", pitch: "The party must steal something heavily guarded." },
  { id: "mystery", name: "Mystery", pitch: "A crime or disappearance must be solved through clues and suspects." },
  { id: "rescue", name: "Rescue", pitch: "Someone has been taken, and time is running out." },
  { id: "dungeon_delve", name: "Dungeon Delve", pitch: "An ancient, dangerous place holds treasure and a secret." },
  { id: "escort", name: "Escort", pitch: "Protect someone or something on a perilous journey." },
  { id: "siege", name: "Siege", pitch: "A settlement must be defended against an overwhelming force." },
  { id: "intrigue", name: "Political Intrigue", pitch: "Factions scheme for power; alliances shift." },
  { id: "cursed_artifact", name: "Cursed Artifact", pitch: "A powerful object brings ruin to whoever holds it." },
  { id: "monster_hunt", name: "Monster Hunt", pitch: "A beast terrorizes the land and must be tracked down." },
  { id: "lost_city", name: "Lost City", pitch: "A legendary place has been found, and others race to claim it." },
  { id: "tournament", name: "Tournament", pitch: "A contest of champions hides darker stakes." },
  { id: "betrayal", name: "Betrayal", pitch: "A trusted ally is not who they seem." },
  { id: "prophecy", name: "Prophecy", pitch: "An old prophecy is coming true, and the party is tangled in it." },
  { id: "planar_rift", name: "Planar Rift", pitch: "A tear between worlds lets strange things through." },
  { id: "survival", name: "Survival", pitch: "Stranded in a hostile place, the party must endure and escape." },
] as const;

export const STORY_TWISTS = [
  "The quest-giver is secretly the villain's pawn.",
  "The monster is protecting something innocent.",
  "The villain is trying to prevent a greater evil.",
  "A party member's backstory connects directly to the villain.",
  "The treasure is a living being.",
  "Two factions are being manipulated by the same hidden hand.",
  "The 'dead' NPC faked their death.",
  "The map leads somewhere other than promised.",
  "Time is looping, and someone else remembers.",
  "The rival party has the same goal for a different reason.",
];
