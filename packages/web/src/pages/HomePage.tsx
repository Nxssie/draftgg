import { useState, useEffect } from "react";
import { Link } from "react-router-dom";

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
          <div key={i} className="h-16 rounded-2xl animate-pulse" style={{ background: "rgba(255,255,255,0.02)" }} />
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
          className="flex items-center justify-between rounded-2xl px-5 py-3.5 border transition-all duration-200"
          style={{
            background: "rgba(255,255,255,0.02)",
            borderColor: "rgba(255,255,255,0.055)",
          }}
        >
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg flex items-center justify-center border"
              style={{
                background: "rgba(191,208,202,0.08)",
                borderColor: "rgba(191,208,202,0.18)",
              }}>
              <span className="text-[10px] font-medium" style={{ color: "#bfd0ca" }}>
                GW{md.gameweekNumber}
              </span>
            </div>
            <div>
              <p className="text-[13px] font-medium" style={{ color: "#d2d5d8" }}>
                {md.leagueName}
              </p>
              <p className="text-[11px] mt-0.5" style={{ color: "rgba(190,197,204,0.35)" }}>
                Matchday {md.gameweekNumber} · {md.status}
              </p>
            </div>
          </div>
          <span className="text-sm" style={{ color: "rgba(190,197,204,0.2)" }}>
            →
          </span>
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
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-[11px] tracking-wide mb-10 border"
          style={{ background: "rgba(191,208,202,0.07)", borderColor: "rgba(191,208,202,0.18)", color: "#bfd0ca" }}>
          <span className="w-1.5 h-1.5 rounded-full animate-pulse" style={{ background: "#bfd0ca" }} />
          Now live — League of Legends
        </div>

        <h1 className="text-[56px] xl:text-[72px] 2xl:text-[88px] font-bold tracking-tight leading-[1.1] mb-5 xl:mb-7">
          <span className="block" style={{
            background: "linear-gradient(to bottom, #f2f1ec, rgba(242,241,236,0.45))",
            WebkitBackgroundClip: "text",
            WebkitTextFillColor: "transparent",
          }}>
            Track, draft,
          </span>
          <span className="block" style={{
            background: "linear-gradient(to right, #d5b9cc, #bfd0ca)",
            WebkitBackgroundClip: "text",
            WebkitTextFillColor: "transparent",
          }}>
            compete.
          </span>
        </h1>

        <p className="text-[15px] xl:text-[17px] max-w-lg xl:max-w-xl mx-auto mb-10 xl:mb-12 leading-relaxed"
          style={{ color: "rgba(190,197,204,0.55)" }}>
          Build fantasy rosters of pro players, follow ranked ladders, and
          track your own solo queue matches — League of Legends, all in one
          place.
        </p>

        <div className="flex gap-3 justify-center">
          <Link to="/leagues" className="px-5 py-2.5 rounded-xl text-sm font-medium border transition-all"
            style={{ background: "rgba(213,185,204,0.1)", borderColor: "rgba(213,185,204,0.22)", color: "#d5b9cc" }}>
            Open Fantasy
          </Link>
          <a href="/auth/discord" className="px-5 py-2.5 rounded-xl text-sm font-medium border transition-all"
            style={{ background: "rgba(210,213,216,0.05)", borderColor: "rgba(210,213,216,0.1)", color: "rgba(210,213,216,0.55)" }}>
            Sign in with Discord
          </a>
        </div>
      </section>

      {/* Recent matchdays */}
      <section>
        <p className="text-[10px] uppercase tracking-[0.18em] mb-6" style={{ color: "rgba(190,197,204,0.28)" }}>
          Matches
        </p>
        <RecentMatchdays />
      </section>

      {/* What's inside */}
      <section>
        <p className="text-[10px] uppercase tracking-[0.18em] mb-6"
          style={{ color: "rgba(190,197,204,0.28)" }}>
          What's inside
        </p>
        <div className="grid md:grid-cols-3 gap-3">
          {SECTIONS.map((s) => (
            <Link key={s.label} to={s.to}
              className="rounded-2xl p-6 xl:p-8 border transition-all duration-300 group"
              style={{ background: "rgba(255,255,255,0.02)", borderColor: "rgba(255,255,255,0.055)" }}>
              <div className="flex items-center justify-between mb-5">
                <div className="w-1.5 h-1.5 rounded-full" style={{ background: s.dot, opacity: 0.65 }} />
                <svg viewBox="0 0 16 16" fill="none" className="w-4 h-4 transition-transform group-hover:translate-x-0.5"
                  style={{ color: "rgba(190,197,204,0.3)" }}>
                  <path d="M6 4l4 4-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </div>
              <h3 className="text-[13px] font-medium mb-2" style={{ color: "#d2d5d8" }}>{s.label}</h3>
              <p className="text-[13px] leading-relaxed" style={{ color: "rgba(190,197,204,0.38)" }}>{s.desc}</p>
            </Link>
          ))}
        </div>
      </section>

      {/* How it works */}
      <section className="rounded-2xl p-8 xl:p-12 border"
        style={{ background: "rgba(255,255,255,0.02)", borderColor: "rgba(255,255,255,0.055)" }}>
        <p className="text-[10px] uppercase tracking-[0.18em] mb-10"
          style={{ color: "rgba(190,197,204,0.28)" }}>
          How it works
        </p>
        <div className="grid md:grid-cols-4 gap-8">
          {STEPS.map((s) => (
            <div key={s.n}>
              <span className="text-[11px] font-mono" style={{ color: "rgba(191,208,202,0.45)" }}>{s.n}</span>
              <h3 className="text-[13px] font-medium mt-3 mb-1.5" style={{ color: "#bec5cc" }}>{s.title}</h3>
              <p className="text-[13px] leading-relaxed" style={{ color: "rgba(190,197,204,0.35)" }}>{s.desc}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
