import { lazy, Suspense } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { useMe } from "./lib/auth";
import { Layout } from "./components/Layout";
import { Spinner } from "./components/ui";
import { LoginPage } from "./pages/Login";
import { DashboardPage } from "./pages/Dashboard";
import { CharactersPage } from "./pages/Characters";
import { CampaignsPage } from "./pages/Campaigns";
import { JoinPage } from "./pages/Join";

const CharacterBuilderPage = lazy(() => import("./pages/CharacterBuilder"));
const CharacterSheetPage = lazy(() => import("./pages/CharacterSheet"));
const NewCampaignPage = lazy(() => import("./pages/NewCampaign"));
const CampaignDetailPage = lazy(() => import("./pages/CampaignDetail"));
const PlayPage = lazy(() => import("./play/PlayPage"));
const SettingsPage = lazy(() => import("./pages/Settings"));

function Loading() {
  return (
    <div className="flex min-h-[50dvh] items-center justify-center text-ink-400">
      <Spinner className="size-8" />
    </div>
  );
}

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { me, loading } = useMe();
  const loc = useLocation();
  if (loading) return <Loading />;
  if (!me) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  return <>{children}</>;
}

export function App() {
  return (
    <Suspense fallback={<Loading />}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route
          path="/play/:sessionId"
          element={
            <RequireAuth>
              <PlayPage />
            </RequireAuth>
          }
        />
        <Route
          element={
            <RequireAuth>
              <Layout />
            </RequireAuth>
          }
        >
          <Route index element={<DashboardPage />} />
          <Route path="characters" element={<CharactersPage />} />
          <Route path="characters/new" element={<CharacterBuilderPage />} />
          <Route path="characters/:id" element={<CharacterSheetPage />} />
          <Route path="characters/:id/rebuild" element={<CharacterBuilderPage />} />
          <Route path="campaigns" element={<CampaignsPage />} />
          <Route path="campaigns/new" element={<NewCampaignPage />} />
          <Route path="campaigns/:id" element={<CampaignDetailPage />} />
          <Route path="join" element={<JoinPage />} />
          <Route path="join/:code" element={<JoinPage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </Suspense>
  );
}
