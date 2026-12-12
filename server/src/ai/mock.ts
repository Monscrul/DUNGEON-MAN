import { AdventureBible, DirectorUpdate } from "@dm/shared";
import type { JsonRequest, LLMProvider, TurnRequest, TurnResult } from "./provider.js";

/**
 * A scripted step: either call tools, or finish with narration.
 * Tests push scripts onto MockProvider.queue; without a script the mock behaves as a
 * tiny offline demo GM so the app is usable with no AI configured.
 */
export type MockStep = { tools: { name: string; input: unknown }[] } | { narrate: string };
export type MockScript = MockStep[] | ((req: TurnRequest) => MockStep[]);

export class MockProvider implements LLMProvider {
  readonly kind = "mock" as const;
  static queue: MockScript[] = [];
  static jsonQueue: unknown[] = [];
  static lastRequest: TurnRequest | null = null;
  static toolLog: { name: string; input: unknown; result: string; isError: boolean }[] = [];

  constructor(readonly model = "offline-demo") {}

  async runTurn(req: TurnRequest): Promise<TurnResult> {
    MockProvider.lastRequest = req;
    const script = MockProvider.queue.shift() ?? demoScript;
    const steps = typeof script === "function" ? script(req) : script;
    let toolCalls = 0;
    for (const step of steps) {
      if ("narrate" in step) {
        for (const word of step.narrate.split(/(?<= )/)) req.onText?.(word);
        return { text: step.narrate, toolCalls, stopReason: "end_turn" };
      }
      for (const t of step.tools) {
        toolCalls++;
        const r = await req.executeTool(t.name, t.input);
        MockProvider.toolLog.push({ name: t.name, input: t.input, result: r.content, isError: r.isError });
      }
    }
    return { text: "", toolCalls, stopReason: "end_turn" };
  }

  async generateJson<T>(req: JsonRequest<T>): Promise<T> {
    const queued = MockProvider.jsonQueue.shift();
    if (queued !== undefined) return req.schema.parse(queued);
    if (req.name === "AdventureBible") return req.schema.parse(DEMO_BIBLE);
    if (req.name === "DirectorUpdate") return req.schema.parse(EMPTY_DIRECTOR);
    if (req.name === "VerifierReport") return req.schema.parse({ ok: true, issues: [] });
    return req.schema.parse({});
  }

  async complete(req: { system: string; prompt: string }): Promise<string> {
    if (/recap|previously/i.test(req.system + req.prompt)) return "Previously: the party gathered, made their choices, and the story moved on. (Offline demo GM: connect a real AI in Settings for full recaps.)";
    return "The story continues. (Offline demo GM summary.)";
  }
}

/** Offline demo: ask the first acting character for a check, then narrate. */
function demoScript(req: TurnRequest): MockStep[] {
  const m = /- (.+?) \(player .+?\) wants to: (.+)/.exec(req.user);
  if (!m) return [{ narrate: "The world waits for the party's next move. (Offline demo GM: add an AI provider in Settings to bring the story to life.)" }];
  const [, name, action] = m;
  return [
    { tools: [{ name: "request_roll", input: { character: name, kind: "check", ability: "wis", dc: 12, reason: `Attempting: ${action.slice(0, 120)}` } }] },
    { narrate: `${name} makes the attempt. The dice have spoken, and the moment passes. (This is the offline demo GM. It only knows a few tricks. Add an AI provider in Settings for real storytelling.)` },
  ];
}

export const DEMO_BIBLE: AdventureBible = {
  title: "The Lantern of Hollowmere",
  premise: "The village of Hollowmere relies on an enchanted lantern to keep the marsh-spirits at bay. It has been stolen.",
  hook: "The village elder begs passing adventurers to recover the lantern before the next new moon.",
  archetypes: ["Mystery", "Dungeon Delve"],
  twist: "The thief stole the lantern to stop the elder, who has been feeding villagers to the spirits.",
  openingScene: "Fog rolls over the reeds as the party reaches Hollowmere's gate. Every window is shuttered, and a single bell tolls.",
  acts: [
    { number: 1, title: "Fog over Hollowmere", goal: "Learn who stole the lantern.", summary: "The party questions villagers and finds tracks leading into the marsh.", locations: ["Hollowmere"], encounters: [{ name: "Frightened villagers", description: "Suspicious locals", difficulty: "social" }], clues: ["Muddy tracks lead to the old chapel.", "The elder's story keeps changing."], status: "active" },
    { number: 2, title: "The Drowned Chapel", goal: "Find the thief.", summary: "A ruined chapel in the marsh hides the thief and the lantern.", locations: ["The Drowned Chapel"], encounters: [{ name: "Marsh skeletons", description: "Guardians of the ruin", difficulty: "medium" }], clues: ["A diary reveals the elder's bargain."], status: "pending" },
  ],
  npcs: [
    { name: "Elder Maren", role: "Village elder", description: "A kindly-seeming old woman.", motive: "Keep her bargain with the spirits.", secret: "She sacrifices villagers to the spirits.", voice: "Soft, slow, calls everyone 'dearie'.", attitude: "friendly" },
    { name: "Tobin Reed", role: "The thief", description: "A nervous young fisherman.", motive: "Save his sister from being the next offering.", secret: "He knows the truth about Maren.", voice: "Stammers when scared, fierce when cornered.", attitude: "wary" },
  ],
  locations: [
    { name: "Hollowmere", description: "A fog-bound fishing village on stilts.", secrets: "A trapdoor under the elder's house leads to the marsh." },
    { name: "The Drowned Chapel", description: "A half-sunken chapel deep in the marsh.", secrets: "The lantern's true power can banish the spirits forever." },
  ],
  factions: [{ name: "The Marsh-Spirits", goal: "Claim the living.", attitude: "hostile" }],
  villain: { name: "Elder Maren", goal: "Keep her power and long life.", plan: "Recover the lantern and blame Tobin.", timeline: [{ step: "Maren sends thugs after Tobin.", happened: false }, { step: "Maren offers Tobin's sister to the spirits.", happened: false }] },
  endings: [{ name: "Truth revealed", condition: "The party exposes Maren.", description: "Hollowmere is freed." }, { name: "The lie holds", condition: "The party returns the lantern to Maren.", description: "The offerings continue." }],
  directorNotes: [],
};

const EMPTY_DIRECTOR: DirectorUpdate = { actStatus: [], villainStepsHappened: [], newHooks: [], newNotes: [], newNpcs: [] };
