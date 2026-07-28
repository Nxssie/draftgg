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
  it("stays closed until tripped", () => {
    const breaker = new RateLimitCircuitBreaker(1_000);
    expect(() => breaker.assertClosed()).not.toThrow();
  });

  it("blocks all calls immediately after a single trip", () => {
    const breaker = new RateLimitCircuitBreaker(1_000);
    breaker.trip();
    expect(() => breaker.assertClosed()).toThrow(/circuit breaker open/);
    expect(() => breaker.assertClosed()).toThrow(/circuit breaker open/);
  });

  it("closes again once the cooldown elapses", async () => {
    const breaker = new RateLimitCircuitBreaker(50);
    breaker.trip();
    expect(() => breaker.assertClosed()).toThrow();
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(() => breaker.assertClosed()).not.toThrow();
  });
});
