import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router-dom";
import { CLASSES, formatJoinCode, type CampaignSettings, type ClassId } from "@dm/shared";
import { del, downloadJson, errorText, get, patch, post, put } from "../lib/api";
import type { CampaignDetail, OwnedCharacter, SessionSummary } from "../lib/types";
import { Badge, Button, Card, Empty, ErrorText, Field, Input, Modal, Portrait, Select, Spinner, Tabs, Textarea, confirmAction } from "../components/ui";
import { Markdown } from "../components/Markdown";
import { CampaignSettingsForm } from "../components/CampaignSettingsForm";
import { SessionStatusBadge } from "./Campaigns";

type Tab = "overview" | "story" | "ledger" | "adventure" | "settings";

export default function CampaignDetailPage() {
  const { id } = useParams();
  const [tab, setTab] = useState<Tab>("overview");
  const q = useQuery({
    queryKey: ["campaign", id],
    queryFn: () => get<CampaignDetail>(`/api/campaigns/${id}`),
    refetchInterval: (query) => (query.state.data?.campaign.bibleStatus === "generating" ? 3000 : 15000),
  });
  if (q.isLoading) return <Spinner className="mx-auto size-8" />;
  if (q.error || !q.data) return <ErrorText error={q.error ?? "Campaign not found."} />;
  const d = q.data;
  const pending = d.members.find((m) => m.userId === d.me.userId)?.status === "pending";

  const tabs: { id: Tab; label: string }[] = [
    { id: "overview", label: "Overview" },
    { id: "story", label: d.isHost ? "Story (GM)" : "Journal" },
    ...(d.isHost
      ? ([
          { id: "ledger", label: "Canon ledger" },
          { id: "adventure", label: "Secret adventure" },
          { id: "settings", label: "Settings" },
        ] as { id: Tab; label: string }[])
      : []),
  ];

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl">{d.campaign.name}</h1>
          <p className="mt-1 text-ink-300">
            {d.campaign.settings.genre}
            {d.campaign.settings.tone && ` · ${d.campaign.settings.tone}`} · {d.isHost ? "You're the host" : "You're a player"}
          </p>
        </div>
        <SessionLauncher d={d} />
      </div>
      {pending ? (
        <Card className="p-6 text-center">
          <p className="font-serif text-lg text-parchment">Waiting for the host to let you in.</p>
          <p className="mt-1 text-sm text-ink-300">This page refreshes on its own.</p>
        </Card>
      ) : (
        <>
          <Tabs tabs={tabs} value={tab} onChange={setTab} className="mb-6" />
          {tab === "overview" && <Overview d={d} />}
          {tab === "story" && <StoryTab d={d} />}
          {tab === "ledger" && d.isHost && <LedgerTab campaignId={d.campaign.id} />}
          {tab === "adventure" && d.isHost && <AdventureTab d={d} />}
          {tab === "settings" && d.isHost && <SettingsTab d={d} />}
        </>
      )}
    </div>
  );
}

function SessionLauncher({ d }: { d: CampaignDetail }) {
  const nav = useNavigate();
  const qc = useQueryClient();
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const open = d.openSession;
  const myMember = d.members.find((m) => m.userId === d.me.userId);
  if (myMember?.status === "pending") return null;

  async function newSession() {
    setBusy(true);
    setError(null);
    try {
      const r = await post<{ session: { id: string } }>(`/api/campaigns/${d.campaign.id}/sessions`);
      await qc.invalidateQueries({ queryKey: ["campaign", d.campaign.id] });
      nav(`/play/${r.session.id}`);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col items-end gap-2">
      {open ? (
        <Link to={`/play/${open.id}`}>
          <Button variant="primary" size="lg" className={open.status === "live" ? "animate-glow" : ""}>
            {open.status === "live" ? "Join the live session" : open.status === "paused" ? `Return to session ${open.number}` : `Open session ${open.number} lobby`}
          </Button>
        </Link>
      ) : d.isHost ? (
        <Button variant="primary" size="lg" busy={busy} onClick={newSession} disabled={d.campaign.bibleStatus === "generating"}>
          {d.sessions.length ? `Start session ${d.sessions.length + 1}` : "Start the first session"}
        </Button>
      ) : (
        <span className="text-sm text-ink-400">Waiting for the host to open a session.</span>
      )}
      {error ? <span className="max-w-xs text-right text-sm text-blood-400">{errorText(error)}</span> : null}
    </div>
  );
}

function Overview({ d }: { d: CampaignDetail }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const [error, setError] = useState<unknown>(null);
  const [viewing, setViewing] = useState<SessionSummary | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["campaign", d.campaign.id] });
  const chars = useQuery({ queryKey: ["characters"], queryFn: () => get<{ characters: OwnedCharacter[] }>("/api/characters") });
  const me = d.members.find((m) => m.userId === d.me.userId);

  async function act(fn: () => Promise<unknown>) {
    setError(null);
    try {
      await fn();
      await refresh();
    } catch (e) {
      setError(e);
    }
  }

  const settings = d.campaign.settings;
  const eligible = chars.data?.characters.filter((c) => c.level >= settings.minLevel && c.level <= settings.maxLevel) ?? [];

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
      <div className="space-y-6">
        {d.campaign.bibleStatus === "generating" && (
          <Card className="flex items-center gap-3 p-4 text-arcane-400">
            <Spinner /> The Game Master is writing your adventure. This usually takes under a minute.
          </Card>
        )}
        {d.campaign.bibleStatus === "error" && (
          <Card className="p-4">
            <p className="text-blood-400">The adventure couldn't be generated: {d.campaign.bibleError}</p>
            {d.isHost && <p className="mt-1 text-sm text-ink-300">Check the AI in Settings, then try again from the Secret adventure tab.</p>}
          </Card>
        )}
        <section>
          <h2 className="mb-3 text-xl">Sessions</h2>
          {d.sessions.length === 0 ? (
            <Empty title="No sessions yet">{d.isHost ? "Start the first session when your players have joined." : "The host hasn't started a session yet."}</Empty>
          ) : (
            <div className="space-y-2">
              {[...d.sessions].reverse().map((s) => (
                <Card key={s.id} className="p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-serif text-lg text-parchment">Session {s.number}</span>
                      <SessionStatusBadge status={s.status} />
                    </div>
                    <div className="flex gap-2">
                      {s.status !== "ended" && (
                        <Button size="sm" variant="primary" onClick={() => nav(`/play/${s.id}`)}>
                          Open
                        </Button>
                      )}
                      <Button size="sm" onClick={() => setViewing(s)}>
                        Session log
                      </Button>
                      {d.isHost && s.status !== "live" && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => confirmAction(`Delete session ${s.number} and its transcript? Character progress is kept.`) && act(() => del(`/api/sessions/${s.id}`))}
                        >
                          Delete
                        </Button>
                      )}
                    </div>
                  </div>
                  {s.recap && <p className="mt-2 line-clamp-3 font-serif text-ink-200">{s.recap}</p>}
                </Card>
              ))}
            </div>
          )}
        </section>
        <ErrorText error={error} />
      </div>

      <div className="space-y-6">
        {d.isHost && <JoinCodeCard d={d} onChange={refresh} />}

        <Card className="p-4">
          <h2 className="mb-3 text-lg">Your character here</h2>
          {me?.character ? (
            <div className="flex items-center gap-3">
              <Portrait url={me.character.portraitUrl} name={me.character.name} />
              <div className="flex-1">
                <Link to={`/characters/${me.character.id}`} className="font-medium text-parchment hover:underline">
                  {me.character.name}
                </Link>
                <div className="text-sm text-ink-300">
                  Lv {me.character.level} {CLASSES[me.character.classId as ClassId]?.name}
                </div>
              </div>
            </div>
          ) : (
            <p className="text-sm text-ink-400">{d.isHost ? "Hosts can run the game without a character, or play one too." : "No character chosen."}</p>
          )}
          {d.openSession?.status !== "live" && (
            <Select
              className="mt-3"
              value={me?.characterId ?? ""}
              onChange={(e) => act(() => put(`/api/campaigns/${d.campaign.id}/my-character`, { characterId: e.target.value || null }))}
            >
              <option value="">{d.isHost ? "No character (GM only)" : "Choose a character…"}</option>
              {eligible.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} (Lv {c.level} {CLASSES[c.classId as ClassId]?.name})
                </option>
              ))}
            </Select>
          )}
        </Card>

        <Card className="p-4">
          <h2 className="mb-3 text-lg">Party ({d.members.filter((m) => m.status === "active").length})</h2>
          <ul className="space-y-2">
            {d.members.map((m) => (
              <li key={m.userId} className="flex items-center gap-3">
                <Portrait url={m.character?.portraitUrl} name={m.character?.name ?? m.displayName} className="size-9" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">
                    {m.character?.name ?? <span className="text-ink-400">No character</span>}{" "}
                    {m.role === "host" && <Badge tone="purple">Host</Badge>}
                    {m.status === "pending" && <Badge tone="gold">Wants to join</Badge>}
                  </div>
                  <div className="text-xs text-ink-400">
                    {m.displayName}
                    {m.character && ` · Lv ${m.character.level} ${CLASSES[m.character.classId as ClassId]?.name}`}
                  </div>
                </div>
                {d.isHost && m.userId !== d.me.userId && (
                  <div className="flex gap-1">
                    {m.status === "pending" && (
                      <Button size="sm" variant="primary" onClick={() => act(() => post(`/api/campaigns/${d.campaign.id}/members/${m.userId}`, { action: "approve" }))}>
                        Approve
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => confirmAction(`Remove ${m.displayName} from this campaign?`) && act(() => post(`/api/campaigns/${d.campaign.id}/members/${m.userId}`, { action: "kick" }))}
                    >
                      {m.status === "pending" ? "Deny" : "Kick"}
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </Card>

        {!d.isHost && (
          <Button
            variant="ghost"
            className="w-full"
            onClick={() =>
              confirmAction("Leave this campaign? Your character keeps everything they've earned.") &&
              act(async () => {
                await post(`/api/campaigns/${d.campaign.id}/leave`);
                await qc.invalidateQueries({ queryKey: ["campaigns"] });
                nav("/campaigns");
              })
            }
          >
            Leave campaign
          </Button>
        )}
      </div>
      <SessionLogModal session={viewing} onClose={() => setViewing(null)} />
    </div>
  );
}

function JoinCodeCard({ d, onChange }: { d: CampaignDetail; onChange: () => void }) {
  const [copied, setCopied] = useState(false);
  const code = formatJoinCode(d.campaign.joinCode);
  const link = `${location.origin}/join/${d.campaign.joinCode}`;
  async function copy(text: string) {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }
  return (
    <Card className="p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-lg">Join code</h2>
        {d.campaign.codeLocked && <Badge tone="red">Locked</Badge>}
      </div>
      <button onClick={() => copy(code)} className="mt-2 w-full rounded-lg bg-ink-900 py-3 font-mono text-3xl tracking-[0.25em] text-gold-300 hover:bg-ink-800" title="Copy code">
        {code}
      </button>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button size="sm" onClick={() => copy(link)}>
          {copied ? "Copied!" : "Copy invite link"}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => confirmAction("Make a new code? The old one stops working.") && post(`/api/campaigns/${d.campaign.id}/join-code`, { regenerate: true }).then(onChange)}>
          New code
        </Button>
        <Button size="sm" variant="ghost" onClick={() => post(`/api/campaigns/${d.campaign.id}/join-code`, { locked: !d.campaign.codeLocked }).then(onChange)}>
          {d.campaign.codeLocked ? "Unlock" : "Lock"}
        </Button>
      </div>
    </Card>
  );
}

export function SessionLogModal({ session, onClose }: { session: SessionSummary | null; onClose: () => void }) {
  const q = useQuery({ queryKey: ["session-md", session?.id], queryFn: () => get<{ markdown: string }>(`/api/sessions/${session!.id}/markdown`), enabled: Boolean(session) });
  return (
    <Modal open={Boolean(session)} onClose={onClose} title={session ? `Session ${session.number}` : ""} wide>
      {q.isLoading ? <Spinner /> : q.data ? <Markdown>{q.data.markdown}</Markdown> : <ErrorText error={q.error} />}
    </Modal>
  );
}

function StoryTab({ d }: { d: CampaignDetail }) {
  return (
    <Card className="p-6">
      {d.isHost ? (
        <p className="mb-4 rounded-lg bg-arcane-500/10 px-3 py-2 text-sm text-arcane-400">
          This is the GM's STORY.md, including secrets. The AI must check it before every turn. Players see a spoiler-free journal instead.
          {d.campaign.storyPath && (
            <>
              {" "}
              On disk: <code className="font-mono">{d.campaign.storyPath}</code>
            </>
          )}
        </p>
      ) : (
        <p className="mb-4 text-sm text-ink-400">Your party's journal: everything you've learned so far.</p>
      )}
      <Markdown>{d.story}</Markdown>
    </Card>
  );
}

// ---- Ledger ------------------------------------------------------------------

interface LedgerEntry {
  id: string;
  kind: "npc" | "location" | "faction" | "fact" | "event" | "quest" | "thread";
  name: string;
  data: Record<string, unknown>;
  visibility: "party" | "gm";
  sessionNumber: number | null;
}

const KIND_LABEL: Record<LedgerEntry["kind"], string> = {
  npc: "People",
  location: "Places",
  faction: "Factions",
  fact: "Established facts",
  event: "Timeline",
  quest: "Quests",
  thread: "Open threads",
};

function enumOptions(field: string, kind: LedgerEntry["kind"]): string[] | null {
  if (field === "attitude" && kind === "npc") return ["friendly", "neutral", "wary", "hostile"];
  if (field === "status" && kind === "npc") return ["alive", "dead", "missing", "captured", "departed"];
  if (field === "status" && kind === "quest") return ["active", "completed", "failed"];
  return null;
}

function LedgerTab({ campaignId }: { campaignId: string }) {
  const q = useQuery({ queryKey: ["ledger", campaignId], queryFn: () => get<{ entries: LedgerEntry[] }>(`/api/campaigns/${campaignId}/ledger`) });
  const qc = useQueryClient();
  const [editing, setEditing] = useState<LedgerEntry | "new" | null>(null);
  const [error, setError] = useState<unknown>(null);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["ledger", campaignId] });
    void qc.invalidateQueries({ queryKey: ["campaign", campaignId] });
  };

  async function act(fn: () => Promise<unknown>) {
    setError(null);
    try {
      await fn();
      refresh();
    } catch (e) {
      setError(e);
    }
  }

  const grouped = (Object.keys(KIND_LABEL) as LedgerEntry["kind"][]).map((k) => ({ kind: k, entries: q.data?.entries.filter((e) => e.kind === k) ?? [] }));

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-ink-300">
          The ledger is the single source of truth. STORY.md is rendered from it, and the AI can only add to it through its tools. Fix anything the AI got wrong here, or pin facts it must never
          contradict. <span className="text-ink-400">"Hidden" entries are GM-only.</span>
        </p>
        <Button variant="primary" onClick={() => setEditing("new")}>
          Add entry
        </Button>
      </div>
      <ErrorText error={error} />
      <div className="grid gap-6 md:grid-cols-2">
        {grouped
          .filter((g) => g.entries.length)
          .map((g) => (
            <section key={g.kind}>
              <h3 className="mb-2 text-lg">{KIND_LABEL[g.kind]}</h3>
              <ul className="space-y-2">
                {g.entries.map((e) => (
                  <li key={e.id}>
                    <Card className="p-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-medium text-parchment">{e.name}</span>
                            {e.visibility === "gm" && <Badge tone="purple">Hidden</Badge>}
                            {typeof e.data.status === "string" && <Badge>{e.data.status}</Badge>}
                            {e.kind === "npc" && e.data.met === false && <Badge tone="gold">Not met yet</Badge>}
                          </div>
                          <p className="mt-0.5 text-sm text-ink-300">{String(e.data.description ?? e.data.fact ?? e.data.summary ?? e.data.objective ?? e.data.text ?? e.data.goal ?? "")}</p>
                        </div>
                        <div className="flex shrink-0 gap-1">
                          <Button size="sm" variant="ghost" onClick={() => setEditing(e)}>
                            Edit
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => confirmAction(`Delete "${e.name}" from the canon?`) && act(() => del(`/api/campaigns/${campaignId}/ledger/${e.id}`))}>
                            ✕
                          </Button>
                        </div>
                      </div>
                    </Card>
                  </li>
                ))}
              </ul>
            </section>
          ))}
      </div>
      {q.data?.entries.length === 0 && <Empty title="The ledger is empty">It fills up as you play.</Empty>}
      {editing && (
        <LedgerEditor
          entry={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSave={async (body, entry) => {
            if (entry) await patch(`/api/campaigns/${campaignId}/ledger/${entry.id}`, body);
            else await post(`/api/campaigns/${campaignId}/ledger`, body);
            refresh();
          }}
        />
      )}
    </div>
  );
}

const NEW_FIELDS: Record<LedgerEntry["kind"], Record<string, unknown>> = {
  npc: { role: "", description: "", attitude: "neutral", voice: "", secret: "", location: "", status: "alive", met: true },
  location: { description: "", region: "", secrets: "", visited: false },
  faction: { goal: "", attitude: "" },
  fact: { fact: "" },
  event: { summary: "" },
  quest: { status: "active", description: "", objective: "" },
  thread: { text: "", resolved: false },
};

function LedgerEditor({ entry, onClose, onSave }: { entry: LedgerEntry | null; onClose: () => void; onSave: (body: any, entry: LedgerEntry | null) => Promise<void> }) {
  const [kind, setKind] = useState<LedgerEntry["kind"]>(entry?.kind ?? "fact");
  const [name, setName] = useState(entry?.name ?? "");
  const [visibility, setVisibility] = useState<"party" | "gm">(entry?.visibility ?? "party");
  const [data, setData] = useState<Record<string, unknown>>(entry?.data ?? NEW_FIELDS.fact);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!entry) setData(NEW_FIELDS[kind]);
  }, [kind, entry]);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const editable = Object.fromEntries(Object.entries(data).filter(([, v]) => typeof v === "string" || typeof v === "boolean"));
      await onSave(entry ? { name, visibility, data: editable } : { kind, name, visibility, data: editable }, entry);
      onClose();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={entry ? `Edit ${entry.name}` : "Add to the canon"}>
      <div className="space-y-3">
        {!entry && (
          <Field label="Type">
            <Select value={kind} onChange={(e) => setKind(e.target.value as LedgerEntry["kind"])}>
              {(Object.keys(KIND_LABEL) as LedgerEntry["kind"][]).map((k) => (
                <option key={k} value={k}>
                  {KIND_LABEL[k]}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Name" hint={kind === "fact" ? "A short label, e.g. 'The bridge is out'." : undefined}>
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} />
        </Field>
        {Object.entries(data).map(([k, v]) => {
          const label = k.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase());
          if (typeof v === "boolean")
            return (
              <label key={k} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={v} onChange={(e) => setData({ ...data, [k]: e.target.checked })} /> {label}
              </label>
            );
          if (typeof v !== "string") return null;
          const options = enumOptions(k, entry?.kind ?? kind);
          if (options)
            return (
              <Field key={k} label={label}>
                <Select value={v} onChange={(e) => setData({ ...data, [k]: e.target.value })}>
                  {options.map((o) => (
                    <option key={o}>{o}</option>
                  ))}
                </Select>
              </Field>
            );
          return (
            <Field key={k} label={label}>
              {v.length > 60 || ["description", "fact", "summary", "secret", "secrets", "text"].includes(k) ? (
                <Textarea value={v} onChange={(e) => setData({ ...data, [k]: e.target.value })} />
              ) : (
                <Input value={v} onChange={(e) => setData({ ...data, [k]: e.target.value })} />
              )}
            </Field>
          );
        })}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={visibility === "gm"} onChange={(e) => setVisibility(e.target.checked ? "gm" : "party")} /> Hidden from players (GM only)
        </label>
        <ErrorText error={error} />
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" busy={busy} disabled={!name.trim()} onClick={save}>
            Save
          </Button>
        </div>
      </div>
    </Modal>
  );
}

// ---- Adventure bible -----------------------------------------------------------

function AdventureTab({ d }: { d: CampaignDetail }) {
  const qc = useQueryClient();
  const [error, setError] = useState<unknown>(null);
  const b = d.campaign.bible;
  const played = d.sessions.some((s) => s.status !== "lobby");

  async function regenerate() {
    if (!confirmAction("Throw away this adventure and have the AI write a new one?")) return;
    setError(null);
    try {
      await post(`/api/campaigns/${d.campaign.id}/regenerate-adventure`);
      await qc.invalidateQueries({ queryKey: ["campaign", d.campaign.id] });
    } catch (e) {
      setError(e);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-arcane-400">Spoilers! Players never see this. The AI updates it after each session as the party changes the story.</p>
        {!played && (
          <Button onClick={regenerate} disabled={d.campaign.bibleStatus === "generating"}>
            {b ? "Write a different adventure" : "Write the adventure"}
          </Button>
        )}
      </div>
      <ErrorText error={error} />
      {d.campaign.bibleStatus === "generating" && (
        <Card className="flex items-center gap-3 p-4 text-arcane-400">
          <Spinner /> Writing…
        </Card>
      )}
      {!b && d.campaign.bibleStatus !== "generating" && <Empty title="No adventure yet">The GM will improvise, or you can have the AI write one.</Empty>}
      {b && (
        <Card className="space-y-6 p-6">
          <div>
            <h2 className="text-2xl">{b.title}</h2>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {b.archetypes.map((a) => (
                <Badge key={a} tone="purple">
                  {a}
                </Badge>
              ))}
            </div>
          </div>
          <Block title="Premise">{b.premise}</Block>
          <Block title="Hook">{b.hook}</Block>
          <Block title="Twist">{b.twist}</Block>
          <section>
            <h3 className="mb-2 text-lg text-gold-300">Acts</h3>
            <div className="space-y-3">
              {b.acts.map((a) => (
                <div key={a.number} className="rounded-lg bg-ink-800 p-3">
                  <div className="flex items-center gap-2">
                    <span className="font-serif text-parchment">
                      {a.number}. {a.title}
                    </span>
                    <Badge tone={a.status === "active" ? "green" : a.status === "complete" ? "neutral" : "blue"}>{a.status}</Badge>
                  </div>
                  <p className="mt-1 text-sm text-ink-200">{a.summary}</p>
                  {a.clues.length > 0 && <p className="mt-1 text-xs text-ink-400">Clues: {a.clues.join(" · ")}</p>}
                </div>
              ))}
            </div>
          </section>
          <section>
            <h3 className="mb-2 text-lg text-gold-300">Villain: {b.villain.name}</h3>
            <p className="text-sm text-ink-200">{b.villain.plan}</p>
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
              {b.villain.timeline.map((t, i) => (
                <li key={i} className={t.happened ? "text-ink-400 line-through" : "text-ink-200"}>
                  {t.step}
                </li>
              ))}
            </ol>
          </section>
          <section>
            <h3 className="mb-2 text-lg text-gold-300">People</h3>
            <div className="grid gap-2 sm:grid-cols-2">
              {b.npcs.map((n) => (
                <div key={n.name} className="rounded-lg bg-ink-800 p-3 text-sm">
                  <div className="font-medium text-parchment">
                    {n.name} <span className="text-ink-400">· {n.role}</span>
                  </div>
                  <p className="text-ink-300">{n.description}</p>
                  <p className="mt-1 text-xs text-arcane-400">Secret: {n.secret}</p>
                </div>
              ))}
            </div>
          </section>
          <section>
            <h3 className="mb-2 text-lg text-gold-300">Possible endings</h3>
            <ul className="space-y-1 text-sm">
              {b.endings.map((e) => (
                <li key={e.name}>
                  <span className="text-parchment">{e.name}:</span> <span className="text-ink-300">{e.condition}</span>
                </li>
              ))}
            </ul>
          </section>
          {b.directorNotes.length > 0 && (
            <section>
              <h3 className="mb-2 text-lg text-gold-300">Director's notes</h3>
              <ul className="list-disc space-y-1 pl-5 text-sm text-ink-300">
                {b.directorNotes.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
            </section>
          )}
        </Card>
      )}
    </div>
  );
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h3 className="mb-1 text-lg text-gold-300">{title}</h3>
      <p className="font-serif text-ink-200">{children}</p>
    </section>
  );
}

// ---- Settings --------------------------------------------------------------------

function SettingsTab({ d }: { d: CampaignDetail }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const [name, setName] = useState(d.campaign.name);
  const [settings, setSettings] = useState<CampaignSettings>(d.campaign.settings);
  const [hostNotes, setHostNotes] = useState(d.campaign.hostNotes);
  const [error, setError] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await patch(`/api/campaigns/${d.campaign.id}`, { name, settings, hostNotes });
      await qc.invalidateQueries({ queryKey: ["campaign", d.campaign.id] });
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!confirmAction(`Delete "${d.campaign.name}" and all its sessions? Characters keep their items and XP. This can't be undone.`)) return;
    try {
      await del(`/api/campaigns/${d.campaign.id}`);
      await qc.invalidateQueries({ queryKey: ["campaigns"] });
      nav("/campaigns");
    } catch (e) {
      setError(e);
    }
  }

  return (
    <div className="space-y-6">
      <Card className="space-y-8 p-6">
        <Field label="Campaign name">
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
        </Field>
        <Field label="Host notes" hint="Written into STORY.md under Host Notes. The AI reads these every turn, so it's a good place for house rules or reminders.">
          <Textarea value={hostNotes} onChange={(e) => setHostNotes(e.target.value)} maxLength={10000} className="min-h-28" />
        </Field>
        <CampaignSettingsForm value={settings} onChange={setSettings} />
        <ErrorText error={error} />
        <div className="flex items-center justify-end gap-3">
          {saved && <span className="text-sm text-moss-400">Saved</span>}
          <Button variant="primary" busy={busy} onClick={save}>
            Save settings
          </Button>
        </div>
      </Card>
      <Card className="flex flex-wrap items-center justify-between gap-3 p-6">
        <div>
          <h3 className="text-lg">Backup & move</h3>
          <p className="text-sm text-ink-400">Export the whole campaign (story, ledger, sessions) as a file. Import it on another server to move between your computer and the cloud.</p>
        </div>
        <div className="flex gap-2">
          <Button onClick={() => downloadJson(`/api/campaigns/${d.campaign.id}/export`, "campaign.json").catch(setError)}>Export campaign</Button>
          <Button variant="danger" onClick={remove}>
            Delete campaign
          </Button>
        </div>
      </Card>
    </div>
  );
}
