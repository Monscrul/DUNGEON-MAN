import type { CampaignSettings, Character, DerivedStats, LiveState, LogEntry, AdventureBible } from "@dm/shared";

export type { Character, DerivedStats, LiveState, LogEntry, CampaignSettings, AdventureBible };

export type OwnedCharacter = Character & { lockedSessionId: string | null };

export interface CampaignListItem {
  id: string;
  name: string;
  role: "host" | "player";
  status: "active" | "pending";
  genre: string;
  bibleStatus: "none" | "generating" | "ready" | "error";
  memberCount: number;
  character: { id: string; name: string; level: number; classId: string } | null;
  openSession: { id: string; number: number; status: SessionStatus } | null;
  updatedAt: number;
}

export type SessionStatus = "lobby" | "live" | "paused" | "ended";

export interface SessionSummary {
  id: string;
  number: number;
  status: SessionStatus;
  recap: string;
  startedAt: number | null;
  endedAt: number | null;
  updatedAt: number;
}

export interface CampaignMember {
  userId: string;
  characterId: string | null;
  role: "host" | "player";
  status: "active" | "pending";
  displayName: string;
  username: string;
  character: { id: string; name: string; level: number; classId: string; ancestry: string; portraitUrl: string } | null;
}

export interface CampaignDetail {
  campaign: {
    id: string;
    name: string;
    hostId: string;
    joinCode: string;
    codeLocked: boolean;
    settings: CampaignSettings;
    bibleStatus: "none" | "generating" | "ready" | "error";
    bibleError: string | null;
    bible: AdventureBible | null;
    hostNotes: string;
    storyPath: string | null;
    createdAt: number;
  };
  isHost: boolean;
  me: { userId: string; characterId: string | null; role: "host" | "player" };
  members: CampaignMember[];
  sessions: SessionSummary[];
  openSession: { id: string; number: number; status: SessionStatus } | null;
  story: string;
}

export interface PartyMember {
  character: Character;
  stats: DerivedStats;
  stashedItemIds: string[];
  ownerId: string | null;
  playerName: string;
  connected: boolean;
}

export interface SessionState {
  session: { id: string; number: number; status: SessionStatus; campaignId: string; recap: string };
  campaign: { id: string; name: string; hostId: string; verifier: "off" | "rules" | "full"; difficulty: string; membersCanResume: boolean };
  live: LiveState;
  party: PartyMember[];
  members: { userId: string; displayName: string; role: "host" | "player"; status: string; characterId: string | null; connected: boolean }[];
}

export interface ProviderView {
  id: string;
  name: string;
  kind: "anthropic" | "openai" | "azure" | "gemini" | "ollama" | "openai_compatible" | "mock";
  baseUrl: string;
  defaultModel: string;
  apiVersion: string;
  deployment: string;
  hasKey: boolean;
  supportsTools: boolean;
  system: boolean;
}
