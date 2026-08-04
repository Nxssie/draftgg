import { Hono } from "hono";
import { getUser } from "./auth";
import { isAdmin } from "../lib/admin";

/**
 * Admin endpoints for the API (Discord allowlist, see lib/admin.ts). Every
 * /api/admin/* path forwards to the worker's /admin/* surface, which nginx
 * never proxies — the worker owns the logic, this route only checks admin
 * identity and passes method, query and body through.
 */
const WORKER_URL = process.env.WORKER_URL || "http://localhost:3002";

export const adminRoutes = new Hono();

adminRoutes.use("/api/admin/*", async (c, next) => {
  const user = await getUser(c);
  if (!user) return c.json({ error: "Login required" }, 401);
  if (!isAdmin(user.discordId)) return c.json({ error: "Not an admin" }, 403);
  return next();
});

adminRoutes.all("/api/admin/:path", async (c) => {
  const query = c.req.query();
  const qs = Object.keys(query).length > 0 ? `?${new URLSearchParams(query)}` : "";
  const isBodyless = c.req.method === "GET" || c.req.method === "HEAD";
  const body = isBodyless
    ? undefined
    : JSON.stringify(await c.req.json().catch(() => ({})));

  let res;
  try {
    res = await fetch(`${WORKER_URL}/admin/${c.req.param("path")}${qs}`, {
      method: c.req.method,
      headers: {
        "Content-Type": "application/json",
        ...(process.env.ADMIN_SECRET
          ? { Authorization: `Bearer ${process.env.ADMIN_SECRET}` }
          : {}),
      },
      body,
    });
  } catch {
    return c.json({ error: `Worker unreachable at ${WORKER_URL}` }, 502);
  }

  const data = await res.json().catch(() => null);
  return c.json(data, res.status);
});
