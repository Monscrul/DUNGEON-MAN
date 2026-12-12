import { useState } from "react";
import { Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { post } from "../lib/api";
import { useMe } from "../lib/auth";
import { Button, Card, ErrorText, Field, Input } from "../components/ui";
import { Logo } from "../components/Layout";

export function LoginPage() {
  const { me, registrationCodeRequired } = useMe();
  const [params] = useSearchParams();
  const next = params.get("next") || "/";
  const [mode, setMode] = useState<"login" | "register">("login");
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  const nav = useNavigate();

  if (me) return <Navigate to={next} replace />;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === "login") await post("/api/auth/login", { username, password });
      else await post("/api/auth/register", { username, password, displayName: displayName || undefined, registrationCode: code || undefined });
      await qc.invalidateQueries({ queryKey: ["me"] });
      nav(next, { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          <Logo className="text-3xl" />
          <p className="mt-3 text-ink-300">Gather your party. The Game Master is waiting.</p>
        </div>
        <Card className="p-6">
          <div className="mb-5 grid grid-cols-2 rounded-lg bg-ink-900 p-1 text-sm">
            {(["login", "register"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => {
                  setMode(m);
                  setError(null);
                }}
                className={`rounded-md py-1.5 ${mode === m ? "bg-ink-700 text-parchment" : "text-ink-400"}`}
              >
                {m === "login" ? "Sign in" : "Create account"}
              </button>
            ))}
          </div>
          <form onSubmit={submit} className="space-y-4">
            <Field label="Username" hint={mode === "register" ? "3–24 letters, numbers, _ . or -" : undefined}>
              <Input autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} required autoFocus />
            </Field>
            {mode === "register" && (
              <Field label="Display name" hint="What other players see. Optional.">
                <Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={40} />
              </Field>
            )}
            <Field label="Password" hint={mode === "register" ? "At least 8 characters." : undefined}>
              <Input type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} value={password} onChange={(e) => setPassword(e.target.value)} required />
            </Field>
            {mode === "register" && registrationCodeRequired && (
              <Field label="Invite code" hint="This server is invite-only. Ask whoever runs it.">
                <Input value={code} onChange={(e) => setCode(e.target.value)} required />
              </Field>
            )}
            <ErrorText error={error} />
            <Button type="submit" variant="primary" className="w-full" busy={busy}>
              {mode === "login" ? "Sign in" : "Create account"}
            </Button>
          </form>
        </Card>
      </div>
    </div>
  );
}
