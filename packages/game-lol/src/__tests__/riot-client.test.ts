import { afterEach, describe, expect, test } from "bun:test";
import { RiotApiClient } from "../riot/client";

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
});

/** Stubs fetch with paged match-id responses keyed by the `start` param. Returns the requested URLs. */
function stubMatchIdPages(pages: string[][]): string[] {
  const calls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL): Promise<Response> => {
    const url = String(input);
    calls.push(url);
    const start = Number(new URL(url).searchParams.get("start") ?? 0);
    return new Response(JSON.stringify(pages[start / 100] ?? []), { status: 200 });
  }) as typeof fetch;
  return calls;
}

describe("RiotApiClient.getMatchIdsByPuuid", () => {
  test("paginates until a short page", async () => {
    const calls = stubMatchIdPages([
      Array.from({ length: 100 }, (_, i) => `A_${i}`),
      Array.from({ length: 100 }, (_, i) => `B_${i}`),
      Array.from({ length: 37 }, (_, i) => `C_${i}`),
    ]);
    const client = new RiotApiClient("test-key");

    const ids = await client.getMatchIdsByPuuid("europe", "puuid-1", 1_700_000_000);

    expect(ids.length).toBe(237);
    expect(ids[0]).toBe("A_0");
    expect(ids[236]).toBe("C_36");
    expect(calls.length).toBe(3);
    expect(calls[0]).toContain("start=0");
    expect(calls[0]).toContain("startTime=1700000000");
    expect(calls[1]).toContain("start=100");
    expect(calls[2]).toContain("start=200");
    // The shared rate limiter spaces real requests by 1.5 s.
  }, 15_000);

  test("a single short page means one request; startTime is omitted when unset", async () => {
    const calls = stubMatchIdPages([["X_1", "X_2"]]);
    const client = new RiotApiClient("test-key");

    const ids = await client.getMatchIdsByPuuid("europe", "puuid-1");

    expect(ids).toEqual(["X_1", "X_2"]);
    expect(calls.length).toBe(1);
    expect(calls[0]).not.toContain("startTime");
  });
});
