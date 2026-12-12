import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router-dom";
import { CLASSES, XP_THRESHOLDS, ancestryDisplayName, type DerivedStats, type ItemInstance } from "@dm/shared";
import { del, downloadJson, get, patch, post } from "../lib/api";
import type { OwnedCharacter } from "../lib/types";
import { Badge, Bar, Button, Card, ErrorText, Field, Input, Modal, Portrait, Spinner, Textarea, confirmAction } from "../components/ui";
import { StatBlock } from "../components/StatBlock";
import { InventoryList } from "../components/Inventory";
import { LevelUpModal } from "../components/LevelUpModal";

export default function CharacterSheetPage() {
  const { id } = useParams();
  const q = useQuery({ queryKey: ["character", id], queryFn: () => get<{ character: OwnedCharacter; stats: DerivedStats }>(`/api/characters/${id}`) });
  const qc = useQueryClient();
  const nav = useNavigate();
  const [error, setError] = useState<unknown>(null);
  const [equipping, setEquipping] = useState<string | null>(null);
  const [levelUp, setLevelUp] = useState(false);
  const [editing, setEditing] = useState(false);

  if (q.isLoading) return <Spinner className="mx-auto size-8" />;
  if (q.error || !q.data) return <ErrorText error={q.error ?? "Character not found."} />;
  const { character: c, stats } = q.data;
  const cls = CLASSES[c.classId];
  const nextXp = XP_THRESHOLDS[c.level + 1];
  const canRebuild = c.level === 1 && c.xp === 0 && !c.lockedSessionId;

  async function equip(item: ItemInstance, equipped: boolean) {
    setEquipping(item.id);
    setError(null);
    try {
      await post(`/api/characters/${c.id}/equip`, { itemId: item.id, equipped });
      await qc.invalidateQueries({ queryKey: ["character", id] });
    } catch (e) {
      setError(e);
    } finally {
      setEquipping(null);
    }
  }

  async function remove() {
    if (!confirmAction(`Delete ${c.name} forever? Their items and progress will be lost.`)) return;
    try {
      await del(`/api/characters/${c.id}`);
      await qc.invalidateQueries({ queryKey: ["characters"] });
      nav("/characters");
    } catch (e) {
      setError(e);
    }
  }

  return (
    <div className="space-y-6">
      <Card className="p-5">
        <div className="flex flex-wrap items-start gap-5">
          <Portrait url={c.portraitUrl} name={c.name} className="size-24" />
          <div className="min-w-0 flex-1">
            <h1 className="text-3xl">{c.name}</h1>
            <p className="text-ink-300">
              Level {c.level} {ancestryDisplayName(c)} {cls.name}
              {c.pronouns && ` · ${c.pronouns}`}
            </p>
            <div className="mt-3 max-w-md">
              <div className="mb-1 flex justify-between text-xs text-ink-400">
                <span>{c.xp} XP</span>
                <span>{nextXp !== undefined ? `${nextXp} for level ${c.level + 1}` : "Max level"}</span>
              </div>
              <Bar value={c.xp - XP_THRESHOLDS[c.level]} max={nextXp !== undefined ? nextXp - XP_THRESHOLDS[c.level] : 1} tone="gold" />
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Badge tone="gold">{c.gold} gp</Badge>
              {c.lockedSessionId && <Badge tone="green">In a live session</Badge>}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {c.pendingLevelUps > 0 && (
              <Button variant="primary" className="animate-glow" onClick={() => setLevelUp(true)}>
                Level up!
              </Button>
            )}
            <Button onClick={() => setEditing(true)}>Edit story</Button>
            {canRebuild && (
              <Link to={`/characters/${c.id}/rebuild`}>
                <Button>Rebuild</Button>
              </Link>
            )}
            <Button onClick={() => downloadJson(`/api/characters/${c.id}/export`, `${c.name}.character.json`).catch(setError)}>Export</Button>
            <Button variant="danger" onClick={remove}>
              Delete
            </Button>
          </div>
        </div>
      </Card>
      <ErrorText error={error} />

      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <Card className="p-5">
          <StatBlock character={c} stats={stats} />
        </Card>
        <div className="space-y-6">
          <Card className="p-5">
            <h2 className="mb-2 text-xl">Inventory</h2>
            <InventoryList items={c.inventory} onEquip={equip} busyId={equipping} />
          </Card>
          <Card className="space-y-3 p-5 text-sm">
            <h2 className="text-xl">Story</h2>
            {(
              [
                ["Appearance", c.appearance],
                ["Personality", c.personality],
                ["Ideals", c.ideals],
                ["Flaws", c.flaws],
                ["Backstory", c.backstory],
              ] as const
            ).map(([label, text]) =>
              text ? (
                <div key={label}>
                  <div className="text-xs font-semibold uppercase tracking-wider text-ink-400">{label}</div>
                  <p className="whitespace-pre-wrap text-ink-200">{text}</p>
                </div>
              ) : null,
            )}
            {!c.appearance && !c.personality && !c.backstory && <p className="text-ink-400">No story written yet.</p>}
          </Card>
        </div>
      </div>

      <LevelUpModal character={c} open={levelUp} onClose={() => setLevelUp(false)} />
      <ProfileEditor character={c} open={editing} onClose={() => setEditing(false)} />
    </div>
  );
}

function ProfileEditor({ character: c, open, onClose }: { character: OwnedCharacter; open: boolean; onClose: () => void }) {
  const [form, setForm] = useState({ name: c.name, pronouns: c.pronouns, portraitUrl: c.portraitUrl, appearance: c.appearance, personality: c.personality, ideals: c.ideals, flaws: c.flaws, backstory: c.backstory });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));
  async function save() {
    setBusy(true);
    setError(null);
    try {
      await patch(`/api/characters/${c.id}`, form);
      await qc.invalidateQueries({ queryKey: ["character", c.id] });
      await qc.invalidateQueries({ queryKey: ["characters"] });
      onClose();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open={open} onClose={onClose} title="Edit story & appearance" wide>
      <p className="mb-4 text-sm text-ink-400">You can change these any time. Stats can only be rebuilt before the character's first adventure.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name">
          <Input value={form.name} onChange={set("name")} maxLength={60} />
        </Field>
        <Field label="Pronouns">
          <Input value={form.pronouns} onChange={set("pronouns")} maxLength={30} />
        </Field>
        <Field label="Portrait URL" className="sm:col-span-2">
          <Input
            value={form.portraitUrl.startsWith("data:") ? "" : form.portraitUrl}
            placeholder={form.portraitUrl.startsWith("data:") ? "Using an uploaded image. Paste a URL to replace it." : "https://…"}
            onChange={set("portraitUrl")}
          />
        </Field>
        <Field label="Appearance" className="sm:col-span-2">
          <Textarea value={form.appearance} onChange={set("appearance")} maxLength={1000} />
        </Field>
        <Field label="Personality">
          <Textarea value={form.personality} onChange={set("personality")} maxLength={1000} />
        </Field>
        <Field label="Ideals">
          <Textarea value={form.ideals} onChange={set("ideals")} maxLength={500} />
        </Field>
        <Field label="Flaws">
          <Textarea value={form.flaws} onChange={set("flaws")} maxLength={500} />
        </Field>
        <Field label="Backstory" className="sm:col-span-2">
          <Textarea value={form.backstory} onChange={set("backstory")} maxLength={4000} className="min-h-32" />
        </Field>
      </div>
      <div className="mt-3">
        <ErrorText error={error} />
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="primary" busy={busy} onClick={save}>
          Save
        </Button>
      </div>
    </Modal>
  );
}
