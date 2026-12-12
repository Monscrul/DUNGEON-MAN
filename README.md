# Dungeon-Man

A web app for playing tabletop role-playing games with your friends, run by an AI Game Master.

- **The AI runs the game.** It writes a secret adventure for your group, voices every NPC and monster, and reacts to what you do.
- **Use any AI.** Claude, OpenAI, Azure OpenAI, Gemini, or a local model through Ollama, LM Studio or any OpenAI-compatible server. Each campaign picks its own.
- **The AI can't break the rules.** The server rolls every die and checks every change to HP, items, gold and XP. The story so far is kept in Markdown files that the AI must check every turn, and a continuity checker catches invented names and contradictions.
- **Join with a code.** The host shares a 6-character code (like `K7Q-F3M`) and you join with a character you built beforehand.
- **Characters level up and keep their loot** from session to session and from campaign to campaign.
- **Nothing is lost.** Everything saves as it happens. If everyone leaves, the session pauses and you pick up exactly where you left off, even after a server restart.
- **Runs on your computer or in the cloud** from the same code.

---

## Quick start (your computer)

You need **Node.js 22** or newer.

```bash
npm install --legacy-peer-deps
cp .env.example .env        # optional: everything works with the defaults
npm run build
npm start
```

Open http://localhost:3001, create an account, and build a character.

With no AI connected, a tiny **offline demo GM** runs so you can try everything. To play for real, connect an AI (next section).

For development with hot reload, run `npm run dev` and open http://localhost:5173.

## Connecting an AI Game Master

There are two ways. You can use both.

**1. In the app (per host).** Open **AI & Settings**, click **Add an AI**, paste a key, then click **Test connection**. Keys are encrypted on the server (with `APP_SECRET`) and never sent to other players' browsers. Each campaign chooses its AI under **Settings → Game Master AI**.

**2. On the server (for everyone).** Set variables in `.env`:

| AI | What to set |
|---|---|
| **Claude** (recommended) | On your own machine, run `ant auth login` and set `ANTHROPIC_USE_PROFILE=true`. Or set `ANTHROPIC_API_KEY`. The default model is `claude-opus-5-5`. |
| OpenAI | `OPENAI_API_KEY` (optionally `OPENAI_MODEL`) |
| Azure OpenAI | `AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_API_KEY`, `AZURE_OPENAI_DEPLOYMENT`, `AZURE_OPENAI_API_VERSION` |
| Gemini | `GEMINI_API_KEY` (optionally `GEMINI_MODEL`) |
| Ollama (local) | `OLLAMA_BASE_URL=http://localhost:11434/v1` and `OLLAMA_MODEL` |

> If you use Claude Code on the same machine and it warns that its `/login` is expiring, run `/login` there first, so it doesn't switch to the `ant auth login` sign-in and bill your Console account.

**Local models:** smaller models sometimes can't call tools. If **Test connection** says the model didn't call the tool, click **Use JSON fallback** for that AI. Bigger models follow the rules far better.

**Costs:** with a cloud AI, every GM turn is a paid API call on the key's account. Turn **Thinking effort** down (Claude) or pick a cheaper model in the campaign settings to spend less.

## Playing with friends

**Same Wi-Fi:** friends open `http://<your-computer's-IP>:3001`.

**Over the internet, from your computer:** use a tunnel. Each of these gives you a public https link:

- **Tailscale** (private, for people you invite): install it on each device, then share `http://<your-tailscale-name>:3001`.
- **Cloudflare Tunnel:** `cloudflared tunnel --url http://localhost:3001`
- **ngrok:** `ngrok http 3001`

When the app is reachable from the internet, set `REGISTRATION_CODE` in `.env` so only people you give the code to can create accounts. Over https, also set `SECURE_COOKIES=true`.

### How a game works

1. Everyone builds a character (**Characters → New character**). Scores use a 27-point buy and are capped at 17 at level 1.
2. The host creates a campaign (**Campaigns → New campaign**), picks a genre and tone, and the AI writes a secret adventure.
3. The host shares the join code. Players use **Join a game** and pick a character.
4. The host starts a session. Everyone writes what their character does and clicks **Ready**. The GM resolves the round.
5. When the GM calls for a roll, the player clicks **Roll d20**. The server rolls; the AI only narrates the result.
6. In combat, turns go in initiative order. Monsters act on their own turns.
7. **Pause** any time. **End session** writes a recap. The next session continues from the same saved world.

The host's **Host** tab has: pause/resume/end, "GM, go now", **Undo last turn** (rewinds HP, items, XP and the story), **That's wrong** (send the GM a correction), and manual fixes to a character's HP, gold, XP and items.

## Deploying to the cloud

The `Dockerfile` builds one image that serves everything. Data lives in `/data`, so mount a volume there, or use Turso (below).

### Fly.io

You don't need Docker locally. Fly builds the image for you.

```bash
fly launch --no-deploy --copy-config     # choose an app name and region
fly volumes create dungeon_data --size 1
fly secrets set APP_SECRET=$(openssl rand -hex 32) REGISTRATION_CODE=choose-one
fly secrets set ANTHROPIC_API_KEY=sk-ant-...   # optional server-wide AI
fly deploy
```

Run a **single machine**: live sessions are coordinated in one process. Machines may stop when idle. That's fine, because sessions auto-pause and resume from the database.

### Railway, Render, Azure Container Apps and others

Deploy the `Dockerfile` and set:

- `APP_SECRET`: a long random string (required). Never change it, or saved AI keys must be re-entered.
- `SECURE_COOKIES=true`
- `REGISTRATION_CODE`: recommended.
- Storage: attach a persistent volume at `/data` (Railway volume, Azure Files share, Render disk), **or** use Turso.

Keep it to one instance.

### Turso instead of a volume

```bash
turso db create dungeon-man
turso db show dungeon-man --url        # -> DATABASE_URL
turso db tokens create dungeon-man     # -> DATABASE_AUTH_TOKEN
```

Set `DATABASE_URL` and `DATABASE_AUTH_TOKEN`. The database is then the only thing you need to keep. The Markdown story files are stored in it too, and the disk copies are rebuilt as you play.

### Moving between your computer and the cloud

Use **Export** on a campaign (its Settings tab) or a character, then **Import** on the other server. Exports include the story, ledger, sessions and transcripts. Imported characters are re-checked against the rules.

## Your data

| Where | What |
|---|---|
| `data/dungeon.db` | Everything: accounts, characters, campaigns, sessions, transcripts, undo history. |
| `data/campaigns/<name>/STORY.md` | The GM's living canon (includes secrets). |
| `data/campaigns/<name>/JOURNAL.md` | The spoiler-free version players see. |
| `data/campaigns/<name>/sessions/session-NN.md` | Each session's log and recap. |

`npm run backup` writes a consistent copy of the database and story files to `data/backups/<time>/`. It's safe to run while the server is running.

## How the AI is kept honest

No AI is perfectly reliable, so the game is built so the AI **can't corrupt the game** and is **checked** when it tells the story:

1. **The database is the truth.** HP, items, gold, XP, places, NPCs and quests live in the database. The AI sees a fresh copy every turn.
2. **Every change is a tool call, and every tool call is checked.** For example, damage can't exceed what its dice can roll, items must fit a rarity budget for the party's level, XP awards are capped, and monsters must fit the encounter budget. A rejected call goes back to the AI with the reason.
3. **The server rolls all dice.** The AI can only ask for a roll.
4. **STORY.md is the canon.** It's rendered from the ledger after every turn and put in front of the AI every turn. New people and places must be registered before they exist.
5. **The continuity checker** flags names that aren't in the canon, dead characters acting, the GM speaking for a player's character, and outcomes stated without a roll. The AI gets one chance to fix it; if it can't, the host sees a flag.
6. **The host has the final say:** undo, corrections, and direct edits to the canon ledger.

## Rules in brief

- Six ability scores (STR, DEX, CON, INT, WIS, CHA), modifier = (score − 10) ÷ 2 rounded down.
- 27-point buy, 8–15 before ancestry; +2/+1 from ancestry; **max 17 at level 1**. +2 at levels 4 and 8; 20 is the absolute maximum.
- 6 classes (Warrior, Rogue, Mage, Cleric, Ranger, Bard), each with its own abilities powered by Focus points. 5 ancestries plus a fully custom one.
- d20 + modifier (+ proficiency if trained) against a DC: 8 trivial, 12 easy, 15 moderate, 18 hard, 22 extreme.
- Levels 1–10. Proficiency +2/+3/+4.

## Development

```bash
npm run dev          # server on :3001, web app on :5173 (proxied)
npm test             # rules unit tests + server integration tests (mock AI)
npm run typecheck
npm run build
npm run e2e          # browser test: host + 2 players play a turn (uses your installed Chrome)
```

| Folder | Contents |
|---|---|
| `shared/` | Rules engine (abilities, classes, items, bestiary, progression) and schemas, used by both server and client. |
| `server/` | Fastify + Socket.IO server: auth, campaigns, sessions, the GM engine, AI adapters, story files. |
| `client/` | React web app. |
| `e2e/` | Playwright end-to-end test. |

The server tests and e2e test use a scripted mock AI and never call a paid API.
