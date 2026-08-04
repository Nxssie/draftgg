import { Routes, Route, Link, useLocation } from "react-router-dom";
import { useState, useEffect } from "react";
import { HomePage } from "./pages/HomePage";
import { LeaguesPage } from "./pages/LeaguesPage";
import { LineupPage } from "./pages/LineupPage";
import { LeaderboardPage } from "./pages/LeaderboardPage";
import { MatchesPage } from "./pages/MatchesPage";
import { MePage } from "./pages/MePage";
import { RankedPage } from "./pages/RankedPage";
import { PlayerDetailPage } from "./pages/PlayerDetailPage";
import { AdminPage } from "./pages/AdminPage";

export function App() {
  return (
    <div className="min-h-screen text-white">
      <Nav />
      <main className="pt-14 max-w-5xl xl:max-w-6xl 2xl:max-w-7xl mx-auto px-6 xl:px-10 2xl:px-16 py-12 xl:py-16 2xl:py-20">
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/leagues" element={<LeaguesPage />} />
          <Route path="/leagues/:leagueId/lineup/:matchdayId" element={<LineupPage />} />
          <Route path="/leagues/:leagueId/leaderboard" element={<LeaderboardPage />} />
          <Route path="/matchdays/:matchdayId" element={<MatchesPage />} />
          <Route path="/ranked" element={<RankedPage />} />
          <Route path="/ranked/players/:puuid" element={<PlayerDetailPage />} />
          <Route path="/admin" element={<AdminPage />} />
          <Route path="/me" element={<MePage />} />
        </Routes>
      </main>
    </div>
  );
}

function Nav() {
  const location = useLocation();
  const [user, setUser] = useState<{ username: string; avatarUrl: string | null; isAdmin?: boolean } | null | undefined>(undefined);

  useEffect(() => {
    fetch("/api/auth/me", { credentials: "include" })
      .then((r) => r.json())
      .then((data) => setUser(data.user ?? null))
      .catch(() => setUser(null));
  }, []);

  const link = (to: string, label: string) => (
    <Link
      to={to}
      className="text-[13px] tracking-wide transition-colors"
      style={{ color: location.pathname === to ? "#d2d5d8" : "rgba(210,213,216,0.3)" }}
    >
      {label}
    </Link>
  );

  return (
    <header className="fixed top-0 inset-x-0 z-50 border-b bg-black/20 backdrop-blur-2xl"
      style={{ borderColor: "rgba(255,255,255,0.05)" }}>
      <div className="max-w-5xl xl:max-w-6xl 2xl:max-w-7xl mx-auto px-6 xl:px-10 2xl:px-16">
        <div className="flex items-center justify-between h-14 xl:h-16">
          <Link to="/">
            <span
              className="text-[15px] font-semibold tracking-tight"
              style={{
                background: "linear-gradient(to right, #d5b9cc, #bfd0ca)",
                WebkitBackgroundClip: "text",
                WebkitTextFillColor: "transparent",
              }}
            >
              DraftGG
            </span>
          </Link>
          <nav className="flex items-center gap-7">
            {link("/", "Home")}
            {link("/leagues", "Fantasy")}
            {link("/ranked", "Ranked")}
            {user?.isAdmin && link("/admin", "Admin")}
            {link("/me", "Me")}
            <AuthButton user={user} />
          </nav>
        </div>
      </div>
    </header>
  );
}

function AuthButton({ user }: { user: { username: string; avatarUrl: string | null } | null | undefined }) {
  if (user === undefined)
    return <div className="w-20 h-7 rounded-lg animate-pulse" style={{ background: "rgba(210,213,216,0.06)" }} />;

  if (user) {
    return (
      <div className="flex items-center gap-3">
        {user.avatarUrl ? (
          <img src={user.avatarUrl} alt={user.username} className="w-7 h-7 rounded-full"
            style={{ outline: "1px solid rgba(213,185,204,0.2)" }} />
        ) : (
          <div className="w-7 h-7 rounded-full flex items-center justify-center text-[11px] font-medium border"
            style={{ background: "rgba(213,185,204,0.1)", borderColor: "rgba(213,185,204,0.2)", color: "#d5b9cc" }}>
            {user.username[0].toUpperCase()}
          </div>
        )}
        <span className="text-[13px]" style={{ color: "#bec5cc" }}>{user.username}</span>
        <a href="/auth/logout" className="text-[12px] transition-colors" style={{ color: "rgba(190,197,204,0.35)" }}>
          sign out
        </a>
      </div>
    );
  }

  return (
    <a href="/auth/discord" className="text-[13px] px-3.5 py-1.5 rounded-lg border transition-all"
      style={{ background: "rgba(213,185,204,0.08)", borderColor: "rgba(213,185,204,0.2)", color: "#d5b9cc" }}>
      Sign in
    </a>
  );
}
