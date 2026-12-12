import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { CLASSES, type ClassId } from "@dm/shared";
import { get } from "../lib/api";
import { useMe } from "../lib/auth";
import type { CampaignListItem, OwnedCharacter } from "../lib/types";
import { Badge, Card, Portrait } from "../components/ui";
import { SessionStatusBadge } from "./Campaigns";

export function DashboardPage() {
  const { me } = useMe();
  const chars = useQuery({ queryKey: ["characters"], queryFn: () => get<{ characters: OwnedCharacter[] }>("/api/characters") });
  const camps = useQuery({ queryKey: ["campaigns"], queryFn: () => get<{ campaigns: CampaignListItem[] }>("/api/campaigns"), refetchInterval: 15_000 });
  const live = camps.data?.campaigns.filter((c) => c.openSession && c.openSession.status !== "lobby") ?? [];

  return (
    <div className="space-y-10">
      <section>
        <h1 className="text-3xl">Welcome back, {me?.displayName}.</h1>
        <p className="mt-1 text-ink-300">Pick up a game, build a hero, or start a new adventure.</p>
      </section>

      {live.length > 0 && (
        <section>
          <h2 className="mb-3 text-lg">Games in progress</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {live.map((c) => (
              <Link key={c.id} to={`/play/${c.openSession!.id}`}>
                <Card className="flex items-center justify-between gap-3 p-4 transition-colors hover:border-gold-700">
                  <div>
                    <div className="font-serif text-lg text-parchment">{c.name}</div>
                    <div className="text-sm text-ink-300">
                      Session {c.openSession!.number}
                      {c.character && ` · playing ${c.character.name}`}
                    </div>
                  </div>
                  <SessionStatusBadge status={c.openSession!.status} />
                </Card>
              </Link>
            ))}
          </div>
        </section>
      )}

      <section className="grid gap-4 md:grid-cols-3">
        <ActionCard to="/characters/new" title="Create a character" body="Point-buy your six ability scores, pick a class and ancestry, and write their story." />
        <ActionCard to="/join" title="Join with a code" body="A friend is hosting? Enter their 6-character code and bring one of your characters." />
        <ActionCard to="/campaigns/new" title="Host a campaign" body="Choose a genre and tone. The AI Game Master writes an adventure just for your group." />
      </section>

      <section>
        <div className="mb-3 flex items-baseline justify-between">
          <h2 className="text-lg">Your characters</h2>
          <Link to="/characters" className="text-sm text-gold-400 hover:underline">
            All characters
          </Link>
        </div>
        {chars.data?.characters.length ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {chars.data.characters.slice(0, 6).map((c) => (
              <Link key={c.id} to={`/characters/${c.id}`}>
                <Card className="flex items-center gap-3 p-3 transition-colors hover:border-gold-700">
                  <Portrait url={c.portraitUrl} name={c.name} />
                  <div className="min-w-0">
                    <div className="truncate font-medium text-parchment">{c.name}</div>
                    <div className="text-sm text-ink-300">
                      Level {c.level} {CLASSES[c.classId as ClassId]?.name}
                    </div>
                  </div>
                  {c.pendingLevelUps > 0 && <Badge tone="gold">Level up!</Badge>}
                </Card>
              </Link>
            ))}
          </div>
        ) : (
          <p className="text-sm text-ink-400">No characters yet.</p>
        )}
      </section>
    </div>
  );
}

function ActionCard({ to, title, body }: { to: string; title: string; body: string }) {
  return (
    <Link to={to} className="group">
      <Card className="h-full p-5 transition-colors group-hover:border-gold-700">
        <div className="font-serif text-xl text-parchment group-hover:text-gold-300">{title}</div>
        <p className="mt-2 text-sm text-ink-300">{body}</p>
      </Card>
    </Link>
  );
}
