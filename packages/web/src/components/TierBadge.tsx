import { useState, useEffect, useCallback } from "react";

export const TIER_COLORS: Record<string, string> = {
  IRON: "#9aa5ab",
  BRONZE: "#b08d57",
  SILVER: "#c0c7cc",
  GOLD: "#e3c565",
  PLATINUM: "#6fd3c9",
  EMERALD: "#5fd38a",
  DIAMOND: "#7ea6f2",
  MASTER: "#c07ef2",
  GRANDMASTER: "#f27e7e",
  CHALLENGER: "#f2e6c9",
};

// Official rank emblem (per tier; the division has no image of its own —
// it renders as text on the emblem). CommunityDragon hosts them since
// Data Dragon does not. The PNGs are 1280×720 with the visible art taking
// only 15–35% of the frame (padding varies per tier), so a plain <img>
// renders the emblem itself tiny — crop to the alpha bounding box instead.
// Every row shares the same nine images, so cache the crop per tier.
const emblemCache = new Map<string, string>();

function EmblemIcon({ tier, onError }: { tier: string; onError: () => void }) {
  const [src, setSrc] = useState<string | null>(null);
  const tierKey = tier.toLowerCase();

  useEffect(() => {
    let cancelled = false;
    const cached = emblemCache.get(tierKey);
    if (cached) {
      setSrc(cached);
      return;
    }

    const url = `https://raw.communitydragon.org/latest/plugins/rcp-fe-lol-static-assets/global/default/images/ranked-emblem/emblem-${tierKey}.png`;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(img, 0, 0);
      const data = ctx.getImageData(0, 0, c.width, c.height).data;
      let minX = c.width, minY = c.height, maxX = 0, maxY = 0;
      for (let y = 0; y < c.height; y++) {
        for (let x = 0; x < c.width; x++) {
          if (data[(y * c.width + x) * 4 + 3] > 8) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      if (maxX <= minX || maxY <= minY) {
        if (!cancelled) onError();
        return;
      }
      const pad = 4; // breathing room so the art doesn't touch the badge edge
      const crop = document.createElement("canvas");
      crop.width = maxX - minX + pad * 2;
      crop.height = maxY - minY + pad * 2;
      const cropCtx = crop.getContext("2d");
      if (!cropCtx) return;
      cropCtx.drawImage(img, minX - pad, minY - pad, crop.width, crop.height, 0, 0, crop.width, crop.height);
      const cropped = crop.toDataURL();
      emblemCache.set(tierKey, cropped);
      if (!cancelled) setSrc(cropped);
    };
    img.onerror = () => { if (!cancelled) onError(); };
    img.src = url;
    return () => { cancelled = true; };
  }, [tierKey, onError]);

  if (!src) {
    return <div className="h-12 w-20 rounded" style={{ background: "rgba(255,255,255,0.03)" }} />;
  }
  // Fixed box so every tier has the same footprint — the art (transparent
  // PNG) keeps its natural aspect, centered, instead of varying in width.
  return <img src={src} alt={`${tier} emblem`} className="h-12 w-20 object-contain rounded" />;
}

export function TierBadge({ tier, division, leaguePoints }: { tier: string; division: string; leaguePoints: number }) {
  const color = TIER_COLORS[tier.toUpperCase()] ?? "rgba(190,197,204,0.5)";
  const [broken, setBroken] = useState(false);
  const handleBroken = useCallback(() => setBroken(true), []);

  if (broken) {
    return (
      <div className="shrink-0 rounded-lg border px-2 py-1.5 text-center w-full"
        style={{ background: `${color}14`, borderColor: `${color}33` }}>
        <p className="text-[12px] font-semibold leading-none" style={{ color }}>
          {tier} {division}
        </p>
        <p className="text-[10px] mt-1 font-mono" style={{ color: "rgba(190,197,204,0.4)" }}>
          {leaguePoints} LP
        </p>
      </div>
    );
  }

  return (
    <div className="relative group shrink-0 flex flex-col items-center gap-1">
      <EmblemIcon tier={tier} onError={handleBroken} />
      <p className="text-[10px] font-mono leading-none" style={{ color: "rgba(190,197,204,0.4)" }}>
        {leaguePoints} LP
      </p>
      {/* The in-image division text is unreadable at this size; repeat it on hover */}
      <div
        className="absolute left-1/2 top-full mt-2 -translate-x-1/2 z-20 whitespace-nowrap rounded-md border px-2.5 py-1 text-[11px] font-semibold opacity-0 group-hover:opacity-100 pointer-events-none transition-opacity"
        style={{ background: "#08080f", borderColor: `${color}40`, color, boxShadow: "0 8px 24px rgba(0,0,0,0.45)" }}
      >
        {tier} {division}
      </div>
    </div>
  );
}
