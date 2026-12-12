import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CLASSES, ITEM_CATALOG, ancestryDisplayName } from "@dm/shared";
import { get, post } from "../lib/api";
import type { PartyMember } from "../lib/types";
import { Badge, Bar, Button, ErrorText, Field, Input, Portrait, Select, Textarea, cx, confirmAction } from "../components/ui";
import { Markdown } from "../components/Markdown";
import { usePlay } from "./store";

export function PartyPanel({ onOpen }: { onOpen: (p: PartyMember) => void }) {
  const party = usePlay((s) => s.state?.party ?? []);
  const members = usePlay((s) => s.state?.members ?? []);
  const scene = usePlay((s) => s.state?.live.scene);
  const combat = usePlay((s) => s.state?.live.combat);
  const gmOnly = members.filter((m) => !m.characterId);
  return (
    <div className="space-y-4">
      {scene && (scene.location || scene.description) && (
        <div className="rounded-lg bg-ink-800 p-3 text-sm">
          <div className="text-xs font-semibold uppercase tracking-wider text-ink-400">
            {scene.location || "Somewhere"}
            {scene.timeOfDay && ` · ${scene.timeOfDay}`}
          </div>
          {scene.description && <p className="mt-1 font-serif text-ink-200">{scene.description}</p>}
        </div>
      )}
      <ul className="space-y-2">
        {party.map((p) => (
          <li key={p.character.id}>
            <button onClick={() => onOpen(p)} className="w-full rounded-lg border border-ink-700 bg-ink-850 p-2.5 text-left transition-colors hover:border-ink-500">
              <div className="flex items-center gap-2.5">
                <div className="relative">
                  <Portrait url={p.character.portraitUrl} name={p.character.name} className="size-10" />
                  <span className={cx("absolute -right-0.5 -bottom-0.5 size-3 rounded-full border-2 border-ink-850", p.connected ? "bg-moss-500" : "bg-ink-500")} title={p.connected ? "Online" : "Away"} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium text-parchment">{p.character.name}</span>
                    <span className="text-xs tabular-nums text-ink-300">
                      {p.character.hp}/{p.stats.maxHp} HP
                    </span>
                  </div>
                  <div className="truncate text-xs text-ink-400">
                    Lv {p.character.level} {ancestryDisplayName(p.character)} {CLASSES[p.character.classId].name} · {p.playerName}
                  </div>
                </div>
              </div>
              <Bar value={p.character.hp} max={p.stats.maxHp} className="mt-2" />
              <div className="mt-1.5 flex flex-wrap gap-1">
                <Badge tone="purple">
                  Focus {p.character.focus}/{p.stats.maxFocus}
                </Badge>
                <Badge>Def {p.stats.defense}</Badge>
                {p.character.conditions.map((c) => (
                  <Badge key={c.name} tone="red">
                    {c.name}
                  </Badge>
                ))}
                {p.character.pendingLevelUps > 0 && <Badge tone="gold">Level up!</Badge>}
              </div>
            </button>
          </li>
        ))}
      </ul>
      {combat?.active && combat.monsters.length > 0 && (
        <div>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-blood-400">Foes</h3>
          <ul className="space-y-1.5">
            {combat.monsters.map((m) => (
              <li key={m.id} className={cx("rounded-lg bg-ink-850 px-3 py-2 text-sm", m.defeated && "opacity-40")}>
                <div className="flex justify-between">
                  <span className={m.defeated ? "line-through" : ""}>{m.name}</span>
                  <span className="text-xs text-ink-400">
                    {m.defeated ? "defeated" : `${m.hp}/${m.maxHp} HP · Def ${m.defense}`}
                  </span>
                </div>
                {!m.defeated && <Bar value={m.hp} max={m.maxHp} className="mt-1 h-1.5" />}
              </li>
            ))}
          </ul>
        </div>
      )}
      {gmOnly.length > 0 && <p className="text-xs text-ink-500">Also here: {gmOnly.map((m) => `${m.displayName}${m.role === "host" ? " (host)" : ""}`).join(", ")}</p>}
    </div>
  );
}

export function JournalPanel({ campaignId }: { campaignId: string }) {
  const turn = usePlay((s) => s.state?.live.turn);
  const q = useQuery({ queryKey: ["story", campaignId, turn], queryFn: () => get<{ markdown: string; audience: string }>(`/api/campaigns/${campaignId}/story`) });
  if (!q.data) return null;
  return (
    <div>
      {q.data.audience === "gm" && <p className="mb-3 rounded bg-arcane-500/10 px-2 py-1 text-xs text-arcane-400">GM view: includes secrets the players can't see.</p>}
      <Markdown className="text-sm">{q.data.markdown}</Markdown>
    </div>
  );
}

export function HostPanel({ sessionId }: { sessionId: string }) {
  const state = usePlay((s) => s.state);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState("");
  if (!state) return null;
  const { live, session } = state;

  async function act(name: string, fn: () => Promise<unknown>) {
    setBusy(name);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  }

  const gmBusy = live.gmStatus === "thinking" || live.gmStatus === "waiting_roll" || live.gmStatus === "verifying";

  return (
    <div className="space-y-5">
      {live.flaggedTurn && (
        <div className="rounded-lg border border-gold-700 bg-gold-700/15 p-3 text-sm">
          <div className="font-semibold text-gold-300">The continuity checker flagged the last turn</div>
          <ul className="mt-1 list-disc pl-5 text-ink-200">
            {live.flaggedTurn.issues.map((i) => (
              <li key={i}>{i}</li>
            ))}
          </ul>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="sm" onClick={() => act("undo", () => post(`/api/sessions/${sessionId}/undo`))} busy={busy === "undo"}>
              Undo that turn
            </Button>
            <Button size="sm" variant="ghost" onClick={() => act("dismiss", () => post(`/api/sessions/${sessionId}/dismiss-flag`))}>
              It's fine
            </Button>
          </div>
        </div>
      )}
      {live.gmStatus === "error" && live.gmError && (
        <div className="rounded-lg border border-blood-700 bg-blood-700/20 p-3 text-sm text-blood-400">
          The last GM turn failed and was rolled back: {live.gmError}
        </div>
      )}

      <section className="space-y-2">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-400">Session</h3>
        <div className="flex flex-wrap gap-2">
          {session.status === "live" ? (
            <Button size="sm" onClick={() => act("pause", () => post(`/api/sessions/${sessionId}/pause`))} busy={busy === "pause"}>
              Pause
            </Button>
          ) : session.status !== "ended" ? (
            <Button size="sm" variant="primary" onClick={() => act("start", () => post(`/api/sessions/${sessionId}/start`))} busy={busy === "start"}>
              {session.status === "lobby" ? "Begin" : "Resume"}
            </Button>
          ) : null}
          {session.status === "live" && (
            <Button size="sm" onClick={() => act("resolve", () => post(`/api/sessions/${sessionId}/resolve`))} busy={busy === "resolve"} disabled={gmBusy} title="Resolve now with whatever actions are written">
              GM, go now
            </Button>
          )}
          <Button size="sm" onClick={() => confirmAction("Rewind the last GM turn? HP, items, XP and the story go back to before it.") && act("undo", () => post(`/api/sessions/${sessionId}/undo`))} busy={busy === "undo"} disabled={gmBusy}>
            Undo last turn
          </Button>
          {session.status !== "ended" && session.status !== "lobby" && (
            <Button
              size="sm"
              variant="danger"
              onClick={() => confirmAction("End this session? The GM writes a recap, XP and loot are final, and the next session continues from here.") && act("end", () => post(`/api/sessions/${sessionId}/end`))}
              busy={busy === "end"}
            >
              End session
            </Button>
          )}
        </div>
      </section>

      {session.status === "live" && (
        <section className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-400">"That's wrong"</h3>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} placeholder="Tell the GM what to fix, e.g. 'Maren is dead, she can't be at the gate.'" className="min-h-16 text-sm" />
          <Button
            size="sm"
            disabled={!note.trim() || gmBusy}
            busy={busy === "correct"}
            onClick={() =>
              act("correct", async () => {
                await post(`/api/sessions/${sessionId}/correction`, { note });
                setNote("");
              })
            }
          >
            Send correction
          </Button>
        </section>
      )}

      <CharacterEditor sessionId={sessionId} />
      <ErrorText error={error} />
    </div>
  );
}

function CharacterEditor({ sessionId }: { sessionId: string }) {
  const party = usePlay((s) => s.state?.party ?? []);
  const [characterId, setCharacterId] = useState("");
  const [hp, setHp] = useState("");
  const [gold, setGold] = useState("");
  const [xp, setXp] = useState("");
  const [item, setItem] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [done, setDone] = useState<string | null>(null);
  const p = party.find((x) => x.character.id === characterId);

  async function apply(body: Record<string, unknown>) {
    setError(null);
    setDone(null);
    try {
      await post(`/api/sessions/${sessionId}/host/character`, { characterId, reason: reason || "Host adjustment", ...body });
      setDone("Done.");
      setHp("");
      setGold("");
      setXp("");
      setItem("");
    } catch (e) {
      setError(e);
    }
  }

  return (
    <section className="space-y-2">
      <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-400">Adjust a character</h3>
      <Select value={characterId} onChange={(e) => setCharacterId(e.target.value)}>
        <option value="">Choose…</option>
        {party.map((x) => (
          <option key={x.character.id} value={x.character.id}>
            {x.character.name}
          </option>
        ))}
      </Select>
      {p && (
        <div className="space-y-2 rounded-lg bg-ink-850 p-3">
          <div className="grid grid-cols-[1fr_auto] items-end gap-2">
            <Field label={`HP (now ${p.character.hp}/${p.stats.maxHp})`}>
              <Input type="number" min={0} max={p.stats.maxHp} value={hp} onChange={(e) => setHp(e.target.value)} />
            </Field>
            <Button size="sm" disabled={hp === ""} onClick={() => apply({ hp: Number(hp) })}>
              Set
            </Button>
            <Field label={`Gold ± (now ${p.character.gold})`}>
              <Input type="number" value={gold} onChange={(e) => setGold(e.target.value)} />
            </Field>
            <Button size="sm" disabled={!gold || Number(gold) === 0} onClick={() => apply({ goldDelta: Number(gold) })}>
              Apply
            </Button>
            <Field label="Award XP">
              <Input type="number" min={1} value={xp} onChange={(e) => setXp(e.target.value)} />
            </Field>
            <Button size="sm" disabled={!xp || Number(xp) < 1} onClick={() => apply({ xpDelta: Number(xp) })}>
              Award
            </Button>
            <Field label="Give a catalog item">
              <Select value={item} onChange={(e) => setItem(e.target.value)}>
                <option value="">Choose…</option>
                {Object.entries(ITEM_CATALOG).map(([id, i]) => (
                  <option key={id} value={id}>
                    {i.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Button size="sm" disabled={!item} onClick={() => apply({ addCatalogItem: item })}>
              Give
            </Button>
          </div>
          {p.character.inventory.length > 0 && (
            <details className="text-sm">
              <summary className="cursor-pointer text-ink-300">Remove an item</summary>
              <ul className="mt-1 space-y-1">
                {p.character.inventory.map((i) => (
                  <li key={i.id} className="flex items-center justify-between gap-2">
                    <span className="truncate">{i.name}</span>
                    <button className="text-xs text-blood-400 hover:underline" onClick={() => confirmAction(`Take ${i.name} from ${p.character.name}?`) && apply({ removeItemId: i.id })}>
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          )}
          <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (shown in the log)" maxLength={200} />
          {done && <p className="text-xs text-moss-400">{done}</p>}
          <ErrorText error={error} />
        </div>
      )}
    </section>
  );
}
