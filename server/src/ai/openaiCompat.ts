import OpenAI, { AzureOpenAI } from "openai";
import {
  ProviderError,
  generateValidated,
  jsonSchemaFor,
  runJsonProtocolTurn,
  sanitizeSchema,
  type JsonRequest,
  type LLMProvider,
  type TurnRequest,
  type TurnResult,
} from "./provider.js";

type ChatMessage = OpenAI.Chat.Completions.ChatCompletionMessageParam;

export interface OpenAICompatOptions {
  kind: "openai" | "azure" | "ollama" | "openai_compatible";
  apiKey?: string;
  baseUrl?: string;
  /** Azure only */
  apiVersion?: string;
  deployment?: string;
  /** false = use the JSON action protocol instead of native tool calls. */
  supportsTools?: boolean;
}

/** OpenAI, Azure OpenAI, Ollama, LM Studio, vLLM and any other OpenAI-compatible server. */
export class OpenAICompatProvider implements LLMProvider {
  readonly kind: OpenAICompatOptions["kind"];
  private client: OpenAI;
  private supportsTools: boolean;

  constructor(readonly model: string, opts: OpenAICompatOptions) {
    this.kind = opts.kind;
    this.supportsTools = opts.supportsTools ?? true;
    if (opts.kind === "azure") {
      this.client = new AzureOpenAI({
        endpoint: opts.baseUrl,
        apiKey: opts.apiKey,
        apiVersion: opts.apiVersion || "2024-10-21",
        deployment: opts.deployment || model,
      });
    } else {
      const defaultBase = opts.kind === "ollama" ? "http://localhost:11434/v1" : undefined;
      this.client = new OpenAI({
        apiKey: opts.apiKey || (opts.kind === "openai" ? undefined : "not-needed"),
        baseURL: opts.baseUrl || defaultBase,
      });
    }
  }

  async runTurn(req: TurnRequest): Promise<TurnResult> {
    if (!this.supportsTools) {
      return runJsonProtocolTurn(req, async (system, transcript) => this.chatText([{ role: "system", content: system }, ...transcript], 8000, req.signal));
    }
    const tools: OpenAI.Chat.Completions.ChatCompletionTool[] = req.tools.map((t) => ({
      type: "function",
      function: { name: t.name, description: t.description, parameters: t.schema },
    }));
    const messages: ChatMessage[] = [
      { role: "system", content: req.system },
      { role: "user", content: req.user },
    ];
    let toolCalls = 0;
    for (let step = 0; step < (req.maxSteps ?? 16); step++) {
      const { text, calls, finish } = await this.streamStep(messages, tools, req);
      if (calls.length === 0) return { text, toolCalls, stopReason: finish ?? "stop" };
      messages.push({
        role: "assistant",
        content: text || null,
        tool_calls: calls.map((c) => ({ id: c.id, type: "function" as const, function: { name: c.name, arguments: c.args } })),
      });
      for (const c of calls) {
        toolCalls++;
        let input: unknown;
        let outcome;
        try {
          input = c.args ? JSON.parse(c.args) : {};
          outcome = await req.executeTool(c.name, input);
        } catch (e) {
          outcome = e instanceof SyntaxError ? { content: `INVALID_JSON: ${c.args}`, isError: true } : { content: (e as Error).message, isError: true };
        }
        messages.push({ role: "tool", tool_call_id: c.id, content: outcome.isError ? `ERROR: ${outcome.content}` : outcome.content });
      }
    }
    throw new ProviderError("The AI used too many steps without finishing its turn.");
  }

  private async streamStep(messages: ChatMessage[], tools: OpenAI.Chat.Completions.ChatCompletionTool[], req: TurnRequest) {
    let text = "";
    let finish: string | null = null;
    const calls: { id: string; name: string; args: string }[] = [];
    try {
      const stream = await this.client.chat.completions.create(
        { model: this.model, messages, tools, tool_choice: "auto", stream: true },
        { signal: req.signal },
      );
      for await (const chunk of stream) {
        const choice = chunk.choices[0];
        if (!choice) continue;
        const delta = choice.delta;
        if (delta?.content) {
          text += delta.content;
          req.onText?.(delta.content);
        }
        for (const tc of delta?.tool_calls ?? []) {
          const idx = tc.index ?? calls.length;
          calls[idx] ??= { id: tc.id ?? `call_${idx}`, name: "", args: "" };
          if (tc.id) calls[idx].id = tc.id;
          if (tc.function?.name) calls[idx].name += tc.function.name;
          if (tc.function?.arguments) calls[idx].args += tc.function.arguments;
        }
        if (choice.finish_reason) finish = choice.finish_reason;
      }
    } catch (err) {
      throw mapError(err);
    }
    return { text, calls: calls.filter(Boolean), finish };
  }

  private async chatText(messages: ChatMessage[], maxTokens: number, signal?: AbortSignal, jsonSchema?: Record<string, unknown>): Promise<string> {
    try {
      const res = await this.client.chat.completions.create(
        {
          model: this.model,
          messages,
          max_completion_tokens: maxTokens,
          ...(jsonSchema
            ? { response_format: { type: "json_schema" as const, json_schema: { name: "result", schema: jsonSchema, strict: false } } }
            : {}),
        },
        { signal },
      );
      return res.choices[0]?.message?.content ?? "";
    } catch (err) {
      // Some local servers don't support json_schema; retry without it.
      if (jsonSchema && err instanceof OpenAI.BadRequestError) return this.chatText(messages, maxTokens, signal);
      throw mapError(err);
    }
  }

  async generateJson<T>(req: JsonRequest<T>): Promise<T> {
    const schema = sanitizeSchema(jsonSchemaFor(req.schema as never)) as Record<string, unknown>;
    return generateValidated(req, (prompt) =>
      this.chatText(
        [
          { role: "system", content: `${req.system}\n\nRespond with a single JSON object matching this schema:\n${JSON.stringify(schema)}` },
          { role: "user", content: prompt },
        ],
        req.maxTokens ?? 16000,
        undefined,
        schema,
      ),
    );
  }

  async complete(req: { system: string; prompt: string; maxTokens?: number }): Promise<string> {
    return this.chatText(
      [
        { role: "system", content: req.system },
        { role: "user", content: req.prompt },
      ],
      req.maxTokens ?? 8000,
    );
  }
}

function mapError(err: unknown): Error {
  if (err instanceof OpenAI.AuthenticationError) return new ProviderError("The AI provider rejected the API key.");
  if (err instanceof OpenAI.NotFoundError) return new ProviderError("Model or deployment not found. Check the model name / deployment.");
  if (err instanceof OpenAI.RateLimitError) return new ProviderError("The AI provider is rate-limiting requests. Try again shortly.", true);
  if (err instanceof OpenAI.APIConnectionError) return new ProviderError("Couldn't reach the AI server. Is it running, and is the URL right?", true);
  if (err instanceof OpenAI.APIError) return new ProviderError(`AI provider error ${err.status ?? ""}: ${err.message}`, true);
  return err as Error;
}
