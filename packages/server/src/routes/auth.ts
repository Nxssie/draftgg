import { Hono } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { db, schema } from "@draftgg/db";
import { eq } from "drizzle-orm";
import { encodeJwt, decodeJwt } from "../lib/jwt";
import { isAdmin } from "../lib/admin";

const DISCORD_CLIENT_ID = process.env.DISCORD_CLIENT_ID!;
const DISCORD_CLIENT_SECRET = process.env.DISCORD_CLIENT_SECRET!;
const DISCORD_REDIRECT_URI =
  process.env.DISCORD_REDIRECT_URI || "http://localhost:3001/auth/discord/callback";
const FRONTEND_URL = process.env.FRONTEND_URL || "http://localhost:5173";
const JWT_SECRET = process.env.JWT_SECRET || "dev-secret-change-in-production";
const IS_PROD = process.env.NODE_ENV === "production";
const TOKEN_TTL = 60 * 60 * 24 * 7; // 7 days

export const authRoutes = new Hono();

// ── Types ────────────────────────────────────────────────
export interface AuthUser {
  id: string;
  discordId: string | null;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  role: string;
}

// ── Helper: get current user from cookie ─────────────────
export async function getUser(c: any): Promise<AuthUser | null> {
  const token = getCookie(c, "draftgg_token");
  if (!token) return null;

  const payload = await decodeJwt(token, JWT_SECRET);
  if (!payload?.sub) return null;

  const [user] = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.id, payload.sub as string))
    .limit(1);

  if (!user) return null;
  if ((payload.tv ?? 0) !== (user.tokenVersion ?? 0)) return null;

  return {
    id: user.id,
    discordId: user.discordId,
    username: user.username,
    displayName: user.displayName,
    avatarUrl: user.avatarUrl,
    role: user.role,
  };
}

// ── GET /auth/discord — initiate OAuth ───────────────────
authRoutes.get("/auth/discord", (c) => {
  const state = crypto.randomUUID();
  setCookie(c, "draftgg_oauth_state", state, {
    httpOnly: true,
    secure: IS_PROD,
    sameSite: "Lax",
    path: "/",
    maxAge: 600,
  });

  const url = new URL("https://discord.com/api/oauth2/authorize");
  url.searchParams.set("client_id", DISCORD_CLIENT_ID);
  url.searchParams.set("redirect_uri", DISCORD_REDIRECT_URI);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "identify");
  url.searchParams.set("state", state);

  return c.redirect(url.toString());
});

// ── GET /auth/discord/callback — exchange code for user ──
authRoutes.get("/auth/discord/callback", async (c) => {
  try {
  const code = c.req.query("code");
  const state = c.req.query("state");
  const cookieState = getCookie(c, "draftgg_oauth_state");

  setCookie(c, "draftgg_oauth_state", "", { maxAge: 0, path: "/" });

  if (!state || !cookieState || state !== cookieState) {
    return c.redirect(`${FRONTEND_URL}?error=state_mismatch`);
  }
  if (!code) {
    return c.redirect(`${FRONTEND_URL}?error=no_code`);
  }

  // Exchange code for access token
  const tokenRes = await fetch("https://discord.com/api/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: DISCORD_CLIENT_ID,
      client_secret: DISCORD_CLIENT_SECRET,
      grant_type: "authorization_code",
      code,
      redirect_uri: DISCORD_REDIRECT_URI,
    }),
  });

  const tokenData = await tokenRes.json();
  if (!tokenData.access_token) {
    return c.redirect(`${FRONTEND_URL}?error=token_failed`);
  }

  // Fetch Discord user
  const userRes = await fetch("https://discord.com/api/users/@me", {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });

  const discordUser = await userRes.json();

  const avatarUrl = discordUser.avatar
    ? `https://cdn.discordapp.com/avatars/${discordUser.id}/${discordUser.avatar}.png`
    : null;

  // Upsert user
  await db
    .insert(schema.users)
    .values({
      id: discordUser.id,
      discordId: discordUser.id,
      username: discordUser.username,
      displayName: discordUser.global_name ?? discordUser.username,
      avatarUrl,
    })
    .onConflictDoUpdate({
      target: schema.users.discordId,
      set: {
        username: discordUser.username,
        displayName: discordUser.global_name ?? discordUser.username,
        avatarUrl,
      },
    });

  // Get current token version for JWT
  const [dbUser] = await db
    .select({ tokenVersion: schema.users.tokenVersion })
    .from(schema.users)
    .where(eq(schema.users.discordId, discordUser.id))
    .limit(1);

  const token = await encodeJwt(
    {
      sub: discordUser.id,
      username: discordUser.username,
      tv: dbUser?.tokenVersion ?? 0,
    },
    JWT_SECRET,
    TOKEN_TTL,
  );

  setCookie(c, "draftgg_token", token, {
    httpOnly: true,
    secure: IS_PROD,
    sameSite: "Lax",
    path: "/",
    maxAge: TOKEN_TTL,
  });

  return c.redirect(FRONTEND_URL);
  } catch (err) {
    console.error("❌ /auth/discord/callback error:", err);
    return c.redirect(`${FRONTEND_URL}?error=internal`);
  }
});

// ── GET /api/auth/me ─────────────────────────────────────
authRoutes.get("/api/auth/me", async (c) => {
  const user = await getUser(c);
  if (!user) return c.json({ user: null });
  return c.json({ user: { ...user, isAdmin: isAdmin(user.discordId) } });
});

// ── GET /auth/logout ─────────────────────────────────────
authRoutes.get("/auth/logout", async (c) => {
  const user = await getUser(c);
  if (user) {
    const [current] = await db.select({ tv: schema.users.tokenVersion }).from(schema.users).where(eq(schema.users.id, user.id)).limit(1);
    await db
      .update(schema.users)
      .set({ tokenVersion: (current?.tv ?? 0) + 1 })
      .where(eq(schema.users.id, user.id));
  }
  setCookie(c, "draftgg_token", "", { maxAge: 0, path: "/" });
  return c.redirect(FRONTEND_URL);
});
