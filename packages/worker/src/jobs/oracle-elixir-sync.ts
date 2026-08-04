import { createHash, createSign } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Redis from "ioredis";
import type { QueuePort } from "@draftgg/core";
import { importOracleElixirStats } from "./import-oracle-elixir";

/**
 * oracle-elixir.sync — nightly pull of the Oracle's Elixir season CSV from the
 * public Google Drive folder, then import via importOracleElixirStats.
 *
 * Why not a StatsProvider: Oracle's Elixir publishes batch CSVs with days of
 * delay, so there is nothing to query per match at fetch time. The import
 * writes straight into player_match_stats and enqueues scoring, which covers
 * finalStats backfill (Leaguepedia gaps) and historical data for price seeding.
 *
 * Download paths:
 * - GOOGLE_DRIVE_API_KEY set → Drive API v3 (files.get?alt=media), plus a cheap
 *   modifiedTime pre-check so unchanged files are skipped without downloading.
 * - No key → anonymous uc?export=download. Works but can hit Drive's public
 *   per-file download quota ("Quota exceeded" HTML page) — detected and thrown
 *   so BullMQ retries later; the next daily run picks it up anyway.
 *
 * State lives in Redis (content hash + modifiedTime per file id) so restarts
 * don't reimport unchanged data.
 */

/** Drive's per-file public download quota is exhausted (resets daily). */
export class DriveQuotaExceededError extends Error {}

// ── Copy credentials (quota fallback) ────────────────────
// The public quota sits on the owner's file, so no consumer-side credential
// avoids it — but files.copy makes a *new* file the caller owns, which has no
// public quota (rclone's workaround for popular shared files).
// Two credential flavours, checked in order:
// 1. OAuth refresh token of a real Google account — the copy lives in their
//    My Drive. The only option for consumer (free) accounts.
// 2. Service account — needs Google Workspace: SAs own no storage quota, so
//    the copy must land in a Shared Drive folder (GOOGLE_DRIVE_COPY_FOLDER_ID).

interface ServiceAccountKey {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

function loadServiceAccount(): ServiceAccountKey | null {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (!raw) return null;
  const parsed = JSON.parse(raw) as Partial<ServiceAccountKey>;
  if (!parsed.client_email || !parsed.private_key) {
    throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON is missing client_email or private_key");
  }
  return parsed as ServiceAccountKey;
}

interface OAuthCredential {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}

function loadOAuthCredential(): OAuthCredential | null {
  const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  const refreshToken = process.env.GOOGLE_OAUTH_REFRESH_TOKEN;
  if (!clientId || !clientSecret || !refreshToken) return null;
  return { clientId, clientSecret, refreshToken };
}

let cachedToken: { token: string; expiresAt: number } | null = null;

async function oauthAccessToken(cred: OAuthCredential): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken.token;

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: cred.clientId,
      client_secret: cred.clientSecret,
      refresh_token: cred.refreshToken,
      grant_type: "refresh_token",
    }),
  });
  if (!res.ok) throw new Error(`OAuth token refresh failed: HTTP ${res.status}`);

  const data = (await res.json()) as { access_token: string; expires_in: number };
  cachedToken = { token: data.access_token, expiresAt: Date.now() + data.expires_in * 1000 };
  return cachedToken.token;
}

async function serviceAccountToken(sa: ServiceAccountKey): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken.token;

  const now = Math.floor(Date.now() / 1000);
  const tokenUri = sa.token_uri ?? "https://oauth2.googleapis.com/token";
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const unsigned =
    `${b64({ alg: "RS256", typ: "JWT" })}.` +
    b64({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/drive", aud: tokenUri, iat: now, exp: now + 3600 });

  const sign = createSign("RSA-SHA256");
  sign.update(unsigned);
  const jwt = `${unsigned}.${sign.sign(sa.private_key, "base64url")}`;

  const res = await fetch(tokenUri, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt,
    }),
  });
  if (!res.ok) throw new Error(`Service account token exchange failed: HTTP ${res.status}`);

  const data = (await res.json()) as { access_token: string; expires_in: number };
  cachedToken = { token: data.access_token, expiresAt: Date.now() + data.expires_in * 1000 };
  return cachedToken.token;
}

/** Auth header for the copy fallback, or null when no credential is configured. */
async function copyAuthHeader(): Promise<{ Authorization: string } | null> {
  const oauth = loadOAuthCredential();
  if (oauth) return { Authorization: `Bearer ${await oauthAccessToken(oauth)}` };
  const sa = loadServiceAccount();
  if (sa) return { Authorization: `Bearer ${await serviceAccountToken(sa)}` };
  return null;
}

/** Copy the public file with the configured credential, download the copy, delete it. */
async function downloadViaServerCopy(fileId: string, destPath: string): Promise<void> {
  const auth = await copyAuthHeader();
  if (!auth) {
    throw new Error(
      "no copy credential configured — set GOOGLE_OAUTH_* (consumer accounts) or GOOGLE_SERVICE_ACCOUNT_JSON + GOOGLE_DRIVE_COPY_FOLDER_ID (Workspace shared drives)",
    );
  }

  // OAuth copies land in the user's My Drive root; SA copies need a shared
  // drive folder (SAs own no storage quota).
  const parents = loadOAuthCredential()
    ? undefined
    : [process.env.GOOGLE_DRIVE_COPY_FOLDER_ID ?? ""].filter(Boolean);

  const copyRes = await fetch(
    `https://www.googleapis.com/drive/v3/files/${fileId}/copy?supportsAllDrives=true`,
    {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ name: `oe-sync-copy-${Date.now()}`, ...(parents?.length ? { parents } : {}) }),
    },
  );
  if (!copyRes.ok) {
    const reason = await copyRes
      .json()
      .then((d) => (d as { error?: { message?: string } }).error?.message)
      .catch(() => undefined);
    throw new Error(`Drive files.copy failed: HTTP ${copyRes.status}${reason ? ` — ${reason}` : ""}`);
  }
  const copy = (await copyRes.json()) as { id: string };

  try {
    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files/${copy.id}?alt=media&supportsAllDrives=true`,
      { headers: auth },
    );
    if (!res.ok || !res.body) throw new Error(`Drive copy download failed: HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    writeFileSync(destPath, buf);
  } finally {
    await fetch(`https://www.googleapis.com/drive/v3/files/${copy.id}?supportsAllDrives=true`, {
      method: "DELETE",
      headers: auth,
    }).catch(() => {});
  }
}

const OE_FOLDER_ID = "1gLSw0RLjBbtaNy0dgnGQDAZOHIgCe-HH";
const FOLDER_VIEW_URL = `https://drive.google.com/embeddedfolderview?id=${OE_FOLDER_ID}#list`;
const FILE_NAME_RE = /^(\d{4})_LoL_esports_match_data_from_OraclesElixir\.csv$/;

export interface DriveFileEntry {
  id: string;
  name: string;
}

/** Parse Drive's embeddedfolderview HTML into file entries. */
export function parseEmbeddedFolderView(html: string): DriveFileEntry[] {
  const entries: DriveFileEntry[] = [];
  const re = /flip-entry" id="entry-([A-Za-z0-9_-]+)"[\s\S]*?flip-entry-title">([^<]+)</g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    entries.push({ id: m[1], name: m[2] });
  }
  return entries;
}

/** Season years to sync: the current one, plus the previous during January
 *  (its file may still be receiving late-season corrections). */
export function seasonYears(now: Date): number[] {
  const year = now.getUTCFullYear();
  return now.getUTCMonth() === 0 ? [year - 1, year] : [year];
}

export function selectSeasonFiles(entries: DriveFileEntry[], years: number[]): DriveFileEntry[] {
  const wanted = new Set(years.map(String));
  return entries.filter((e) => {
    const m = FILE_NAME_RE.exec(e.name);
    return m !== null && wanted.has(m[1]);
  });
}

async function fetchModifiedTime(fileId: string, apiKey: string): Promise<string | null> {
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${fileId}?fields=modifiedTime&supportsAllDrives=true&key=${apiKey}`,
  );
  if (!res.ok) return null;
  const data = (await res.json()) as { modifiedTime?: string };
  return data.modifiedTime ?? null;
}

async function downloadFile(fileId: string, destPath: string, apiKey?: string): Promise<void> {
  const url = apiKey
    ? `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media&supportsAllDrives=true&key=${apiKey}`
    : `https://drive.google.com/uc?export=download&confirm=t&id=${fileId}`;

  const res = await fetch(url, { redirect: "follow" });

  // The API path reports quota as structured JSON; surface the reason so logs
  // can tell it apart from genuine auth/permission failures.
  if (!res.ok) {
    const reason = await res
      .json()
      .then((d) => (d as { error?: { errors?: Array<{ reason?: string }> } }).error?.errors?.[0]?.reason)
      .catch(() => undefined);
    if (res.status === 403 && reason === "downloadQuotaExceeded") {
      throw new DriveQuotaExceededError(`Drive download quota exhausted for file ${fileId}`);
    }
    throw new Error(`Oracle's Elixir download failed: HTTP ${res.status}${reason ? ` (${reason})` : ""}`);
  }
  if (!res.body) throw new Error("Oracle's Elixir download failed: empty response");

  // The anonymous path serves quota-exceeded and virus-scan pages as HTML with
  // a 200 — an HTML response here never means CSV data.
  const contentType = res.headers.get("content-type") ?? "";
  if (contentType.includes("text/html")) {
    throw new DriveQuotaExceededError(`Drive download quota exhausted for file ${fileId} (anonymous path)`);
  }

  const buf = Buffer.from(await res.arrayBuffer());
  writeFileSync(destPath, buf);
}

export async function oracleElixirSyncJob(queue: QueuePort, attempt = 0): Promise<void> {
  const apiKey = process.env.GOOGLE_DRIVE_API_KEY || undefined;
  const redis = new Redis(process.env.REDIS_URL || "redis://localhost:6379", {
    lazyConnect: true,
    maxRetriesPerRequest: 2,
  });

  try {
    const res = await fetch(FOLDER_VIEW_URL);
    if (!res.ok) throw new Error(`Drive folder listing failed: HTTP ${res.status}`);
    const files = selectSeasonFiles(parseEmbeddedFolderView(await res.text()), seasonYears(new Date()));
    if (files.length === 0) {
      console.warn("⚠️ oracle-elixir.sync: no season CSV found in the Drive folder");
      return;
    }

    for (const file of files) {
      await syncFile(file, apiKey, redis, queue);
    }
  } catch (err) {
    // The OE CSV is popular enough that its public download quota is often
    // exhausted within hours of the daily update. Retrying minutes later is
    // pointless, so reschedule with a 2h delay instead of burning the BullMQ
    // attempts; after 6 tries we wait for tomorrow's cron window.
    if (err instanceof DriveQuotaExceededError) {
      if (attempt < 6) {
        console.warn(`⏳ ${err.message} — retrying in 2h (attempt ${attempt + 1}/6)`);
        await queue.addDelayed(
          "oracle-elixir-sync",
          {
            type: "oracle-elixir.sync",
            id: `oracle-elixir-sync-quota-retry-${new Date().toISOString().slice(0, 10)}-${attempt + 1}`,
            payload: { attempt: attempt + 1 },
          },
          2 * 60 * 60 * 1000,
        );
      } else {
        console.error("❌ Drive download quota still exhausted after 6 retries — next chance is tomorrow's run");
      }
      return;
    }
    throw err;
  } finally {
    redis.disconnect();
  }
}

async function syncFile(
  file: DriveFileEntry,
  apiKey: string | undefined,
  redis: Redis,
  queue: QueuePort,
): Promise<void> {
  const shaKey = `oe:sync:sha256:${file.id}`;
  const modKey = `oe:sync:modified:${file.id}`;

  // Cheap pre-check with the API key: skip the ~150 MB download entirely.
  if (apiKey) {
    const modified = await fetchModifiedTime(file.id, apiKey);
    if (modified && (await redis.get(modKey)) === modified) {
      console.log(`✓ ${file.name} unchanged (${modified}), skipping download`);
      return;
    }
  }

  const dir = await mkdtemp(join(tmpdir(), "oe-sync-"));
  try {
    const csvPath = join(dir, file.name);
    console.log(`⬇️ Downloading ${file.name}…`);
    try {
      await downloadFile(file.id, csvPath, apiKey);
    } catch (err) {
      if (!(err instanceof DriveQuotaExceededError)) throw err;
      const hasCopyCredential = loadOAuthCredential() || loadServiceAccount();
      if (!hasCopyCredential) {
        console.warn("⏳ Public quota exhausted — no copy credential, retrying later");
        throw err;
      }
      console.warn("⏳ Public quota exhausted — falling back to server-side copy");
      try {
        await downloadViaServerCopy(file.id, csvPath);
      } catch (copyErr) {
        // SA copy can fail with storageQuotaExceeded on consumer accounts —
        // classify it as a quota error so the job schedules a delayed retry
        // instead of burning BullMQ attempts.
        const msg = String(copyErr);
        if (msg.includes("storageQuotaExceeded") || msg.includes("do not have storage quota")) {
          throw new DriveQuotaExceededError(`SA copy failed (consumer account?): ${msg}`);
        }
        throw copyErr;
      }
    }

    // Without an API key there is no modifiedTime — dedup on content instead.
    const sha = createHash("sha256").update(readFileSync(csvPath)).digest("hex");
    if ((await redis.get(shaKey)) === sha) {
      console.log(`✓ ${file.name} content unchanged, skipping import`);
      return;
    }

    const result = await importOracleElixirStats(csvPath, queue);
    await redis.set(shaKey, sha);
    if (apiKey) {
      const modified = await fetchModifiedTime(file.id, apiKey);
      if (modified) await redis.set(modKey, modified);
    }
    console.log(
      `📄 oracle-elixir.sync done for ${file.name}: ${result.matchesMatched} matches matched, ${result.playersImported} rows imported`,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
