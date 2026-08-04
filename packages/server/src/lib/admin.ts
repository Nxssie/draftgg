/**
 * Admin identity for the API — the one sanctioned use of ADMIN_DISCORD_IDS
 * (users.role is never checked anywhere). Comma-separated Discord ids.
 */
const ADMIN_DISCORD_IDS = new Set(
  (process.env.ADMIN_DISCORD_IDS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
);

export function isAdmin(discordId: string | null): boolean {
  return !!discordId && ADMIN_DISCORD_IDS.has(discordId);
}
