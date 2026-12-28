/**
 * A parser that succeeds with no lunches clears the restaurant's cached week,
 * so rows cached by an earlier run do not stay on the page.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const mockResults = vi.hoisted(() => []);
const cache = vi.hoisted(() => ({
  cacheLunchData: vi.fn(async () => true),
  deleteCachedData: vi.fn(async () => true),
}));

vi.mock("../lib/cache-manager.mjs", () => cache);

vi.mock("../parsers/parser-factory.mjs", () => ({
  ParserFactory: vi.fn(function () {
    this.parsers = new Map();
    this.registerParserClass = vi.fn(() => true);
    this.validateParserConfig = vi.fn(() => ({ isValid: true, errors: [] }));
    this.createParser = vi.fn((config) => {
      this.parsers.set(config.id, { config });
      return {};
    });
    this.executeAllParsers = vi.fn(async () => mockResults);
    this.getFactoryStats = vi.fn(() => ({}));
    this.destroy = vi.fn();
  }),
}));

const { handler } = await import("./data-collector.mjs");

const context = {
  awsRequestId: "test-request-id",
  getRemainingTimeInMillis: () => 30000,
};

async function collect(results) {
  mockResults.length = 0;
  mockResults.push(...results);
  return handler({ source: "manual" }, context);
}

describe("cached week of a restaurant whose parser returns no lunches", () => {
  beforeEach(() => {
    cache.cacheLunchData.mockClear();
    cache.deleteCachedData.mockClear();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 28, 12));
    return () => vi.useRealTimers();
  });

  it("is cleared for a full-week restaurant", async () => {
    await collect([{ success: true, restaurant: "Ubåtshallen", lunches: [] }]);

    expect(cache.deleteCachedData.mock.calls).toEqual([["Ubåtshallen", 53]]);
    expect(cache.cacheLunchData).not.toHaveBeenCalled();
  });

  it("is kept for a day-at-a-time restaurant", async () => {
    await collect([{ success: true, restaurant: "Spill", lunches: [] }]);

    expect(cache.deleteCachedData).not.toHaveBeenCalled();
  });

  it("is kept when the parser failed", async () => {
    await collect([
      {
        success: false,
        restaurant: "Ubåtshallen",
        lunches: [],
        error: { message: "boom" },
      },
    ]);

    expect(cache.deleteCachedData).not.toHaveBeenCalled();
  });

  it("is not touched when the parser returned lunches", async () => {
    const lunch = {
      name: "Husman",
      price: 135,
      weekday: "måndag",
      week: 53,
      place: "Ubåtshallen",
    };
    await collect([
      { success: true, restaurant: "Ubåtshallen", lunches: [lunch] },
    ]);

    expect(cache.deleteCachedData).not.toHaveBeenCalled();
    expect(cache.cacheLunchData).toHaveBeenCalledTimes(1);
  });
});
