import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { GENRES, LENGTHS, LENGTH_LABELS, type CampaignSettings } from "@dm/shared";
import { get } from "../lib/api";
import type { ProviderView } from "../lib/types";
import { Field, Input, Select, Textarea, Toggle } from "./ui";

const RARITIES = ["common", "uncommon", "rare", "very_rare", "legendary"] as const;

export function defaultSettings(): CampaignSettings {
  return {
    genre: "High Fantasy",
    tone: "",
    length: "short",
    themes: [],
    seedIdea: "",
    lines: [],
    veils: [],
    difficulty: "normal",
    itemPolicy: { mode: "all", maxRarity: "uncommon" },
    minLevel: 1,
    maxLevel: 10,
    joinApproval: false,
    membersCanResume: true,
    verifier: "rules",
    maxPlayers: 6,
    provider: { configId: null, model: "", effort: "medium" },
  };
}

/** Comma-separated list input that keeps the user's typing intact. */
function ListInput({ value, onChange, placeholder }: { value: string[]; onChange: (v: string[]) => void; placeholder?: string }) {
  const [text, setText] = useState(value.join(", "));
  return (
    <Input
      value={text}
      placeholder={placeholder}
      onChange={(e) => {
        setText(e.target.value);
        onChange(
          e.target.value
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
            .slice(0, 20),
        );
      }}
    />
  );
}

type Section = "story" | "safety" | "rules" | "ai";

export function CampaignSettingsForm({
  value,
  onChange,
  sections = ["story", "safety", "rules", "ai"],
}: {
  value: CampaignSettings;
  onChange: (s: CampaignSettings) => void;
  sections?: Section[];
}) {
  const set = <K extends keyof CampaignSettings>(k: K, v: CampaignSettings[K]) => onChange({ ...value, [k]: v });
  const providers = useQuery({ queryKey: ["providers"], queryFn: () => get<{ providers: ProviderView[]; defaultModels: Record<string, string> }>("/api/providers") });
  const chosen = providers.data?.providers.find((p) => p.id === value.provider.configId) ?? providers.data?.providers[0];
  const customGenre = !(GENRES as readonly string[]).includes(value.genre);

  return (
    <div className="space-y-8">
      {sections.includes("story") && (
        <section className="space-y-4">
          <h3 className="text-lg">The story</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Genre">
              <Select value={customGenre ? "__custom" : value.genre} onChange={(e) => set("genre", e.target.value === "__custom" ? "" : e.target.value)}>
                {GENRES.map((g) => (
                  <option key={g}>{g}</option>
                ))}
                <option value="__custom">Something else…</option>
              </Select>
            </Field>
            {customGenre ? (
              <Field label="Your genre">
                <Input value={value.genre} onChange={(e) => set("genre", e.target.value)} maxLength={60} placeholder="Steampunk heist" />
              </Field>
            ) : (
              <Field label="Length">
                <Select value={value.length} onChange={(e) => set("length", e.target.value as CampaignSettings["length"])}>
                  {LENGTHS.map((l) => (
                    <option key={l} value={l}>
                      {LENGTH_LABELS[l]}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            {customGenre && (
              <Field label="Length">
                <Select value={value.length} onChange={(e) => set("length", e.target.value as CampaignSettings["length"])}>
                  {LENGTHS.map((l) => (
                    <option key={l} value={l}>
                      {LENGTH_LABELS[l]}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            <Field label="Tone" hint="A few words: grim and tense, lighthearted, epic…" className={customGenre ? "" : "sm:col-span-2"}>
              <Input value={value.tone} onChange={(e) => set("tone", e.target.value)} maxLength={200} />
            </Field>
            <Field label="Themes" hint="Comma separated, up to 8." className="sm:col-span-2">
              <ListInput value={value.themes} onChange={(v) => set("themes", v.slice(0, 8))} placeholder="redemption, found family, forbidden magic" />
            </Field>
            <Field label="Seed idea" hint="Optional. Anything you want the adventure built around." className="sm:col-span-2">
              <Textarea value={value.seedIdea} onChange={(e) => set("seedIdea", e.target.value)} maxLength={2000} placeholder="A lighthouse keeper's ghost won't let ships into the harbor…" />
            </Field>
          </div>
        </section>
      )}

      {sections.includes("safety") && (
        <section className="space-y-4">
          <div>
            <h3 className="text-lg">Content limits</h3>
            <p className="text-sm text-ink-400">Lines never appear in the story. Veils can happen, but only off-screen, never described.</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Lines">
              <ListInput value={value.lines} onChange={(v) => set("lines", v)} placeholder="spiders, harm to children" />
            </Field>
            <Field label="Veils">
              <ListInput value={value.veils} onChange={(v) => set("veils", v)} placeholder="torture, gore" />
            </Field>
          </div>
        </section>
      )}

      {sections.includes("rules") && (
        <section className="space-y-4">
          <h3 className="text-lg">Table rules</h3>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Difficulty">
              <Select value={value.difficulty} onChange={(e) => set("difficulty", e.target.value as CampaignSettings["difficulty"])}>
                <option value="story">Story (forgiving)</option>
                <option value="normal">Normal</option>
                <option value="hard">Hard</option>
              </Select>
            </Field>
            <Field label="Character levels">
              <div className="flex items-center gap-2">
                <Input type="number" min={1} max={10} value={value.minLevel} onChange={(e) => set("minLevel", Math.max(1, Math.min(10, Number(e.target.value) || 1)))} />
                <span className="text-ink-400">to</span>
                <Input type="number" min={1} max={10} value={value.maxLevel} onChange={(e) => set("maxLevel", Math.max(1, Math.min(10, Number(e.target.value) || 10)))} />
              </div>
            </Field>
            <Field label="Max players">
              <Input type="number" min={1} max={8} value={value.maxPlayers} onChange={(e) => set("maxPlayers", Math.max(1, Math.min(8, Number(e.target.value) || 1)))} />
            </Field>
            <Field label="Items from other campaigns" className="sm:col-span-2">
              <div className="flex gap-2">
                <Select value={value.itemPolicy.mode} onChange={(e) => set("itemPolicy", { ...value.itemPolicy, mode: e.target.value as CampaignSettings["itemPolicy"]["mode"] })}>
                  <option value="all">Allow everything</option>
                  <option value="max_rarity">Allow up to a rarity</option>
                  <option value="none">Allow none (stash them)</option>
                </Select>
                {value.itemPolicy.mode === "max_rarity" && (
                  <Select value={value.itemPolicy.maxRarity} onChange={(e) => set("itemPolicy", { ...value.itemPolicy, maxRarity: e.target.value as CampaignSettings["itemPolicy"]["maxRarity"] })}>
                    {RARITIES.map((r) => (
                      <option key={r} value={r}>
                        {r.replace("_", " ")}
                      </option>
                    ))}
                  </Select>
                )}
              </div>
            </Field>
            <Field label="Continuity checker" hint="Catches the AI inventing names or contradicting the story.">
              <Select value={value.verifier} onChange={(e) => set("verifier", e.target.value as CampaignSettings["verifier"])}>
                <option value="rules">Rules (fast, free)</option>
                <option value="full">Full (adds an AI review each turn)</option>
                <option value="off">Off</option>
              </Select>
            </Field>
          </div>
          <div className="space-y-3">
            <Toggle checked={value.joinApproval} onChange={(v) => set("joinApproval", v)} label="Approve players before they join" hint="New players wait in a queue until you accept them." />
            <Toggle checked={value.membersCanResume} onChange={(v) => set("membersCanResume", v)} label="Players can resume a paused session" hint="Handy if you're running late: the game can continue without you." />
          </div>
        </section>
      )}

      {sections.includes("ai") && (
        <section className="space-y-4">
          <div>
            <h3 className="text-lg">Game Master AI</h3>
            <p className="text-sm text-ink-400">Add more AIs on the AI & Settings page.</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="AI">
              <Select value={value.provider.configId ?? ""} onChange={(e) => set("provider", { ...value.provider, configId: e.target.value || null, model: "" })}>
                <option value="">Default ({providers.data?.providers[0]?.name ?? "…"})</option>
                {providers.data?.providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Model" hint="Leave empty to use the AI's default.">
              <Input value={value.provider.model} onChange={(e) => set("provider", { ...value.provider, model: e.target.value })} placeholder={chosen?.defaultModel ?? ""} className="font-mono" />
            </Field>
            {(chosen?.kind === "anthropic" || !chosen) && (
              <Field label="Thinking effort" hint="Higher is smarter but slower and costs more.">
                <Select value={value.provider.effort} onChange={(e) => set("provider", { ...value.provider, effort: e.target.value as CampaignSettings["provider"]["effort"] })}>
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="xhigh">Extra high</option>
                  <option value="max">Max</option>
                </Select>
              </Field>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
