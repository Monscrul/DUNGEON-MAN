import { sqliteTable, text, integer, index, uniqueIndex, primaryKey } from "drizzle-orm/sqlite-core";

const now = () => Date.now();

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  username: text("username").notNull(),
  displayName: text("display_name").notNull(),
  passwordHash: text("password_hash").notNull(),
  createdAt: integer("created_at").notNull().$defaultFn(now),
}, (t) => [uniqueIndex("users_username").on(t.username)]);

export const authSessions = sqliteTable("auth_sessions", {
  id: text("id").primaryKey(), // sha256 of the cookie token
  userId: text("user_id").notNull(),
  expiresAt: integer("expires_at").notNull(),
  createdAt: integer("created_at").notNull().$defaultFn(now),
}, (t) => [index("auth_sessions_user").on(t.userId)]);

export const characters = sqliteTable("characters", {
  id: text("id").primaryKey(),
  ownerId: text("owner_id").notNull(),
  name: text("name").notNull(),
  data: text("data", { mode: "json" }).notNull(), // Character JSON
  /** Session this character is currently live in (only one at a time). */
  lockedSessionId: text("locked_session_id"),
  createdAt: integer("created_at").notNull().$defaultFn(now),
  updatedAt: integer("updated_at").notNull().$defaultFn(now),
}, (t) => [index("characters_owner").on(t.ownerId)]);

export const aiProviders = sqliteTable("ai_providers", {
  id: text("id").primaryKey(),
  ownerId: text("owner_id").notNull(),
  name: text("name").notNull(),
  kind: text("kind").notNull(), // anthropic | openai | azure | gemini | ollama | openai_compatible | mock
  baseUrl: text("base_url"),
  apiKeyEnc: text("api_key_enc"),
  defaultModel: text("default_model").notNull(),
  extra: text("extra", { mode: "json" }), // e.g. { apiVersion, deployment }
  supportsTools: integer("supports_tools", { mode: "boolean" }),
  createdAt: integer("created_at").notNull().$defaultFn(now),
}, (t) => [index("ai_providers_owner").on(t.ownerId)]);

export const campaigns = sqliteTable("campaigns", {
  id: text("id").primaryKey(),
  hostId: text("host_id").notNull(),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  joinCode: text("join_code").notNull(),
  codeLocked: integer("code_locked", { mode: "boolean" }).notNull().default(false),
  settings: text("settings", { mode: "json" }).notNull(),
  bible: text("bible", { mode: "json" }),
  bibleStatus: text("bible_status").notNull().default("none"), // none | generating | ready | error
  bibleError: text("bible_error"),
  storyMd: text("story_md").notNull().default(""),
  hostNotes: text("host_notes").notNull().default(""),
  storySummary: text("story_summary").notNull().default(""),
  currentLocation: text("current_location").notNull().default(""),
  createdAt: integer("created_at").notNull().$defaultFn(now),
  updatedAt: integer("updated_at").notNull().$defaultFn(now),
}, (t) => [uniqueIndex("campaigns_join_code").on(t.joinCode), index("campaigns_host").on(t.hostId)]);

export const campaignMembers = sqliteTable("campaign_members", {
  campaignId: text("campaign_id").notNull(),
  userId: text("user_id").notNull(),
  characterId: text("character_id"),
  role: text("role").notNull(), // host | player
  status: text("status").notNull(), // active | pending | kicked
  joinedAt: integer("joined_at").notNull().$defaultFn(now),
}, (t) => [primaryKey({ columns: [t.campaignId, t.userId] }), index("members_user").on(t.userId)]);

export const sessions = sqliteTable("sessions", {
  id: text("id").primaryKey(),
  campaignId: text("campaign_id").notNull(),
  number: integer("number").notNull(),
  status: text("status").notNull(), // lobby | live | paused | ended
  live: text("live", { mode: "json" }).notNull(), // LiveState (drafts are stored separately)
  /** Players' in-progress actions, by character id. Separate so typing never races a GM turn. */
  drafts: text("drafts", { mode: "json" }).notNull().default("{}"),
  recap: text("recap").notNull().default(""),
  sessionMd: text("session_md").notNull().default(""),
  startedAt: integer("started_at"),
  endedAt: integer("ended_at"),
  createdAt: integer("created_at").notNull().$defaultFn(now),
  updatedAt: integer("updated_at").notNull().$defaultFn(now),
}, (t) => [index("sessions_campaign").on(t.campaignId)]);

export const logEntries = sqliteTable("log_entries", {
  id: text("id").primaryKey(),
  sessionId: text("session_id").notNull(),
  seq: integer("seq").notNull(),
  turn: integer("turn").notNull(),
  kind: text("kind").notNull(),
  authorId: text("author_id"),
  authorName: text("author_name"),
  characterId: text("character_id"),
  text: text("text").notNull(),
  data: text("data", { mode: "json" }),
  createdAt: integer("created_at").notNull().$defaultFn(now),
}, (t) => [index("log_session_seq").on(t.sessionId, t.seq)]);

/** Canon ledger: the single source of truth the STORY.md file is rendered from. */
export const ledger = sqliteTable("ledger", {
  id: text("id").primaryKey(),
  campaignId: text("campaign_id").notNull(),
  kind: text("kind").notNull(), // npc | location | faction | fact | event | quest | thread
  name: text("name").notNull(),
  data: text("data", { mode: "json" }).notNull(),
  visibility: text("visibility").notNull().default("party"), // party | gm
  sessionNumber: integer("session_number"),
  createdAt: integer("created_at").notNull().$defaultFn(now),
  updatedAt: integer("updated_at").notNull().$defaultFn(now),
}, (t) => [index("ledger_campaign_kind").on(t.campaignId, t.kind)]);

/** Undo points: full state at the start of each GM turn. */
export const snapshots = sqliteTable("snapshots", {
  id: text("id").primaryKey(),
  sessionId: text("session_id").notNull(),
  turn: integer("turn").notNull(),
  data: text("data", { mode: "json" }).notNull(),
  createdAt: integer("created_at").notNull().$defaultFn(now),
}, (t) => [index("snapshots_session_turn").on(t.sessionId, t.turn)]);
