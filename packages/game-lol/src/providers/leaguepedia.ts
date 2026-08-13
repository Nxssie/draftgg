import type { StatsProvider, StatsCapability, RosterEntry, KvStorePort } from "@draftgg/core";
import { aggregateSeriesStats, InMemoryKvStore } from "@draftgg/core";

/**
 * Throttles Cargo API calls to Leaguepedia's configured anon/IP limit
 * (5 requests / 60s, per `action=query&meta=userinfo&uiprop=ratelimits`),
 * plus a minimum spacing between requests. Shared across all provider
 * instances/jobs in the process so concurrent job runs can't jointly
 * exceed the limit.
 */
export class CargoRateLimiter {
  private readonly timestamps: number[] = [];
  private chain: Promise<void> = Promise.resolve();

  constructor(
    private readonly maxCalls: number,
    private readonly windowMs: number,
    private readonly minDelayMs: number,
  ) {}

  async acquire(): Promise<void> {
    const wait = this.chain.then(() => this.reserveSlot());
    this.chain = wait.catch(() => {});
    await wait;
  }

  private async reserveSlot(): Promise<void> {
    const cutoff = Date.now() - this.windowMs;
    while (this.timestamps.length && this.timestamps[0] <= cutoff) {
      this.timestamps.shift();
    }

    let waitMs = 0;
    if (this.timestamps.length >= this.maxCalls) {
      waitMs = Math.max(waitMs, this.timestamps[0] + this.windowMs - Date.now());
    }
    const lastCall = this.timestamps[this.timestamps.length - 1];
    if (lastCall !== undefined) {
      waitMs = Math.max(waitMs, lastCall + this.minDelayMs - Date.now());
    }
    if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));

    this.timestamps.push(Date.now());
  }
}

const cargoRateLimiter = new CargoRateLimiter(5, 60_000, 1_000);

/**
 * Trips immediately on the first "ratelimited" response and blocks all further
 * cargo-query calls for a long cooldown, instead of letting the rest of a
 * roster/schedule sync keep hammering an already-rate-limited endpoint.
 *
 * Why so aggressive: MediaWiki's rate-limit counter has a known bug where
 * repeated hits (even rejected ones) can keep pushing its expiry forward
 * instead of decaying after the documented 60s window (see
 * https://phabricator.wikimedia.org/T246991). Every extra call while blocked
 * risks extending the cooldown further, so we stop touching the API entirely
 * as soon as we see one rate-limit response, rather than retrying sooner.
 */
const CIRCUIT_BREAKER_KEY = "leaguepedia-circuit-breaker-opened-at";

export class RateLimitCircuitBreaker {
  private openedAt: number | null = null;

  constructor(
    private readonly cooldownMs: number,
    private store: KvStorePort = new InMemoryKvStore(),
  ) {}

  /** Wired by the composition root so the cooldown survives a worker restart. */
  setStore(store: KvStorePort): void {
    this.store = store;
  }

  async assertClosed(): Promise<void> {
    const stored = await this.store.get(CIRCUIT_BREAKER_KEY);
    if (stored !== null) this.openedAt = stored;

    if (this.openedAt === null) return;
    const remainingMs = this.openedAt + this.cooldownMs - Date.now();
    if (remainingMs <= 0) {
      this.openedAt = null;
      return;
    }
    throw new Error(
      `Leaguepedia circuit breaker open — skipping cargo-query for ${Math.ceil(remainingMs / 60_000)} more minute(s)`,
    );
  }

  async trip(): Promise<void> {
    this.openedAt = Date.now();
    await this.store.set(CIRCUIT_BREAKER_KEY, this.openedAt, this.cooldownMs);
  }
}

const cargoCircuitBreaker = new RateLimitCircuitBreaker(6 * 60 * 60 * 1000); // 6h cooldown

/** Wired by the composition root so the cooldown survives a worker restart. */
export function setLeaguepediaCircuitBreakerStore(store: KvStorePort): void {
  cargoCircuitBreaker.setStore(store);
}

/**
 * Logs into Leaguepedia via a Bot Password (Special:BotPasswords) so cargo-query
 * runs as an authenticated user instead of the heavily-limited anon/IP tier.
 * MediaWiki's `fetch` has no cookie jar, so session cookies are captured and
 * replayed by hand. Optional: with no credentials configured, requests stay
 * anonymous and rely solely on CargoRateLimiter.
 * Ref: https://www.mediawiki.org/wiki/Manual:Bot_passwords
 */
class LeaguepediaSession {
  private cookie: string | null = null;
  private loginPromise: Promise<void> | null = null;

  constructor(
    private readonly baseUrl: string,
    private readonly userAgent: string,
    private readonly username: string | undefined,
    private readonly password: string | undefined,
  ) {}

  get isConfigured(): boolean {
    return Boolean(this.username && this.password);
  }

  async cookieHeader(): Promise<string | undefined> {
    if (!this.isConfigured) return undefined;
    if (!this.cookie) await this.login();
    return this.cookie ?? undefined;
  }

  invalidate(): void {
    this.cookie = null;
  }

  private async login(): Promise<void> {
    if (!this.loginPromise) {
      this.loginPromise = this.performLogin().finally(() => {
        this.loginPromise = null;
      });
    }
    await this.loginPromise;
  }

  private async performLogin(): Promise<void> {
    const tokenRes = await fetch(`${this.baseUrl}?action=query&meta=tokens&type=login&format=json`, {
      headers: { "User-Agent": this.userAgent },
    });
    const tokenCookies = extractCookies(tokenRes);
    const tokenData = (await tokenRes.json()) as { query?: { tokens?: { logintoken?: string } } };
    const loginToken = tokenData.query?.tokens?.logintoken;
    if (!loginToken) throw new Error("Leaguepedia login failed: could not fetch login token");

    const loginRes = await fetch(`${this.baseUrl}?action=login&format=json`, {
      method: "POST",
      headers: {
        "User-Agent": this.userAgent,
        "Content-Type": "application/x-www-form-urlencoded",
        Cookie: tokenCookies,
      },
      body: new URLSearchParams({
        lgname: this.username!,
        lgpassword: this.password!,
        lgtoken: loginToken,
      }),
    });
    const loginCookies = extractCookies(loginRes);
    const loginData = (await loginRes.json()) as { login?: { result?: string; reason?: string } };
    if (loginData.login?.result !== "Success") {
      throw new Error(
        `Leaguepedia login failed: ${loginData.login?.result ?? "unknown"} — ${loginData.login?.reason ?? ""}`,
      );
    }

    this.cookie = mergeCookies(tokenCookies, loginCookies);
  }
}

// Escape a value interpolated into a Cargo `where` clause. Values here
// originate from our own DB (team/split names sourced from external
// providers), so treat them as untrusted input rather than assuming they're
// safe just because they didn't come directly from an HTTP request.
function escapeCargoValue(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/["']/g, "\\$&");
}

function extractCookies(res: Response): string {
  const raw =
    typeof res.headers.getSetCookie === "function"
      ? res.headers.getSetCookie()
      : [res.headers.get("set-cookie") ?? ""].filter(Boolean);
  return raw.map((c) => c.split(";")[0]).join("; ");
}

function mergeCookies(...jars: string[]): string {
  const merged = new Map<string, string>();
  for (const jar of jars) {
    for (const pair of jar.split(";").map((p) => p.trim()).filter(Boolean)) {
      const [key, value] = pair.split("=");
      if (key) merged.set(key, value ?? "");
    }
  }
  return [...merged.entries()].map(([key, value]) => `${key}=${value}`).join("; ");
}

// Leaguepedia's Teams.Region values, keyed by our internal league slug.
// Only regional leagues have a fixed roster — see fetchRosters.
const LEAGUEPEDIA_REGION_BY_LEAGUE: Record<string, string> = {
  lec: "Europe",
  lcs: "North America",
  lck: "Korea",
  lpl: "China",
};

/**
 * LeaguepediaProvider — fetches schedules, splits, and rosters via the
 * Cargo API (MediaWiki extension). Primary source for catalog data in phase 1.
 * Attribution: CC-BY-SA (Leaguepedia / Fandom).
 *
 * Uses the `poro` wrapper pattern (Cargo query syntax).
 * Ref: https://lol.fandom.com/wiki/Module:CargoQuery
 */
export class LeaguepediaProvider implements StatsProvider {
  readonly providerId = "leaguepedia";
  readonly source = "leaguepedia" as const;
  readonly capabilities: StatsCapability[] = ["schedule", "rosters", "finalStats"];

  private readonly baseUrl = "https://lol.fandom.com/api.php";
  private readonly userAgent = "DraftGG/0.1.0 (fantasy-esports; contact:draftgg@example.com)";
  private readonly session = new LeaguepediaSession(
    this.baseUrl,
    this.userAgent,
    process.env.LEAGUEPEDIA_BOT_USERNAME,
    process.env.LEAGUEPEDIA_BOT_PASSWORD,
  );

  private async cargoQuery(params: URLSearchParams): Promise<Record<string, unknown>> {
    await cargoCircuitBreaker.assertClosed();
    await cargoRateLimiter.acquire();
    const cookie = await this.session.cookieHeader();
    const headers: Record<string, string> = { "User-Agent": this.userAgent };
    if (cookie) headers.Cookie = cookie;

    const res = await fetch(`${this.baseUrl}?${params}`, { headers });
    if (!res.ok) throw new Error(`Leaguepedia request failed: ${res.status}`);

    const data = (await res.json()) as Record<string, unknown>;
    if (data.error) {
      const error = data.error as { code: string; info: string };
      if (error.code === "notloggedin" || error.code === "assertuserfailed") this.session.invalidate();
      if (error.code === "ratelimited") await cargoCircuitBreaker.trip();
      throw new Error(`Leaguepedia request failed: ${error.code} — ${error.info}`);
    }
    return data;
  }

  async fetchSchedule(splitId: string): Promise<unknown> {
    const params = new URLSearchParams({
      action: "cargoquery",
      format: "json",
      origin: "*",
      tables: "Matches,Teams",
      fields: "Matches.GameId,Matches.Team1,Matches.Team2,Matches.DateTime_UTC,Matches.BestOf,Matches.Winner",
      where: `Matches split = '${escapeCargoValue(splitId)}'`,
      limit: "500",
      join: "Matches.Team1 = Teams.Name",
    });

    const data = await this.cargoQuery(params);
    return data.cargoquery ?? [];
  }

  async fetchRosters(leagueId: string): Promise<RosterEntry[]> {
    // International events (MSI, Worlds) have no fixed regional roster — their
    // participants are already covered by their home leagues' own sync.
    const region = LEAGUEPEDIA_REGION_BY_LEAGUE[leagueId.toLowerCase()];
    if (!region) return [];

    const params = new URLSearchParams({
      action: "cargoquery",
      format: "json",
      origin: "*",
      tables: "Teams,Tenures=Ten",
      join_on: "Teams._pageName=Ten.Team",
      fields: "Ten.Player=Player,Teams.Name=Team,Ten.Role=Role",
      where: `Teams.Region="${escapeCargoValue(region)}" AND Ten._pageName IS NOT NULL AND Ten.IsCurrent="1"`,
      limit: "500",
    });

    const data = await this.cargoQuery(params);
    const rows = (data.cargoquery as Array<{ title?: Record<string, string> }>) ?? [];
    return rows
      .map((row) => row.title ?? {})
      .filter((row) => row.Team && row.Player)
      .map((row) => ({ team: row.Team, player: row.Player, role: row.Role ?? "" }));
  }

  /**
   * Final boxscore stats via the ScoreboardPlayers Cargo table, since the
   * lolesports unofficial feed's detailed-stats endpoints (feed.leagueoflegends.com,
   * watch.lolesports.com) have been decommissioned. Leaguepedia doesn't share
   * lolesports's match/game IDs, so callers must resolve the match by teams +
   * approximate date instead of an opaque ID (see stats-fetch.ts).
   * Aggregates across all games in a BO3/BO5 series (same pair of teams within
   * a day of the given date); win is capped at 1 (series win, not per-game).
   */
  async fetchFinalStatsByTeams(
    team1: string,
    team2: string,
    dateUtc: number,
  ): Promise<Record<string, unknown>> {
    const toSqlDatetime = (unixSeconds: number) =>
      new Date(unixSeconds * 1000).toISOString().slice(0, 19).replace("T", " ");
    const from = toSqlDatetime(dateUtc - 24 * 3600);
    const to = toSqlDatetime(dateUtc + 24 * 3600);
    const t1 = escapeCargoValue(team1);
    const t2 = escapeCargoValue(team2);

    const params = new URLSearchParams({
      action: "cargoquery",
      format: "json",
      origin: "*",
      tables: "ScoreboardPlayers",
      fields:
        "ScoreboardPlayers.Name=Name,ScoreboardPlayers.Kills=Kills,ScoreboardPlayers.Deaths=Deaths," +
        "ScoreboardPlayers.Assists=Assists,ScoreboardPlayers.CS=CS,ScoreboardPlayers.Gold=Gold," +
        "ScoreboardPlayers.DamageToChampions=DamageToChampions,ScoreboardPlayers.VisionScore=VisionScore," +
        "ScoreboardPlayers.Pentakills=Pentakills,ScoreboardPlayers.PlayerWin=PlayerWin",
      where:
        `((ScoreboardPlayers.Team="${t1}" AND ScoreboardPlayers.TeamVs="${t2}") OR ` +
        `(ScoreboardPlayers.Team="${t2}" AND ScoreboardPlayers.TeamVs="${t1}")) AND ` +
        `ScoreboardPlayers.DateTime_UTC >= "${from}" AND ScoreboardPlayers.DateTime_UTC <= "${to}"`,
      limit: "100",
    });

    const data = await this.cargoQuery(params);
    const rows = (data.cargoquery as Array<{ title?: Record<string, string> }>) ?? [];

    const gamesByHandle = new Map<string, Record<string, number>[]>();
    for (const row of rows) {
      const t = row.title ?? {};
      const handle = t.Name;
      if (!handle) continue;

      const gameStats: Record<string, number> = {
        kills: Number(t.Kills ?? 0),
        deaths: Number(t.Deaths ?? 0),
        assists: Number(t.Assists ?? 0),
        cs: Number(t.CS ?? 0),
        goldEarned: Number(t.Gold ?? 0),
        damageDealtToChampions: Number(t.DamageToChampions ?? 0),
        visionScore: Number(t.VisionScore ?? 0),
        pentaKills: Number(t.Pentakills ?? 0),
        win: t.PlayerWin === "Yes" ? 1 : 0,
      };

      const list = gamesByHandle.get(handle) ?? [];
      list.push(gameStats);
      gamesByHandle.set(handle, list);
    }

    const playerStats = [...gamesByHandle.entries()].map(([handle, games]) => ({
      participantId: handle,
      handle,
      stats: aggregateSeriesStats(games),
    }));

    return { playerStats };
  }

  async fetchLiveStats(_matchId: string): Promise<Record<string, unknown>> {
    throw new Error("Leaguepedia does not provide live stats");
  }

  async fetchFinalStats(_matchId: string): Promise<Record<string, unknown>> {
    throw new Error("Leaguepedia final stats require fetchFinalStatsByTeams (team names + date)");
  }
}
