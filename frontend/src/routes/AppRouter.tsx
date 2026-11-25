import { lazy, ReactNode, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { usePlayer } from '../features/auth/PlayerContext';
import { LoginPage } from '../features/auth/pages/LoginPage';
// Loaded with the app so hosting goes straight to "Creating room...".
import { GameLobby } from '../features/game/components/GameLobby';
import { StudyEntryPage } from '../features/study/pages/StudyEntryPage';
import { TrainingPage } from '../features/study/pages/TrainingPage';
import { StudySessionPage } from '../features/study/pages/StudySessionPage';
import { ResearcherPage } from '../features/study/pages/ResearcherPage';

const GamePage = lazy(() => import('../features/game/pages/GamePage')
  .then((module) => ({ default: module.GamePage })));

function RouteLoading() {
  return (
    <div className="route-loading" role="status" aria-live="polite">
      <Loader2 size={28} className="icon-spin" aria-hidden="true" />
      <span className="sr-only">Loading game…</span>
    </div>
  );
}

/** Holds a route until the boot-time profile restore settles. */
function RequirePlayer({ children }: { children: ReactNode }) {
  const { player, isRestoring } = usePlayer();

  if (isRestoring) {
    return <RouteLoading />;
  }

  if (!player) return <Navigate to="/" replace />;

  return <>{children}</>;
}

export function AppRouter() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<LoginPage />} />
        <Route
          path="/lobby"
          element={
            <Suspense fallback={<RouteLoading />}>
              <RequirePlayer>
                <GameLobby />
              </RequirePlayer>
            </Suspense>
          }
        />
        <Route
          path="/game"
          element={
            <Suspense fallback={<RouteLoading />}>
              <RequirePlayer>
                <GamePage />
              </RequirePlayer>
            </Suspense>
          }
        />
        {/* Study: card sign-in, then the training round */}
        <Route path="/study" element={<StudyEntryPage />} />
        <Route
          path="/study/training"
          element={
            <RequirePlayer>
              <TrainingPage />
            </RequirePlayer>
          }
        />
        <Route
          path="/study/session"
          element={
            <RequirePlayer>
              <StudySessionPage />
            </RequirePlayer>
          }
        />
        <Route path="/researcher" element={<ResearcherPage />} />
        {/* Legacy entry point */}
        <Route path="/join" element={<Navigate to="/" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
