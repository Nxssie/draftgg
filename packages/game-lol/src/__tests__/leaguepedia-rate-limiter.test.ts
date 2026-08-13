import { describe, it, expect } from "bun:test";
import { CargoRateLimiter, RateLimitCircuitBreaker } from "../providers/leaguepedia";

describe("CargoRateLimiter", () => {
  it("spaces consecutive acquisitions by at least minDelayMs", async () => {
    const limiter = new CargoRateLimiter(10, 1_000, 50);
    const start = Date.now();
    await limiter.acquire();
    await limiter.acquire();
    expect(Date.now() - start).toBeGreaterThanOrEqual(45);
  });

  it("blocks the call beyond maxCalls until the window rolls over", async () => {
    const limiter = new CargoRateLimiter(2, 300, 0);
    const start = Date.now();
    await limiter.acquire();
    await limiter.acquire();
    await limiter.acquire();
    expect(Date.now() - start).toBeGreaterThanOrEqual(280);
  });

  it("serializes concurrent acquisitions in call order", async () => {
    const limiter = new CargoRateLimiter(5, 1_000, 30);
    const order: number[] = [];
    await Promise.all(
      [0, 1, 2].map(async (i) => {
        await limiter.acquire();
        order.push(i);
      }),
    );
    expect(order).toEqual([0, 1, 2]);
  });
});

describe("RateLimitCircuitBreaker", () => {
  it("stays closed until tripped", async () => {
    const breaker = new RateLimitCircuitBreaker(1_000);
    await expect(breaker.assertClosed()).resolves.toBeUndefined();
  });

  it("blocks all calls immediately after a single trip", async () => {
    const breaker = new RateLimitCircuitBreaker(1_000);
    await breaker.trip();
    await expect(breaker.assertClosed()).rejects.toThrow(/circuit breaker open/);
    await expect(breaker.assertClosed()).rejects.toThrow(/circuit breaker open/);
  });

  it("closes again once the cooldown elapses", async () => {
    const breaker = new RateLimitCircuitBreaker(50);
    await breaker.trip();
    await expect(breaker.assertClosed()).rejects.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 60));
    await expect(breaker.assertClosed()).resolves.toBeUndefined();
  });

  it("survives across instances via a shared store", async () => {
    const { InMemoryKvStore } = await import("@draftgg/core");
    const store = new InMemoryKvStore();
    const first = new RateLimitCircuitBreaker(1_000, store);
    await first.trip();

    const second = new RateLimitCircuitBreaker(1_000, store);
    await expect(second.assertClosed()).rejects.toThrow(/circuit breaker open/);
  });
});
