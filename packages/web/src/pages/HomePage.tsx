import { useState, useEffect, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

type RecentMatchday = {
  id: string;
  gameweekNumber: number;
  status: string;
  lockAt: number;
  leagueName: string;
  splitSlug: string;
};

const STEPS = [
  { n: "01", title: "Sign in", desc: "One click with Discord — no passwords." },
  { n: "02", title: "Link your Riot ID", desc: "Your solo queue matches and ratings start tracking." },
  { n: "03", title: "Draft a roster", desc: "Pick 5 pro players within your salary cap before each matchday." },
  { n: "04", title: "Compete", desc: "Climb fantasy leagues and follow the ranked ladder." },
];

const SECTIONS = [
  {
    label: "Fantasy",
    to: "/leagues",
    dot: "#d5b9cc",
    desc: "Private leagues with friends. Draft 5 pro players within your salary cap — points come from real match performance.",
  },
  {
    label: "Ranked",
    to: "/ranked",
    dot: "#bfd0ca",
    desc: "A live ladder of tracked players. Import any summoner and follow their tier and LP.",
  },
  {
    label: "Solo Queue",
    to: "/me",
    dot: "#d5b9cc",
    desc: "Link your Riot ID and get your own match history with per-game ratings.",
  },
];

function RecentMatchdays() {
  const [matchdays, setMatchdays] = useState<RecentMatchday[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/games/lol/matchdays?status=open,draft&limit=10")
      .then((r) => r.json())
      .then((data) => setMatchdays(data.matchdays ?? []))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="space-y-2">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-16 rounded-2xl bg-surface" />
        ))}
      </div>
    );
  }

  // Show one upcoming matchday per league (the next one by lockAt)
  const byLeague = new Map<string, RecentMatchday>();
  for (const md of [...matchdays].sort((a, b) => a.lockAt - b.lockAt)) {
    if (!byLeague.has(md.leagueName)) byLeague.set(md.leagueName, md);
  }
  const current = [...byLeague.values()];

  if (current.length === 0) return null;

  return (
    <div className="space-y-2">
      {current.map((md) => (
        <Link
          key={md.id}
          to={`/matchdays/${md.id}`}
          className="flex items-center justify-between rounded-2xl border border-line bg-surface px-5 py-3.5 transition-all duration-200"
        >
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-secondary-line bg-secondary-tint">
              <span className="text-[10px] font-medium text-secondary">GW{md.gameweekNumber}</span>
            </div>
            <div>
              <p className="text-ui font-medium text-foreground">{md.leagueName}</p>
              <p className="mt-0.5 text-label text-fg-muted">
                Matchday {md.gameweekNumber} · {md.status}
              </p>
            </div>
          </div>
          <span className="text-sm text-[rgba(190,197,204,0.2)]">→</span>
        </Link>
      ))}
    </div>
  );
}

export function HomePage() {
  return (
    <div className="space-y-28 xl:space-y-36 2xl:space-y-44">
      {/* Hero */}
      <section className="pt-12 xl:pt-20 2xl:pt-28 text-center">
        <Badge
          variant="tone"
          style={{ "--tone": "#bfd0ca" } as CSSProperties}
          className="mb-10 h-auto gap-2 rounded-full px-3 py-1 text-label tracking-wide"
        >
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-secondary" />
          Now live — League of Legends
        </Badge>

        <h1 className="text-[56px] xl:text-[72px] 2xl:text-[88px] font-bold tracking-tight leading-[1.1] mb-5 xl:mb-7">
          <span
            className="block"
            style={{
              background: "linear-gradient(to bottom, var(--color-cream), rgba(242,241,236,0.45))",
              WebkitBackgroundClip: "text",
              WebkitTextFillColor: "transparent",
            }}
          >
            Track, draft,
          </span>
          <span
            className="block"
            style={{
              background: "linear-gradient(to right, var(--color-pink), var(--color-green))",
              WebkitBackgroundClip: "text",
              WebkitTextFillColor: "transparent",
            }}
          >
            compete.
          </span>
        </h1>

        <p className="text-[15px] xl:text-[17px] max-w-lg xl:max-w-xl mx-auto mb-10 xl:mb-12 leading-relaxed text-[rgba(190,197,204,0.55)]">
          Build fantasy rosters of pro players, follow ranked ladders, and
          track your own solo queue matches — League of Legends, all in one
          place.
        </p>

        <div className="flex gap-3 justify-center">
          <Button
            render={<Link to="/leagues" />}
            nativeButton={false}
            size="lg"
            className="rounded-xl bg-primary/10 border-primary/[0.22] text-sm"
          >
            Open Fantasy
          </Button>
          <Button
            render={<a href="/auth/discord" />}
            nativeButton={false}
            variant="ghost"
            size="lg"
            className="rounded-xl text-sm bg-[rgba(210,213,216,0.05)] border-[rgba(210,213,216,0.1)] text-[rgba(210,213,216,0.55)]"
          >
            Sign in with Discord
          </Button>
        </div>
      </section>

      {/* Recent matchdays */}
      <section>
        <p className="eyebrow mb-6">Matches</p>
        <RecentMatchdays />
      </section>

      {/* What's inside */}
      <section>
        <p className="eyebrow mb-6">What's inside</p>
        <div className="grid md:grid-cols-3 gap-3">
          {SECTIONS.map((s) => (
            <Link
              key={s.label}
              to={s.to}
              className="group rounded-2xl border border-line bg-surface p-6 xl:p-8 transition-all duration-300"
            >
              <div className="flex items-center justify-between mb-5">
                <div className="w-1.5 h-1.5 rounded-full" style={{ background: s.dot, opacity: 0.65 }} />
                <svg
                  viewBox="0 0 16 16"
                  fill="none"
                  className="w-4 h-4 text-fg-subtle transition-transform group-hover:translate-x-0.5"
                >
                  <path d="M6 4l4 4-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </div>
              <h3 className="text-ui font-medium mb-2 text-foreground">{s.label}</h3>
              <p className="text-ui leading-relaxed text-[rgba(190,197,204,0.38)]">{s.desc}</p>
            </Link>
          ))}
        </div>
      </section>

      {/* How it works */}
      <section className="rounded-2xl border border-line bg-surface p-8 xl:p-12">
        <p className="eyebrow mb-10">How it works</p>
        <div className="grid md:grid-cols-4 gap-8">
          {STEPS.map((s) => (
            <div key={s.n}>
              <span className="text-label font-mono text-[rgba(191,208,202,0.45)]">{s.n}</span>
              <h3 className="text-ui font-medium mt-3 mb-1.5 text-text-2">{s.title}</h3>
              <p className="text-ui leading-relaxed text-fg-muted">{s.desc}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
