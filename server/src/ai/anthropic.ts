import Anthropic from "@anthropic-ai/sdk";
import {
  ProviderError,
  generateValidated,
  jsonSchemaFor,
  sanitizeSchema,
  type JsonRequest,
  type LLMProvider,
  type TurnRequest,
  type TurnResult,
} from "./provider.js";

export const DEFAULT_CLAUDE_MODEL = "claude-opus-5-5";

type Effort = "low" | "medium" | "high" | "xhigh" | "max";

/** Models that accept output_config.effort with adaptive thinking (Claude 4.6 and later). */
function supportsEffort(model: string): boolean {
  return /claude-(fable|mythos)-5|claude-(opus|sonnet|haiku)-5|claude-opus-4-[678]|claude-sonnet-4-6/.test(model);
}

/** Models that accept server-side refusal fallbacks with the "default" routing. */
function supportsDefaultFallback(model: string): boolean {
  return /^claude-(fable-5-[12]|opus-5-5|opus-5|sonnet-5-5)$/.test(model);
}

export class AnthropicProvider implements LLMProvider {
  readonly kind = "anthropic" as const;
  private client: Anthropic;

  constructor(
    readonly model: string,
    opts: { apiKey?: string; baseUrl?: string; effort?: Effort },
  ) {
    // With no apiKey, the SDK resolves ANTHROPIC_API_KEY or an `ant auth login` profile.
    this.client = new Anthropic({ ...(opts.apiKey ? { apiKey: opts.apiKey } : {}), ...(opts.baseUrl ? { baseURL: opts.baseUrl } : {}) });
    this.effort = opts.effort ?? "medium";
  }
  private effort: Effort;

  private requestExtras() {
    const fallback = supportsDefaultFallback(this.model);
    return {
      ...(supportsEffort(this.model) ? { output_config: { effort: this.effort } } : {}),
      ...(fallback ? { betas: ["server-side-fallback-2026-07-01"] as Anthropic.Beta.AnthropicBeta[], fallbacks: "default" as const } : {}),
    };
  }

  async runTurn(req: TurnRequest): Promise<TurnResult> {
    // Tools + system form a stable, cacheable prefix; per-turn content goes in the user message.
    const tools: Anthropic.Beta.BetaTool[] = req.tools.map((t, i) => ({
      name: t.name,
      description: t.description,
      input_schema: t.schema as Anthropic.Beta.BetaTool.InputSchema,
      eager_input_streaming: true,
      ...(i === req.tools.length - 1 ? { cache_control: { type: "ephemeral" as const } } : {}),
    }));
    const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: req.user }];
    let toolCalls = 0;
    let jsonRetries = 0;

    for (let step = 0; step < (req.maxSteps ?? 16); step++) {
      let message: Anthropic.Beta.BetaMessage;
      try {
        const stream = this.client.beta.messages.stream(
          {
            model: this.model,
            max_tokens: 32000,
            system: [{ type: "text", text: req.system, cache_control: { type: "ephemeral" } }],
            tools,
            tool_choice: { type: "auto" },
            messages,
            ...this.requestExtras(),
          },
          { signal: req.signal },
        );
        stream.on("text", (delta) => req.onText?.(delta));
        message = await stream.finalMessage();
      } catch (err) {
        if (err instanceof Anthropic.APIError) throw mapApiError(err);
        // Malformed streamed tool JSON: retry a couple of times.
        if (err instanceof SyntaxError && jsonRetries < 2) {
          jsonRetries++;
          continue;
        }
        throw err;
      }

      if (message.stop_reason === "refusal") {
        throw new ProviderError("Claude declined to continue this scene. Try rephrasing the action, or have the host undo the turn.");
      }
      // Keep the full content (thinking blocks included) in the loop.
      messages.push({ role: "assistant", content: message.content as Anthropic.Beta.BetaContentBlockParam[] });

      const uses = message.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
      const text = message.content
        .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
        .map((b) => b.text)
        .join("");

      if (message.stop_reason === "max_tokens" && uses.length) {
        throw new ProviderError("The AI's response was cut off. Try again.", true);
      }
      if (message.stop_reason === "pause_turn") continue;
      if (uses.length === 0) return { text, toolCalls, stopReason: message.stop_reason ?? "end_turn" };

      const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
      for (const use of uses) {
        toolCalls++;
        const r = await req.executeTool(use.name, use.input);
        results.push({ type: "tool_result", tool_use_id: use.id, content: r.content, is_error: r.isError });
      }
      messages.push({ role: "user", content: results });
    }
    throw new ProviderError("The AI used too many steps without finishing its turn.");
  }

  async generateJson<T>(req: JsonRequest<T>): Promise<T> {
    const schema = sanitizeSchema(jsonSchemaFor(req.schema as never)) as Record<string, unknown>;
    return generateValidated(req, async (prompt) => {
      try {
        const stream = this.client.beta.messages.stream({
          model: this.model,
          max_tokens: req.maxTokens ?? 32000,
          system: req.system,
          messages: [{ role: "user", content: prompt }],
          ...this.requestExtras(),
          output_config: {
            ...(supportsEffort(this.model) ? { effort: this.effort } : {}),
            format: { type: "json_schema", schema },
          },
        });
        const msg = await stream.finalMessage();
        if (msg.stop_reason === "refusal") throw new ProviderError("Claude declined to generate this content.");
        return msg.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text").map((b) => b.text).join("");
      } catch (err) {
        if (err instanceof Anthropic.APIError) throw mapApiError(err);
        throw err;
      }
    });
  }

  async complete(req: { system: string; prompt: string; maxTokens?: number }): Promise<string> {
    try {
      const stream = this.client.beta.messages.stream({
        model: this.model,
        max_tokens: req.maxTokens ?? 16000,
        system: req.system,
        messages: [{ role: "user", content: req.prompt }],
        ...this.requestExtras(),
      });
      const msg = await stream.finalMessage();
      if (msg.stop_reason === "refusal") throw new ProviderError("Claude declined this request.");
      return msg.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text").map((b) => b.text).join("");
    } catch (err) {
      if (err instanceof Anthropic.APIError) throw mapApiError(err);
      throw err;
    }
  }
}

function mapApiError(err: InstanceType<typeof Anthropic.APIError>): ProviderError {
  if (err instanceof Anthropic.AuthenticationError) return new ProviderError("Claude rejected the API key. Check the provider settings.");
  if (err instanceof Anthropic.PermissionDeniedError) return new ProviderError("This API key can't use that Claude model.");
  if (err instanceof Anthropic.NotFoundError) return new ProviderError("That Claude model wasn't found. Check the model name.");
  if (err instanceof Anthropic.RateLimitError) return new ProviderError("Claude is rate-limiting requests. Wait a moment and try again.", true);
  if (err instanceof Anthropic.BadRequestError) return new ProviderError(`Claude rejected the request: ${err.message}`);
  if (err instanceof Anthropic.InternalServerError) return new ProviderError("Claude had a server error. Try again.", true);
  return new ProviderError(`Claude API error ${err.status ?? ""}: ${err.message}`, true);
}
