import { and, eq } from "drizzle-orm";
import type { ProviderChoice } from "@dm/shared";
import { getDb, schema } from "../db/client.js";
import { env } from "../env.js";
import { decryptSecret } from "../lib/util.js";
import { AnthropicProvider, DEFAULT_CLAUDE_MODEL } from "./anthropic.js";
import { GeminiProvider } from "./gemini.js";
import { MockProvider } from "./mock.js";
import { OpenAICompatProvider } from "./openaiCompat.js";
import type { LLMProvider, ProviderKind } from "./provider.js";

export interface ProviderConfig {
  id: string;
  name: string;
  kind: ProviderKind;
  baseUrl: string | null;
  apiKey: string | null;
  defaultModel: string;
  extra: { apiVersion?: string; deployment?: string } | null;
  supportsTools: boolean | null;
  /** true = defined by server environment variables, usable by everyone on this server. */
  system: boolean;
}

export const DEFAULT_MODELS: Record<ProviderKind, string> = {
  anthropic: DEFAULT_CLAUDE_MODEL,
  openai: "gpt-5",
  azure: "",
  gemini: "gemini-2.5-pro",
  ollama: "llama3.1",
  openai_compatible: "",
  mock: "offline-demo",
};

/** Provider configs defined by environment variables on the server. */
export function systemProviders(): ProviderConfig[] {
  const out: ProviderConfig[] = [];
  const e = process.env;
  if (e.ANTHROPIC_API_KEY || e.ANTHROPIC_USE_PROFILE === "true")
    out.push({ id: "env:anthropic", name: "Claude (server)", kind: "anthropic", baseUrl: null, apiKey: null, defaultModel: e.ANTHROPIC_MODEL || DEFAULT_CLAUDE_MODEL, extra: null, supportsTools: true, system: true });
  if (e.OPENAI_API_KEY)
    out.push({ id: "env:openai", name: "OpenAI (server)", kind: "openai", baseUrl: e.OPENAI_BASE_URL || null, apiKey: e.OPENAI_API_KEY, defaultModel: e.OPENAI_MODEL || DEFAULT_MODELS.openai, extra: null, supportsTools: true, system: true });
  if (e.AZURE_OPENAI_ENDPOINT && e.AZURE_OPENAI_API_KEY)
    out.push({ id: "env:azure", name: "Azure OpenAI (server)", kind: "azure", baseUrl: e.AZURE_OPENAI_ENDPOINT, apiKey: e.AZURE_OPENAI_API_KEY, defaultModel: e.AZURE_OPENAI_DEPLOYMENT || "", extra: { apiVersion: e.AZURE_OPENAI_API_VERSION, deployment: e.AZURE_OPENAI_DEPLOYMENT }, supportsTools: true, system: true });
  if (e.GEMINI_API_KEY)
    out.push({ id: "env:gemini", name: "Gemini (server)", kind: "gemini", baseUrl: null, apiKey: e.GEMINI_API_KEY, defaultModel: e.GEMINI_MODEL || DEFAULT_MODELS.gemini, extra: null, supportsTools: true, system: true });
  if (e.OLLAMA_BASE_URL)
    out.push({ id: "env:ollama", name: "Ollama (server)", kind: "ollama", baseUrl: e.OLLAMA_BASE_URL, apiKey: null, defaultModel: e.OLLAMA_MODEL || DEFAULT_MODELS.ollama, extra: null, supportsTools: e.OLLAMA_TOOLS !== "false", system: true });
  out.push({ id: "mock", name: "Offline demo GM (no AI)", kind: "mock", baseUrl: null, apiKey: null, defaultModel: "offline-demo", extra: null, supportsTools: true, system: true });
  return out;
}

export async function userProviders(userId: string): Promise<ProviderConfig[]> {
  const rows = await getDb().select().from(schema.aiProviders).where(eq(schema.aiProviders.ownerId, userId));
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    kind: r.kind as ProviderKind,
    baseUrl: r.baseUrl,
    apiKey: r.apiKeyEnc ? safeDecrypt(r.apiKeyEnc) : null,
    defaultModel: r.defaultModel,
    extra: (r.extra as ProviderConfig["extra"]) ?? null,
    supportsTools: r.supportsTools ?? null,
    system: false,
  }));
}

function safeDecrypt(blob: string): string | null {
  try {
    return decryptSecret(blob, env.appSecret);
  } catch {
    return null; // APP_SECRET changed; user must re-enter the key
  }
}

/**
 * Everything this user may pick, in default order: real server AIs, then the user's own,
 * then the offline demo last. The first entry is the default for campaigns with no choice.
 */
export async function providerChoices(userId: string): Promise<ProviderConfig[]> {
  const sys = systemProviders();
  return [...sys.filter((p) => p.kind !== "mock"), ...(await userProviders(userId)), ...sys.filter((p) => p.kind === "mock")];
}

/** Resolve a config the host may use: a system config, or one the host owns. */
export async function resolveConfig(configId: string | null, hostId: string): Promise<ProviderConfig> {
  const sys = systemProviders();
  if (!configId) return (await providerChoices(hostId))[0];
  const s = sys.find((p) => p.id === configId);
  if (s) return s;
  const [row] = await getDb()
    .select({ id: schema.aiProviders.id })
    .from(schema.aiProviders)
    .where(and(eq(schema.aiProviders.id, configId), eq(schema.aiProviders.ownerId, hostId)))
    .limit(1);
  if (!row) return (await providerChoices(hostId))[0];
  return (await userProviders(hostId)).find((p) => p.id === configId)!;
}

export function createProvider(cfg: ProviderConfig, model?: string, effort?: ProviderChoice["effort"]): LLMProvider {
  const m = model || cfg.defaultModel || DEFAULT_MODELS[cfg.kind];
  switch (cfg.kind) {
    case "anthropic":
      return new AnthropicProvider(m, { apiKey: cfg.apiKey ?? undefined, baseUrl: cfg.baseUrl ?? undefined, effort });
    case "gemini":
      return new GeminiProvider(m, { apiKey: cfg.apiKey ?? undefined });
    case "openai":
    case "azure":
    case "ollama":
    case "openai_compatible":
      return new OpenAICompatProvider(m, {
        kind: cfg.kind,
        apiKey: cfg.apiKey ?? undefined,
        baseUrl: cfg.baseUrl ?? undefined,
        apiVersion: cfg.extra?.apiVersion,
        deployment: cfg.extra?.deployment,
        supportsTools: cfg.supportsTools ?? true,
      });
    case "mock":
      return new MockProvider(m);
  }
}

export async function providerForCampaign(settings: { provider: ProviderChoice }, hostId: string): Promise<LLMProvider> {
  const cfg = await resolveConfig(settings.provider.configId, hostId);
  return createProvider(cfg, settings.provider.model, settings.provider.effort);
}
