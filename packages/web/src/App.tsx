import { Routes, Route, Link, useLocation } from "react-router-dom";
import { useState, useEffect } from "react";
import { Menu } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import { Separator } from "@/components/ui/separator";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { HomePage } from "./pages/HomePage";
import { LeaguesPage } from "./pages/LeaguesPage";
import { LineupPage } from "./pages/LineupPage";
import { LeaderboardPage } from "./pages/LeaderboardPage";
import { MatchesPage } from "./pages/MatchesPage";
import { MePage } from "./pages/MePage";
import { RankedPage } from "./pages/RankedPage";
import { RankedSearchPage } from "./pages/RankedSearchPage";
import { PlayerDetailPage } from "./pages/PlayerDetailPage";
import { AdminPage } from "./pages/AdminPage";

type User = { username: string; avatarUrl: string | null; isAdmin?: boolean };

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
          <Route path="/ranked/search" element={<RankedSearchPage />} />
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
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    fetch("/api/auth/me", { credentials: "include" })
      .then((r) => r.json())
      .then((data) => setUser(data.user ?? null))
      .catch(() => setUser(null));
  }, []);

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  const links = [
    { to: "/", label: "Home" },
    { to: "/leagues", label: "Fantasy" },
    { to: "/ranked", label: "Ranked" },
    ...(user?.isAdmin ? [{ to: "/admin", label: "Admin" }] : []),
    { to: "/me", label: "Me" },
  ];

  return (
    <header className="fixed top-0 inset-x-0 z-50 border-b border-white/[0.05] bg-black/20 backdrop-blur-2xl">
      <div className="max-w-5xl xl:max-w-6xl 2xl:max-w-7xl mx-auto px-6 xl:px-10 2xl:px-16">
        <div className="flex items-center justify-between h-14 xl:h-16">
          <Link to="/">
            <span
              className="text-lead font-semibold tracking-tight"
              style={{
                background: "linear-gradient(to right, var(--color-pink), var(--color-green))",
                WebkitBackgroundClip: "text",
                WebkitTextFillColor: "transparent",
              }}
            >
              DraftGG
            </span>
          </Link>

          {/* Desktop nav — full inline links + account */}
          <nav className="hidden items-center gap-7 md:flex">
            {links.map((l) => (
              <NavLink key={l.to} to={l.to} active={location.pathname === l.to}>
                {l.label}
              </NavLink>
            ))}
            <AuthButton user={user} />
          </nav>

          {/* Mobile — compact account + hamburger menu */}
          <div className="flex items-center gap-2 md:hidden">
            <AuthButton user={user} compact />
            <Popover open={mobileOpen} onOpenChange={setMobileOpen}>
              <PopoverTrigger
                render={<Button variant="bare" size="icon" aria-label="Open menu" />}
              >
                <Menu className="size-5" />
              </PopoverTrigger>
              <PopoverContent align="end" className="w-48">
                <nav className="flex flex-col gap-1">
                  {links.map((l) => (
                    <Link
                      key={l.to}
                      to={l.to}
                      className={cn(
                        "rounded-lg px-3 py-2 text-ui transition-colors",
                        location.pathname === l.to ? "text-foreground" : "text-fg-subtle",
                      )}
                    >
                      {l.label}
                    </Link>
                  ))}
                  {user && (
                    <>
                      <Separator className="my-1" />
                      <span className="px-3 py-1 text-meta text-fg-subtle">{user.username}</span>
                      <a href="/auth/logout" className="rounded-lg px-3 py-2 text-ui text-fg-muted">
                        Sign out
                      </a>
                    </>
                  )}
                </nav>
              </PopoverContent>
            </Popover>
          </div>
        </div>
      </div>
    </header>
  );
}

function NavLink({ to, active, children }: { to: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link
      to={to}
      className="text-ui tracking-wide transition-colors"
      style={{ color: active ? "#d2d5d8" : "rgba(210,213,216,0.3)" }}
    >
      {children}
    </Link>
  );
}

function AuthButton({ user, compact = false }: { user: User | null | undefined; compact?: boolean }) {
  if (user === undefined) return <Skeleton className={compact ? "size-7 rounded-full" : "w-20 h-7 rounded-lg"} />;

  if (user) {
    if (compact) {
      return (
        <Avatar className="size-7 after:hidden">
          <AvatarImage
            src={user.avatarUrl ?? undefined}
            alt={user.username}
            style={{ outline: "1px solid rgba(213,185,204,0.2)" }}
          />
          <AvatarFallback className="border border-primary-line bg-primary-tint text-[11px] font-medium text-primary">
            {user.username[0].toUpperCase()}
          </AvatarFallback>
        </Avatar>
      );
    }
    return (
      <div className="flex items-center gap-3">
        <Avatar className="size-7 after:hidden">
          <AvatarImage
            src={user.avatarUrl ?? undefined}
            alt={user.username}
            style={{ outline: "1px solid rgba(213,185,204,0.2)" }}
          />
          <AvatarFallback className="border border-primary-line bg-primary-tint text-[11px] font-medium text-primary">
            {user.username[0].toUpperCase()}
          </AvatarFallback>
        </Avatar>
        <span className="text-ui text-text-2">{user.username}</span>
        <a href="/auth/logout" className="text-meta text-fg-muted transition-colors">
          sign out
        </a>
      </div>
    );
  }

  return (
    <Button render={<a href="/auth/discord" />} nativeButton={false} size="sm">
      Sign in
    </Button>
  );
}
