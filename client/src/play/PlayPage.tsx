import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { post } from "../lib/api";
import { useMe } from "../lib/auth";
import type { PartyMember } from "../lib/types";
import { Badge, Button, ErrorText, Modal, Spinner, Tabs, cx } from "../components/ui";
import { StatBlock } from "../components/StatBlock";
import { InventoryList } from "../components/Inventory";
import { LevelUpModal } from "../components/LevelUpModal";
import { SessionStatusBadge } from "../pages/Campaigns";
import { usePlay } from "./store";
import { NarrationLog } from "./NarrationLog";
import { ActionComposer } from "./ActionComposer";
import { RollPrompt } from "./RollPrompt";
import { InitiativeBar } from "./InitiativeBar";
import { HostPanel, JournalPanel, PartyPanel } from "./SidePanels";

type Panel = "party" | "me" | "journal" | "host";

export default function PlayPage() {
  const { sessionId = "" } = useParams();
  const { me } = useMe();
  const connect = usePlay((s) => s.connect);
  const disconnect = usePlay((s) => s.disconnect);
  const state = usePlay((s) => s.state);
  const connected = usePlay((s) => s.connected);
  const joinError = usePlay((s) => s.joinError);
  const kicked = usePlay((s) => s.kicked);
  const [panel, setPanel] = useState<Panel>("party");
  const [mobileView, setMobileView] = useState<"story" | "panel">("story");
  const [inspect, setInspect] = useState<PartyMember | null>(null);
  const [showOoc, setShowOoc] = useState(true);
  const [levelUpOpen, setLevelUpOpen] = useState(false);

  useEffect(() => {
    connect(sessionId);
    return () => disconnect();
  }, [sessionId, connect, disconnect]);

  if (kicked)
    return (
      <Centered>
        <p className="font-serif text-xl">The host removed you from this campaign.</p>
        <Link to="/campaigns" className="mt-4 text-gold-400 underline">
          Back to campaigns
        </Link>
      </Centered>
    );
  if (joinError)
    return (
      <Centered>
        <ErrorText error={joinError} />
        <Link to="/campaigns" className="mt-4 text-gold-400 underline">
          Back to campaigns
        </Link>
      </Centered>
    );
  if (!state || !me)
    return (
      <Centered>
        <Spinner className="size-8 text-ink-400" />
        <p className="mt-3 text-sm text-ink-400">Joining the table…</p>
      </Centered>
    );

  const isHost = state.campaign.hostId === me.id;
  const mine = state.party.find((p) => p.ownerId === me.id) ?? null;
  const myCharacterId = mine?.character.id ?? null;
  const tabs: { id: Panel; label: string }[] = [
    { id: "party", label: "Party" },
    ...(mine ? [{ id: "me" as Panel, label: mine.character.name }] : []),
    { id: "journal", label: isHost ? "Story" : "Journal" },
    ...(isHost ? [{ id: "host" as Panel, label: "Host" }] : []),
  ];

  const side = (
    <div className="p-4">
      {panel === "party" && <PartyPanel onOpen={setInspect} />}
      {panel === "me" && mine && (
        <div className="space-y-5">
          {mine.character.pendingLevelUps > 0 && (
            <Button variant="primary" className="w-full animate-glow" onClick={() => setLevelUpOpen(true)}>
              Level up! Choose your gains
            </Button>
          )}
          <StatBlock character={mine.character} stats={mine.stats} compact />
          <div>
            <h3 className="mb-1 text-sm font-semibold uppercase tracking-wider text-ink-400">Inventory · {mine.character.gold} gp</h3>
            <MyInventory member={mine} />
          </div>
        </div>
      )}
      {panel === "journal" && <JournalPanel campaignId={state.campaign.id} />}
      {panel === "host" && isHost && <HostPanel sessionId={sessionId} />}
    </div>
  );

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex items-center gap-3 border-b border-ink-700 bg-ink-900/95 px-3 py-2">
        <Link to={`/campaigns/${state.campaign.id}`} className="rounded px-2 py-1 text-sm text-ink-400 hover:bg-ink-800 hover:text-ink-100" aria-label="Back to campaign">
          ←
        </Link>
        <div className="min-w-0 flex-1">
          <div className="truncate font-serif text-parchment">{state.campaign.name}</div>
          <div className="flex items-center gap-2 text-xs text-ink-400">
            Session {state.session.number} <SessionStatusBadge status={state.session.status} />
            {!connected && <Badge tone="red">Reconnecting…</Badge>}
          </div>
        </div>
        <label className="hidden items-center gap-1.5 text-xs text-ink-400 sm:flex">
          <input type="checkbox" checked={showOoc} onChange={(e) => setShowOoc(e.target.checked)} /> Show table chat
        </label>
        <div className="flex rounded-lg bg-ink-800 p-0.5 text-xs lg:hidden">
          <button onClick={() => setMobileView("story")} className={cx("rounded-md px-2.5 py-1", mobileView === "story" ? "bg-ink-600 text-parchment" : "text-ink-400")}>
            Story
          </button>
          <button onClick={() => setMobileView("panel")} className={cx("rounded-md px-2.5 py-1", mobileView === "panel" ? "bg-ink-600 text-parchment" : "text-ink-400")}>
            Party{isHost ? " & host" : ""}
          </button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <main className={cx("flex min-w-0 flex-1 flex-col", mobileView === "panel" && "hidden lg:flex")}>
          <InitiativeBar />
          <div className="min-h-0 flex-1">
            <NarrationLog myCharacterId={myCharacterId} showOoc={showOoc} />
          </div>
          <StatusBanner isHost={isHost} sessionId={sessionId} />
          <RollPrompt myUserId={me.id} isHost={isHost} />
          <ActionComposer myCharacterId={myCharacterId} myUserId={me.id} />
        </main>
        <aside className={cx("flex w-full flex-col border-l border-ink-700 bg-ink-900/60 lg:flex lg:w-96", mobileView === "story" && "hidden")}>
          <Tabs tabs={tabs} value={panel} onChange={setPanel} className="px-2" />
          <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">{side}</div>
        </aside>
      </div>

      <Modal open={inspect !== null} onClose={() => setInspect(null)} title={inspect?.character.name ?? ""} wide>
        {inspect && (
          <div className="space-y-5">
            <StatBlock character={inspect.character} stats={inspect.stats} />
            <div>
              <h3 className="mb-1 text-sm font-semibold uppercase tracking-wider text-ink-400">Inventory</h3>
              <InventoryList items={inspect.character.inventory} stashedIds={inspect.stashedItemIds} />
            </div>
          </div>
        )}
      </Modal>
      {mine && <LevelUpModal character={mine.character} open={levelUpOpen} onClose={() => setLevelUpOpen(false)} />}
    </div>
  );
}

function MyInventory({ member }: { member: PartyMember }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const qc = useQueryClient();
  return (
    <>
      <InventoryList
        items={member.character.inventory}
        stashedIds={member.stashedItemIds}
        busyId={busy}
        onEquip={async (item, equipped) => {
          setBusy(item.id);
          setError(null);
          try {
            await post(`/api/characters/${member.character.id}/equip`, { itemId: item.id, equipped });
            await qc.invalidateQueries({ queryKey: ["character", member.character.id] });
          } catch (e) {
            setError(e);
          } finally {
            setBusy(null);
          }
        }}
      />
      <ErrorText error={error} />
    </>
  );
}

function StatusBanner({ isHost, sessionId }: { isHost: boolean; sessionId: string }) {
  const state = usePlay((s) => s.state)!;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const status = state.session.status;
  const canStart = isHost || (status === "paused" && state.campaign.membersCanResume);

  async function start() {
    setBusy(true);
    setError(null);
    try {
      await post(`/api/sessions/${sessionId}/start`);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  if (status === "live") {
    if (state.live.gmStatus === "error" && !isHost)
      return <div className="bg-blood-700/20 px-4 py-2 text-center text-sm text-blood-400">The GM stumbled and the turn was undone. Your actions are back in the box: try Ready again.</div>;
    return null;
  }
  const online = state.members.filter((m) => m.connected);
  return (
    <div className="border-t border-ink-700 bg-ink-850 px-4 py-4">
      <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-3">
        <div>
          <div className="font-serif text-lg text-parchment">
            {status === "lobby" ? "Gathering the party" : status === "paused" ? "Paused. Everything is saved." : "This session has ended."}
          </div>
          <div className="text-sm text-ink-400">
            {status === "ended"
              ? state.session.recap
                ? "Read the recap above, or start the next session from the campaign page."
                : "Start the next session from the campaign page."
              : `Here now: ${online.map((m) => m.displayName).join(", ") || "nobody"}.`}
          </div>
          <ErrorText error={error} />
        </div>
        {status !== "ended" && canStart && (
          <Button variant="primary" size="lg" busy={busy} onClick={start}>
            {status === "lobby" ? "Begin the adventure" : "Resume"}
          </Button>
        )}
        {status !== "ended" && !canStart && <span className="text-sm text-ink-400">Waiting for the host…</span>}
      </div>
    </div>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="flex min-h-dvh flex-col items-center justify-center px-4 text-center">{children}</div>;
}
