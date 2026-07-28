import { Link } from "react-router-dom";

const STEPS = [
  { n: "01", title: "Join a League", desc: "Create or join a private league with friends via invite code." },
  { n: "02", title: "Draft Your Roster", desc: "Pick 5 pro players within your salary cap before each matchday." },
  { n: "03", title: "Watch Pros Play", desc: "Your players earn points based on real match performance." },
  { n: "04", title: "Climb the Board", desc: "Compare scores weekly and on the overall season leaderboard." },
];

const FEATURES = [
  { label: "Multi-Game", description: "League of Legends at launch, with CS2, Valorant, and Rocket League coming soon.", dot: "#bfd0ca" },
  { label: "Private Leagues", description: "Create leagues with friends, set your own rules, and compete for bragging rights.", dot: "#d5b9cc" },
  { label: "Real Stats", description: "Players score points based on real pro match performance — kills, assists, objectives, and more.", dot: "#bfd0ca" },
];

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
            Fantasy Esports,
          </span>
          <span className="block" style={{
            background: "linear-gradient(to right, #d5b9cc, #bfd0ca)",
            WebkitBackgroundClip: "text",
            WebkitTextFillColor: "transparent",
          }}>
            done right.
          </span>
        </h1>

        <p className="text-[15px] xl:text-[17px] max-w-lg xl:max-w-xl mx-auto mb-10 xl:mb-12 leading-relaxed"
          style={{ color: "rgba(190,197,204,0.55)" }}>
          Build rosters of professional players, score points from real match
          performance, and compete with friends or the world.
        </p>

        <div className="flex gap-3 justify-center">
          <Link to="/leagues" className="px-5 py-2.5 rounded-xl text-sm font-medium border transition-all"
            style={{ background: "rgba(213,185,204,0.1)", borderColor: "rgba(213,185,204,0.22)", color: "#d5b9cc" }}>
            Browse Leagues
          </Link>
          <a href="/auth/discord" className="px-5 py-2.5 rounded-xl text-sm font-medium border transition-all"
            style={{ background: "rgba(210,213,216,0.05)", borderColor: "rgba(210,213,216,0.1)", color: "rgba(210,213,216,0.55)" }}>
            Sign in with Discord
          </a>
        </div>
      </section>

      {/* Features */}
      <section>
        <p className="text-[10px] uppercase tracking-[0.18em] mb-6"
          style={{ color: "rgba(190,197,204,0.28)" }}>
          Features
        </p>
        <div className="grid md:grid-cols-3 gap-3">
          {FEATURES.map((f) => (
            <div key={f.label} className="rounded-2xl p-6 xl:p-8 border transition-all duration-300"
              style={{ background: "rgba(255,255,255,0.02)", borderColor: "rgba(255,255,255,0.055)" }}>
              <div className="w-1.5 h-1.5 rounded-full mb-5" style={{ background: f.dot, opacity: 0.65 }} />
              <h3 className="text-[13px] font-medium mb-2" style={{ color: "#d2d5d8" }}>{f.label}</h3>
              <p className="text-[13px] leading-relaxed" style={{ color: "rgba(190,197,204,0.38)" }}>{f.description}</p>
            </div>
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
