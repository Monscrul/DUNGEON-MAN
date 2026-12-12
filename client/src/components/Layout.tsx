import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { post } from "../lib/api";
import { useMe } from "../lib/auth";
import { cx } from "./ui";

const NAV = [
  { to: "/", label: "Home", end: true },
  { to: "/characters", label: "Characters" },
  { to: "/campaigns", label: "Campaigns" },
  { to: "/join", label: "Join a game" },
  { to: "/settings", label: "AI & Settings" },
];

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cx("inline-flex items-center gap-2 font-serif text-lg text-parchment", className)}>
      <svg viewBox="0 0 64 64" className="size-7" aria-hidden>
        <path d="M32 6 56 19v26L32 58 8 45V19Z" fill="#1a1614" stroke="#e0a54a" strokeWidth="4" strokeLinejoin="round" />
        <path d="M32 6v52M8 19l48 26M56 19 8 45" stroke="#e0a54a" strokeWidth="2" opacity=".5" />
      </svg>
      Dungeon-Man
    </span>
  );
}

export function Layout() {
  const { me } = useMe();
  const qc = useQueryClient();
  const nav = useNavigate();
  async function logout() {
    await post("/api/auth/logout");
    qc.clear();
    nav("/login");
  }
  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-20 border-b border-ink-700/80 bg-ink-900/85 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-4 px-4 py-2.5">
          <NavLink to="/" aria-label="Home">
            <Logo />
          </NavLink>
          <nav className="flex flex-1 gap-1 overflow-x-auto scroll-thin">
            {NAV.map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                end={n.end}
                className={({ isActive }) =>
                  cx("shrink-0 rounded-md px-3 py-1.5 text-sm transition-colors", isActive ? "bg-ink-700 text-parchment" : "text-ink-300 hover:text-ink-100")
                }
              >
                {n.label}
              </NavLink>
            ))}
          </nav>
          <div className="hidden items-center gap-3 text-sm sm:flex">
            <span className="text-ink-300">{me?.displayName}</span>
            <button onClick={logout} className="text-ink-400 hover:text-ink-100">
              Sign out
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-8">
        <Outlet />
      </main>
      <footer className="mx-auto max-w-6xl px-4 pb-8 text-xs text-ink-500 sm:hidden">
        Signed in as {me?.displayName} ·{" "}
        <button onClick={logout} className="underline">
          Sign out
        </button>
      </footer>
    </div>
  );
}
