import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { del, get, patch, post, put } from "../lib/api";
import type { ProviderView } from "../lib/types";
import { Badge, Button, Card, ErrorText, Field, Input, Modal, PageHeader, Select, confirmAction } from "../components/ui";

type Kind = Exclude<ProviderView["kind"], "mock">;

const KINDS: { id: Kind; label: string; help: string }[] = [
  { id: "anthropic", label: "Claude (Anthropic)", help: "Paste an API key from the Claude Console. Recommended: strongest at following the rules and tool calls." },
  { id: "openai", label: "OpenAI (ChatGPT models)", help: "Paste an OpenAI API key." },
  { id: "azure", label: "Azure OpenAI", help: "Your Azure OpenAI endpoint, deployment name, API version and key." },
  { id: "gemini", label: "Google Gemini", help: "Paste a Gemini API key from Google AI Studio." },
  { id: "ollama", label: "Ollama (local AI)", help: "Runs on your own computer. Default address http://localhost:11434/v1. For a cloud server, expose Ollama with Tailscale or Cloudflare Tunnel and use that address." },
  { id: "openai_compatible", label: "Other OpenAI-compatible server", help: "LM Studio, vLLM, llama.cpp server, OpenRouter… anything that speaks the OpenAI chat API." },
];

const KIND_LABEL = Object.fromEntries([...KINDS.map((k) => [k.id, k.label]), ["mock", "Offline demo"]]) as Record<string, string>;

interface FormState {
  id?: string;
  name: string;
  kind: Kind;
  baseUrl: string;
  apiKey: string;
  defaultModel: string;
  apiVersion: string;
  deployment: string;
  hasKey?: boolean;
}

const blank = (): FormState => ({ name: "", kind: "anthropic", baseUrl: "", apiKey: "", defaultModel: "", apiVersion: "", deployment: "" });

export default function SettingsPage() {
  const q = useQuery({ queryKey: ["providers"], queryFn: () => get<{ providers: ProviderView[]; defaultModels: Record<string, string> }>("/api/providers") });
  const qc = useQueryClient();
  const [form, setForm] = useState<FormState | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [tests, setTests] = useState<Record<string, { ok: boolean; message: string; running?: boolean }>>({});

  const defaults = q.data?.defaultModels ?? {};

  async function save() {
    if (!form) return;
    setBusy(true);
    setError(null);
    try {
      const body = { ...form, apiKey: form.apiKey || undefined };
      if (form.id) await put(`/api/providers/${form.id}`, body);
      else await post("/api/providers", body);
      await qc.invalidateQueries({ queryKey: ["providers"] });
      setForm(null);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  async function test(p: ProviderView) {
    setTests((t) => ({ ...t, [p.id]: { ok: false, message: "Testing… (a real request; it can take up to a minute)", running: true } }));
    try {
      const r = await post<{ ok: boolean; supportsTools: boolean; message: string }>(`/api/providers/${p.id}/test`);
      setTests((t) => ({ ...t, [p.id]: { ok: r.ok, message: r.message } }));
      await qc.invalidateQueries({ queryKey: ["providers"] });
    } catch (e) {
      setTests((t) => ({ ...t, [p.id]: { ok: false, message: (e as Error).message } }));
    }
  }

  async function remove(p: ProviderView) {
    if (!confirmAction(`Remove "${p.name}"? Campaigns using it will fall back to the default AI.`)) return;
    await del(`/api/providers/${p.id}`);
    await qc.invalidateQueries({ queryKey: ["providers"] });
  }

  async function setTools(p: ProviderView, supportsTools: boolean) {
    await patch(`/api/providers/${p.id}/tools`, { supportsTools });
    await qc.invalidateQueries({ queryKey: ["providers"] });
  }

  const kindInfo = form ? KINDS.find((k) => k.id === form.kind)! : null;

  return (
    <div>
      <PageHeader
        title="AI Game Masters"
        subtitle="Connect the AI that runs your games. Keys are stored encrypted on the server and never sent to other players' browsers."
        actions={
          <Button variant="primary" onClick={() => setForm(blank())}>
            Add an AI
          </Button>
        }
      />

      <div className="grid gap-3">
        {q.data?.providers.map((p) => (
          <Card key={p.id} className="p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-serif text-lg text-parchment">{p.name}</span>
                  <Badge>{KIND_LABEL[p.kind] ?? p.kind}</Badge>
                  {p.system && <Badge tone="purple">Set up on the server</Badge>}
                  {p.kind !== "mock" && (p.supportsTools ? <Badge tone="green">Tool calling</Badge> : <Badge tone="gold">JSON fallback</Badge>)}
                </div>
                <div className="mt-1 text-sm text-ink-300">
                  Model: <span className="font-mono">{p.defaultModel || "(none set)"}</span>
                  {p.baseUrl && (
                    <>
                      {" "}
                      · <span className="font-mono">{p.baseUrl}</span>
                    </>
                  )}
                </div>
                {p.kind === "mock" && <p className="mt-1 text-sm text-ink-400">A tiny scripted GM so you can try the app with no AI connected. Not for real games.</p>}
              </div>
              <div className="flex flex-wrap gap-2">
                {p.kind !== "mock" && (
                  <Button size="sm" busy={tests[p.id]?.running} onClick={() => test(p)}>
                    Test connection
                  </Button>
                )}
                {!p.system && (
                  <>
                    <Button size="sm" onClick={() => setForm({ id: p.id, name: p.name, kind: p.kind as Kind, baseUrl: p.baseUrl ?? "", apiKey: "", defaultModel: p.defaultModel, apiVersion: p.apiVersion, deployment: p.deployment, hasKey: p.hasKey })}>
                      Edit
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setTools(p, !p.supportsTools)} title="Use native tool calling, or a JSON fallback for models that can't call tools">
                      {p.supportsTools ? "Use JSON fallback" : "Use tool calling"}
                    </Button>
                    <Button size="sm" variant="danger" onClick={() => remove(p)}>
                      Remove
                    </Button>
                  </>
                )}
              </div>
            </div>
            {tests[p.id] && !tests[p.id].running && (
              <p className={`mt-3 rounded-md px-3 py-2 text-sm ${tests[p.id].ok ? "bg-moss-500/10 text-moss-400" : "bg-blood-700/20 text-blood-400"}`}>{tests[p.id].message}</p>
            )}
            {tests[p.id]?.running && <p className="mt-3 text-sm text-ink-300">{tests[p.id].message}</p>}
          </Card>
        ))}
      </div>

      <Card className="mt-8 p-5 text-sm text-ink-300">
        <h2 className="mb-2 text-lg">Which AI should I use?</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>Each campaign picks its AI in its settings. The first AI in this list is the default for new campaigns.</li>
          <li>Cloud models (Claude, GPT, Gemini) give the best stories and follow the rules most reliably. Each turn is a paid API call on your account.</li>
          <li>Local models through Ollama or LM Studio are free and private, but smaller ones may struggle with the rules. If "Test connection" says the model didn't call the tool, switch it to the JSON fallback.</li>
          <li>Whatever AI you pick, the server rolls every die and checks every change to HP, items, gold and XP, so the AI can't break the rules.</li>
        </ul>
      </Card>

      <Modal open={form !== null} onClose={() => setForm(null)} title={form?.id ? "Edit AI" : "Add an AI"}>
        {form && kindInfo && (
          <div className="space-y-4">
            <Field label="Type">
              <Select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as Kind, baseUrl: e.target.value === "ollama" ? "http://localhost:11434/v1" : "" })} disabled={Boolean(form.id)}>
                {KINDS.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.label}
                  </option>
                ))}
              </Select>
            </Field>
            <p className="text-sm text-ink-400">{kindInfo.help}</p>
            <Field label="Name" hint="Just a label for you.">
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={kindInfo.label} />
            </Field>
            {(form.kind === "ollama" || form.kind === "openai_compatible" || form.kind === "azure" || form.kind === "openai") && (
              <Field label={form.kind === "azure" ? "Endpoint" : "Base URL"} hint={form.kind === "openai" ? "Leave empty for api.openai.com." : undefined}>
                <Input
                  value={form.baseUrl}
                  onChange={(e) => setForm({ ...form, baseUrl: e.target.value })}
                  placeholder={form.kind === "azure" ? "https://my-resource.openai.azure.com" : form.kind === "ollama" ? "http://localhost:11434/v1" : "http://localhost:1234/v1"}
                />
              </Field>
            )}
            {form.kind !== "ollama" && (
              <Field label="API key" hint={form.hasKey ? "A key is saved. Leave empty to keep it." : form.kind === "openai_compatible" ? "Leave empty if your server doesn't need one." : undefined}>
                <Input type="password" autoComplete="off" value={form.apiKey} onChange={(e) => setForm({ ...form, apiKey: e.target.value })} placeholder={form.hasKey ? "••••••••" : ""} />
              </Field>
            )}
            {form.kind === "azure" && (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Deployment name">
                  <Input value={form.deployment} onChange={(e) => setForm({ ...form, deployment: e.target.value })} />
                </Field>
                <Field label="API version">
                  <Input value={form.apiVersion} onChange={(e) => setForm({ ...form, apiVersion: e.target.value })} placeholder="2024-10-21" />
                </Field>
              </div>
            )}
            <Field label="Model" hint={defaults[form.kind] ? `Leave empty for ${defaults[form.kind]}.` : "The model name your server expects."}>
              <Input value={form.defaultModel} onChange={(e) => setForm({ ...form, defaultModel: e.target.value })} placeholder={defaults[form.kind] || ""} className="font-mono" />
            </Field>
            <ErrorText error={error} />
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setForm(null)}>
                Cancel
              </Button>
              <Button variant="primary" busy={busy} onClick={save} disabled={!form.name.trim()}>
                Save
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
