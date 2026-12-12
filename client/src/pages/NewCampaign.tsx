import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import type { CampaignSettings } from "@dm/shared";
import { post } from "../lib/api";
import { Button, Card, ErrorText, Field, Input, PageHeader, Toggle } from "../components/ui";
import { CampaignSettingsForm, defaultSettings } from "../components/CampaignSettingsForm";

export default function NewCampaignPage() {
  const [name, setName] = useState("");
  const [settings, setSettings] = useState<CampaignSettings>(defaultSettings);
  const [generate, setGenerate] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  const nav = useNavigate();

  async function create() {
    setBusy(true);
    setError(null);
    try {
      const r = await post<{ id: string }>("/api/campaigns", { name, settings, generate });
      await qc.invalidateQueries({ queryKey: ["campaigns"] });
      nav(`/campaigns/${r.id}`);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Host a new campaign" subtitle="Set the scene. The AI Game Master builds a secret adventure from these choices." />
      <Card className="space-y-8 p-6">
        <Field label="Campaign name">
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="The Lantern of the Marsh" autoFocus />
        </Field>
        <CampaignSettingsForm value={settings} onChange={setSettings} />
        <div className="border-t border-ink-700 pt-6">
          <Toggle
            checked={generate}
            onChange={setGenerate}
            label="Have the AI write the adventure now"
            hint="It mixes story archetypes with a twist, then writes the plot, villain, NPCs, places and possible endings. Players never see it. Turn this off to improvise from scratch."
          />
        </div>
        <ErrorText error={error} />
        <div className="flex justify-end">
          <Button variant="primary" size="lg" busy={busy} disabled={!name.trim() || !settings.genre.trim()} onClick={create}>
            Create campaign
          </Button>
        </div>
      </Card>
    </div>
  );
}
