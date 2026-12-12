import { z } from "zod";

/**
 * Provider-neutral interface. Each adapter owns its own tool loop so provider-specific
 * message shapes (Claude thinking blocks, Gemini thought signatures) never leak out.
 */

export interface ToolSpec {
  name: string;
  description: string;
  schema: Record<string, unknown>;
}

export interface ToolOutcome {
  content: string;
  isError: boolean;
}

export interface TurnRequest {
  /** Stable instructions (rules, persona, adventure bible). Cached where supported. */
  system: string;
  /** Per-turn content: canon reference, state snapshot, recent transcript, the task. */
  user: string;
  tools: ToolSpec[];
  /** Max model calls in the tool loop. */
  maxSteps?: number;
  executeTool: (name: string, input: unknown) => Promise<ToolOutcome>;
  onText?: (delta: string) => void;
  signal?: AbortSignal;
}

export interface TurnResult {
  /** The final narration text (text from the last model call). */
  text: string;
  toolCalls: number;
  stopReason: string;
}

export interface JsonRequest<T> {
  system: string;
  prompt: string;
  schema: z.ZodType<T>;
  name: string;
  maxTokens?: number;
}

export interface LLMProvider {
  readonly kind: ProviderKind;
  readonly model: string;
  runTurn(req: TurnRequest): Promise<TurnResult>;
  generateJson<T>(req: JsonRequest<T>): Promise<T>;
  complete(req: { system: string; prompt: string; maxTokens?: number }): Promise<string>;
}

export const PROVIDER_KINDS = ["anthropic", "openai", "azure", "gemini", "ollama", "openai_compatible", "mock"] as const;
export type ProviderKind = (typeof PROVIDER_KINDS)[number];

export class ProviderError extends Error {
  constructor(message: string, public retryable = false) {
    super(message);
  }
}

// ---------------------------------------------------------------------------
// JSON helpers
// ---------------------------------------------------------------------------

const UNSUPPORTED_KEYS = new Set([
  "maxLength", "minLength", "maximum", "minimum", "exclusiveMinimum", "exclusiveMaximum",
  "maxItems", "pattern", "format", "$schema", "default", "multipleOf",
]);

/**
 * Strip schema keywords that some structured-output implementations reject, and make
 * objects closed. Zod re-validates the full constraints afterwards.
 */
export function sanitizeSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(sanitizeSchema);
  if (!schema || typeof schema !== "object") return schema;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(schema as Record<string, unknown>)) {
    if (UNSUPPORTED_KEYS.has(k)) continue;
    if (k === "minItems" && typeof v === "number" && v > 1) continue;
    out[k] = sanitizeSchema(v);
  }
  if (out.type === "object") {
    out.additionalProperties = false;
    const props = (out.properties ?? {}) as Record<string, unknown>;
    out.required = Object.keys(props);
  }
  return out;
}

export function jsonSchemaFor(schema: z.ZodType<unknown>): Record<string, unknown> {
  const s = z.toJSONSchema(schema, { target: "draft-7", io: "output", unrepresentable: "any" }) as Record<string, unknown>;
  delete s.$schema;
  return s;
}

/** Extract the first JSON object from a model reply (tolerates code fences and prose). */
export function extractJson(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start < 0 || end <= start) throw new ProviderError("The AI didn't return JSON.");
  return JSON.parse(candidate.slice(start, end + 1));
}

/** Parse + validate with one retry that feeds the errors back to the model. */
export async function generateValidated<T>(
  req: JsonRequest<T>,
  attempt: (prompt: string) => Promise<string>,
): Promise<T> {
  let prompt = req.prompt;
  let lastErr = "";
  for (let i = 0; i < 3; i++) {
    const raw = await attempt(prompt);
    try {
      const parsed = req.schema.safeParse(extractJson(raw));
      if (parsed.success) return parsed.data;
      lastErr = z.prettifyError(parsed.error);
    } catch (e) {
      lastErr = (e as Error).message;
    }
    prompt = `${req.prompt}\n\nYour previous answer was invalid:\n${lastErr}\nReturn corrected JSON only.`;
  }
  throw new ProviderError(`The AI returned invalid ${req.name} data: ${lastErr}`);
}

// ---------------------------------------------------------------------------
// JSON action protocol for models without native tool calling
// ---------------------------------------------------------------------------

const ActionReply = z.object({
  actions: z.array(z.object({ tool: z.string(), input: z.unknown() })).default([]),
  narration: z.string().default(""),
});

export function jsonProtocolInstructions(tools: ToolSpec[]): string {
  const list = tools.map((t) => `- ${t.name}: ${t.description}\n  input schema: ${JSON.stringify(t.schema)}`).join("\n");
  return `You cannot call tools directly. Instead, reply with ONE JSON object and nothing else:
{"actions": [{"tool": "<tool name>", "input": {...}}], "narration": ""}
- Put tool calls in "actions". You will receive their results and can then act again.
- When you have no more actions, reply with {"actions": [], "narration": "<your final narration>"}.
- Never put narration and actions in the same reply.

Available tools:
${list}`;
}

/** Runs a tool loop over plain completions using the JSON action protocol. */
export async function runJsonProtocolTurn(
  req: TurnRequest,
  complete: (system: string, transcript: { role: "user" | "assistant"; content: string }[]) => Promise<string>,
): Promise<TurnResult> {
  const system = `${req.system}\n\n${jsonProtocolInstructions(req.tools)}`;
  const transcript: { role: "user" | "assistant"; content: string }[] = [{ role: "user", content: req.user }];
  let calls = 0;
  for (let step = 0; step < (req.maxSteps ?? 12); step++) {
    if (req.signal?.aborted) throw new ProviderError("Turn cancelled");
    const raw = await complete(system, transcript);
    transcript.push({ role: "assistant", content: raw });
    let reply: z.infer<typeof ActionReply>;
    try {
      reply = ActionReply.parse(extractJson(raw));
    } catch (e) {
      transcript.push({ role: "user", content: `That was not valid JSON for the protocol (${(e as Error).message}). Reply with the JSON object only.` });
      continue;
    }
    if (reply.actions.length === 0) {
      req.onText?.(reply.narration);
      return { text: reply.narration, toolCalls: calls, stopReason: "end_turn" };
    }
    const results: string[] = [];
    for (const a of reply.actions) {
      calls++;
      const r = await req.executeTool(a.tool, a.input);
      results.push(`${a.tool}: ${r.isError ? "ERROR: " : ""}${r.content}`);
    }
    transcript.push({ role: "user", content: `Tool results:\n${results.join("\n")}` });
  }
  throw new ProviderError("The AI kept calling tools without finishing its turn.");
}
