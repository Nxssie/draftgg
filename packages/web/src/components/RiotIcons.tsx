import { useEffect, useState } from "react";

/** Latest published Data Dragon version, fetched once per page and shared across every icon. */
export function useDdragonVersion(): string | null {
  const [version, setVersion] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("https://ddragon.leagueoflegends.com/api/versions.json")
      .then((r) => r.json())
      .then((versions: string[]) => {
        if (!cancelled) setVersion(versions[0] ?? null);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  return version;
}

// Riot's championName differs from the Data Dragon file name in a few cases.
const DDRAGON_NAME_FIXES: Record<string, string> = {
  FiddleSticks: "Fiddlesticks",
};

// ddragon publishes one version per patch as "<major>.<minor>.1"; freshly shipped
// patches may lag a few hours, so callers fall back to the latest published version.
export function ddragonPatchVersion(patch: string, latestVersion: string | null): string | null {
  return patch ? `${patch.split(".").slice(0, 2).join(".")}.1` : latestVersion;
}

export function ChampionIcon({
  championName,
  patch,
  win,
  latestVersion,
}: {
  championName: string;
  patch: string;
  win: boolean;
  latestVersion: string | null;
}) {
  const [useFallback, setUseFallback] = useState(false);
  const [broken, setBroken] = useState(false);

  const name = DDRAGON_NAME_FIXES[championName] ?? championName;
  const version = useFallback ? latestVersion : ddragonPatchVersion(patch, latestVersion);

  const border = win ? "rgba(74,222,128,0.25)" : "rgba(248,113,113,0.25)";

  if (!version || broken) {
    return (
      <div className="w-10 h-10 shrink-0 rounded-lg flex items-center justify-center border"
        style={{ background: win ? "rgba(74,222,128,0.08)" : "rgba(248,113,113,0.08)", borderColor: border }}>
        <span className="text-[13px] font-semibold uppercase" style={{ color: win ? "#86efac" : "#fca5a5" }}>
          {championName[0]?.toUpperCase()}
        </span>
      </div>
    );
  }

  return (
    <img
      src={`https://ddragon.leagueoflegends.com/cdn/${version}/img/champion/${name}.png`}
      alt={championName}
      title={championName}
      loading="lazy"
      className="w-10 h-10 shrink-0 rounded-lg border object-cover"
      style={{ borderColor: border }}
      onError={() => {
        if (!useFallback && latestVersion && latestVersion !== version) setUseFallback(true);
        else setBroken(true);
      }}
    />
  );
}

export function ItemIcon({
  itemId,
  patch,
  latestVersion,
  size = 32,
}: {
  itemId: number;
  patch: string;
  latestVersion: string | null;
  size?: number;
}) {
  const [useFallback, setUseFallback] = useState(false);
  const [broken, setBroken] = useState(false);
  const version = useFallback ? latestVersion : ddragonPatchVersion(patch, latestVersion);

  if (!version || broken) {
    return (
      <div className="shrink-0 rounded-md border"
        style={{ width: size, height: size, background: "rgba(255,255,255,0.03)", borderColor: "rgba(255,255,255,0.08)" }} />
    );
  }

  return (
    <img
      src={`https://ddragon.leagueoflegends.com/cdn/${version}/img/item/${itemId}.png`}
      alt={`Item ${itemId}`}
      loading="lazy"
      className="shrink-0 rounded-md border"
      style={{ width: size, height: size, borderColor: "rgba(255,255,255,0.08)" }}
      onError={() => {
        if (!useFallback && latestVersion && latestVersion !== version) setUseFallback(true);
        else setBroken(true);
      }}
    />
  );
}
