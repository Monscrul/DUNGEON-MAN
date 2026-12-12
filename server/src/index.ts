import { attachRealtime, buildApp } from "./app.js";
import { openDb } from "./db/client.js";
import { env } from "./env.js";
import { recoverSessions } from "./game/sessionService.js";
import { systemProviders } from "./ai/registry.js";

async function main() {
  await openDb();
  const recovered = await recoverSessions();
  const app = await buildApp({ logger: false, serveClient: true });
  attachRealtime(app);
  await app.listen({ port: env.port, host: env.host });

  const providers = systemProviders().map((p) => p.name).join(", ");
  console.log(`\n  🐉 DUNGEON-MAN is running on http://localhost:${env.port}`);
  console.log(`     Database: ${env.databaseUrl.replace(/authToken=[^&]+/, "authToken=***")}`);
  console.log(`     Server AI providers: ${providers}`);
  if (recovered) console.log(`     Recovered ${recovered} session(s) that were live when the server stopped (now paused).`);
  if (env.registrationCode) console.log("     New accounts need the registration code.");
  console.log("");

  const shutdown = async () => {
    await app.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
