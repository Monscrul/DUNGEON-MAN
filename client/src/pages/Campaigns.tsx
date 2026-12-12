import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { get, pickJsonFile, post } from "../lib/api";
import type { CampaignListItem, SessionStatus } from "../lib/types";
import { Badge, Button, Card, Empty, ErrorText, PageHeader } from "../components/ui";

export function SessionStatusBadge({ status }: { status: SessionStatus }) {
  if (status === "live") return <Badge tone="green">● Live</Badge>;
  if (status === "paused") return <Badge tone="gold">Paused</Badge>;
  if (status === "lobby") return <Badge tone="blue">Lobby</Badge>;
  return <Badge>Ended</Badge>;
}

export function CampaignsPage() {
  const q = useQuery({ queryKey: ["campaigns"], queryFn: () => get<{ campaigns: CampaignListItem[] }>("/api/campaigns"), refetchInterval: 15_000 });
  const qc = useQueryClient();
  const nav = useNavigate();
  const [error, setError] = useState<unknown>(null);

  async function importCampaign() {
    setError(null);
    try {
      const file = await pickJsonFile();
      if (!file) return;
      const r = await post<{ id: string }>("/api/campaigns/import", file);
      await qc.invalidateQueries({ queryKey: ["campaigns"] });
      nav(`/campaigns/${r.id}`);
    } catch (e) {
      setError(e);
    }
  }

  return (
    <div>
      <PageHeader
        title="Campaigns"
        subtitle="Every campaign is a saved world. Pause any time and pick up where you left off."
        actions={
          <>
            <Button onClick={importCampaign}>Import</Button>
            <Link to="/join">
              <Button>Join with code</Button>
            </Link>
            <Link to="/campaigns/new">
              <Button variant="primary">New campaign</Button>
            </Link>
          </>
        }
      />
      <ErrorText error={error} />
      {q.data && q.data.campaigns.length === 0 && (
        <Empty title="No campaigns yet">Host a new one, or join a friend's with their code.</Empty>
      )}
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        {q.data?.campaigns.map((c) => (
          <Link key={c.id} to={`/campaigns/${c.id}`}>
            <Card className="h-full p-5 transition-colors hover:border-gold-700">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="font-serif text-xl text-parchment">{c.name}</div>
                  <div className="mt-0.5 text-sm text-ink-300">
                    {c.genre} · {c.memberCount} {c.memberCount === 1 ? "member" : "members"}
                  </div>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <Badge tone={c.role === "host" ? "purple" : "neutral"}>{c.role === "host" ? "Host" : "Player"}</Badge>
                  {c.status === "pending" && <Badge tone="gold">Awaiting approval</Badge>}
                </div>
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-2 text-sm text-ink-300">
                {c.openSession ? (
                  <>
                    <SessionStatusBadge status={c.openSession.status} /> Session {c.openSession.number}
                  </>
                ) : (
                  <span>No session open</span>
                )}
                {c.bibleStatus === "generating" && <Badge tone="purple">Writing adventure…</Badge>}
                {c.character && <span className="ml-auto">Playing {c.character.name} (Lv {c.character.level})</span>}
              </div>
            </Card>
          </Link>
        ))}
      </div>
    </div>
  );
}
