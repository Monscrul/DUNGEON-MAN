import { GoogleGenAI, type Content, type Part } from "@google/genai";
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

export class GeminiProvider implements LLMProvider {
  readonly kind = "gemini" as const;
  private ai: GoogleGenAI;

  constructor(readonly model: string, opts: { apiKey?: string }) {
    this.ai = new GoogleGenAI({ apiKey: opts.apiKey || process.env.GEMINI_API_KEY });
  }

  async runTurn(req: TurnRequest): Promise<TurnResult> {
    const contents: Content[] = [{ role: "user", parts: [{ text: req.user }] }];
    const functionDeclarations = req.tools.map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: t.schema }));
    let toolCalls = 0;
    for (let step = 0; step < (req.maxSteps ?? 16); step++) {
      const parts: Part[] = [];
      let text = "";
      try {
        const stream = await this.ai.models.generateContentStream({
          model: this.model,
          contents,
          config: { systemInstruction: req.system, tools: [{ functionDeclarations }], abortSignal: req.signal },
        });
        for await (const chunk of stream) {
          // Keep every part (including thought signatures) to send back unchanged.
          for (const p of chunk.candidates?.[0]?.content?.parts ?? []) {
            parts.push(p);
            if (p.text && !p.thought) {
              text += p.text;
              req.onText?.(p.text);
            }
          }
        }
      } catch (err) {
        throw mapError(err);
      }
      contents.push({ role: "model", parts });
      const calls = parts.filter((p) => p.functionCall);
      if (calls.length === 0) return { text, toolCalls, stopReason: "stop" };
      const responses: Part[] = [];
      for (const p of calls) {
        toolCalls++;
        const fc = p.functionCall!;
        const r = await req.executeTool(fc.name ?? "", fc.args ?? {});
        responses.push({ functionResponse: { id: fc.id, name: fc.name, response: r.isError ? { error: r.content } : { output: r.content } } });
      }
      contents.push({ role: "user", parts: responses });
    }
    throw new ProviderError("The AI used too many steps without finishing its turn.");
  }

  async generateJson<T>(req: JsonRequest<T>): Promise<T> {
    const schema = sanitizeSchema(jsonSchemaFor(req.schema as never));
    return generateValidated(req, async (prompt) => {
      try {
        const res = await this.ai.models.generateContent({
          model: this.model,
          contents: prompt,
          config: { systemInstruction: req.system, responseMimeType: "application/json", responseJsonSchema: schema, maxOutputTokens: req.maxTokens ?? 16000 },
        });
        return res.text ?? "";
      } catch (err) {
        throw mapError(err);
      }
    });
  }

  async complete(req: { system: string; prompt: string; maxTokens?: number }): Promise<string> {
    try {
      const res = await this.ai.models.generateContent({
        model: this.model,
        contents: req.prompt,
        config: { systemInstruction: req.system, maxOutputTokens: req.maxTokens ?? 8000 },
      });
      return res.text ?? "";
    } catch (err) {
      throw mapError(err);
    }
  }
}

function mapError(err: unknown): Error {
  const status = (err as { status?: number }).status;
  if (status === 401 || status === 403) return new ProviderError("Gemini rejected the API key.");
  if (status === 404) return new ProviderError("That Gemini model wasn't found.");
  if (status === 429) return new ProviderError("Gemini is rate-limiting requests. Try again shortly.", true);
  if (status && status >= 500) return new ProviderError("Gemini had a server error. Try again.", true);
  return err instanceof Error ? err : new Error(String(err));
}
