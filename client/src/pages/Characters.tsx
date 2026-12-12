import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { CLASSES, ancestryDisplayName, type ClassId } from "@dm/shared";
import { get, pickJsonFile, post } from "../lib/api";
import type { OwnedCharacter } from "../lib/types";
import { Badge, Button, Card, Empty, ErrorText, PageHeader, Portrait } from "../components/ui";

export function CharactersPage() {
  const q = useQuery({ queryKey: ["characters"], queryFn: () => get<{ characters: OwnedCharacter[] }>("/api/characters") });
  const qc = useQueryClient();
  const nav = useNavigate();
  const [error, setError] = useState<unknown>(null);

  async function importCharacter() {
    setError(null);
    try {
      const file = await pickJsonFile();
      if (!file) return;
      const r = await post<{ character: OwnedCharacter }>("/api/characters/import", file);
      await qc.invalidateQueries({ queryKey: ["characters"] });
      nav(`/characters/${r.character.id}`);
    } catch (e) {
      setError(e);
    }
  }

  return (
    <div>
      <PageHeader
        title="Characters"
        subtitle="Your heroes keep their XP, gold and items from game to game."
        actions={
          <>
            <Button onClick={importCharacter}>Import</Button>
            <Link to="/characters/new">
              <Button variant="primary">New character</Button>
            </Link>
          </>
        }
      />
      <ErrorText error={error} />
      {q.data && q.data.characters.length === 0 && (
        <Empty title="No characters yet">
          <Link to="/characters/new" className="text-gold-400 underline">
            Create your first hero
          </Link>{" "}
          to join a game.
        </Empty>
      )}
      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {q.data?.characters.map((c) => (
          <Link key={c.id} to={`/characters/${c.id}`}>
            <Card className="flex h-full gap-4 p-4 transition-colors hover:border-gold-700">
              <Portrait url={c.portraitUrl} name={c.name} className="size-16" />
              <div className="min-w-0 flex-1">
                <div className="truncate font-serif text-lg text-parchment">{c.name}</div>
                <div className="text-sm text-ink-300">
                  Level {c.level} {ancestryDisplayName(c)} {CLASSES[c.classId as ClassId]?.name}
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <Badge>{c.xp} XP</Badge>
                  <Badge tone="gold">{c.gold} gp</Badge>
                  {c.pendingLevelUps > 0 && <Badge tone="gold">Level up ready</Badge>}
                  {c.lockedSessionId && <Badge tone="green">In a session</Badge>}
                </div>
              </div>
            </Card>
          </Link>
        ))}
      </div>
    </div>
  );
}
