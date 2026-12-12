import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router-dom";
import { CLASSES, formatJoinCode, isWellFormedJoinCode, normalizeJoinCode, type ClassId } from "@dm/shared";
import { get, post } from "../lib/api";
import type { OwnedCharacter } from "../lib/types";
import { Badge, Button, Card, ErrorText, Input, PageHeader, Portrait, cx } from "../components/ui";

interface Lookup {
  campaign: {
    id: string;
    name: string;
    genre: string;
    minLevel: number;
    maxLevel: number;
    itemPolicy: { mode: "all" | "max_rarity" | "none"; maxRarity: string };
    joinApproval: boolean;
    locked: boolean;
    host: string;
  };
}

function policyText(p: Lookup["campaign"]["itemPolicy"]) {
  if (p.mode === "all") return "Items from other campaigns: all allowed";
  if (p.mode === "none") return "Items from other campaigns: kept in your stash here";
  return `Items from other campaigns: up to ${p.maxRarity.replace("_", " ")}`;
}

export function JoinPage() {
  const params = useParams();
  const [code, setCode] = useState(params.code ? formatJoinCode(normalizeJoinCode(params.code)) : "");
  const [lookup, setLookup] = useState<Lookup | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [characterId, setCharacterId] = useState("");
  const chars = useQuery({ queryKey: ["characters"], queryFn: () => get<{ characters: OwnedCharacter[] }>("/api/characters") });
  const qc = useQueryClient();
  const nav = useNavigate();

  async function find(raw = code) {
    setError(null);
    setLookup(null);
    const norm = normalizeJoinCode(raw);
    if (!isWellFormedJoinCode(norm)) return setError("Codes are 6 letters and numbers, like K7Q-F3M.");
    setBusy(true);
    try {
      setLookup(await get<Lookup>(`/api/join/${norm}`));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (params.code) void find(params.code);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.code]);

  async function join() {
    setBusy(true);
    setError(null);
    try {
      const r = await post<{ campaignId: string; status: string }>("/api/join", { code: normalizeJoinCode(code), characterId });
      await qc.invalidateQueries({ queryKey: ["campaigns"] });
      nav(`/campaigns/${r.campaignId}`);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  const c = lookup?.campaign;
  const eligible = (ch: OwnedCharacter) => !c || (ch.level >= c.minLevel && ch.level <= c.maxLevel);

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="Join a game" subtitle="Enter the code your host shared with you." />
      <Card className="p-5">
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void find();
          }}
        >
          <Input
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="K7Q-F3M"
            className="font-mono text-2xl tracking-[0.3em] uppercase"
            maxLength={9}
            autoFocus
            aria-label="Join code"
          />
          <Button type="submit" variant="primary" busy={busy && !lookup}>
            Find
          </Button>
        </form>
        <div className="mt-3">
          <ErrorText error={error} />
        </div>
      </Card>

      {c && (
        <Card className="mt-6 p-5 animate-fade-up">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-2xl">{c.name}</h2>
              <p className="text-sm text-ink-300">
                Hosted by {c.host} · {c.genre} · Levels {c.minLevel}–{c.maxLevel}
              </p>
              <p className="mt-1 text-sm text-ink-400">{policyText(c.itemPolicy)}</p>
            </div>
            {c.joinApproval && <Badge tone="gold">Host approves joins</Badge>}
          </div>
          {c.locked ? (
            <p className="mt-4 text-blood-400">The host has locked this campaign to new players.</p>
          ) : (
            <>
              <h3 className="mt-6 mb-2 text-lg">Choose your character</h3>
              {chars.data?.characters.length === 0 && (
                <p className="text-sm text-ink-300">
                  You need a character first.{" "}
                  <Link to="/characters/new" className="text-gold-400 underline">
                    Create one
                  </Link>
                  , then come back to this code.
                </p>
              )}
              <div className="grid gap-2 sm:grid-cols-2">
                {chars.data?.characters.map((ch) => {
                  const ok = eligible(ch);
                  return (
                    <button
                      key={ch.id}
                      disabled={!ok}
                      onClick={() => setCharacterId(ch.id)}
                      className={cx(
                        "flex items-center gap-3 rounded-lg border p-3 text-left transition-colors disabled:opacity-40",
                        characterId === ch.id ? "border-gold-500 bg-gold-700/15" : "border-ink-600 hover:border-ink-400",
                      )}
                    >
                      <Portrait url={ch.portraitUrl} name={ch.name} className="size-10" />
                      <div className="min-w-0">
                        <div className="truncate font-medium">{ch.name}</div>
                        <div className="text-xs text-ink-300">
                          Lv {ch.level} {CLASSES[ch.classId as ClassId]?.name}
                          {!ok && " · level not allowed"}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
              <Button variant="primary" className="mt-5 w-full" disabled={!characterId} busy={busy} onClick={join}>
                {c.joinApproval ? "Ask to join" : "Join campaign"}
              </Button>
            </>
          )}
        </Card>
      )}
    </div>
  );
}
