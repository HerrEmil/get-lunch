import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";

// Capture the command objects DynamoDB would receive so we can both drive
// responses (for the read) and assert on writes (Put).
const sendMock = vi.fn();

vi.mock("@aws-sdk/client-dynamodb", () => ({
  DynamoDBClient: vi.fn(function () {}),
}));

vi.mock("@aws-sdk/lib-dynamodb", () => {
  class GetCommand {
    constructor(input) {
      this.input = input;
      this.__type = "Get";
    }
  }
  class PutCommand {
    constructor(input) {
      this.input = input;
      this.__type = "Put";
    }
  }
  class QueryCommand {
    constructor(input) {
      this.input = input;
      this.__type = "Query";
    }
  }
  class DeleteCommand {
    constructor(input) {
      this.input = input;
      this.__type = "Delete";
    }
  }
  class BatchWriteCommand {
    constructor(input) {
      this.input = input;
      this.__type = "BatchWrite";
    }
  }
  class ScanCommand {
    constructor(input) {
      this.input = input;
      this.__type = "Scan";
    }
  }
  return {
    DynamoDBDocumentClient: { from: () => ({ send: sendMock }) },
    GetCommand,
    PutCommand,
    QueryCommand,
    DeleteCommand,
    BatchWriteCommand,
    ScanCommand,
  };
});

const {
  cacheLunchData,
  getCachedLunchData,
  createCacheKey,
  initializeDynamoClient,
} = await import("./cache-manager.mjs");

function lunch(weekday, name) {
  return { weekday, name, week: 25, place: "Kontrast", price: 125 };
}

/**
 * Wire the mocked DynamoDB client so a GetCommand returns `existingLunches`
 * and a PutCommand resolves. Returns a helper to read back the item that was
 * written by the PutCommand.
 */
function setupClient(existingLunches) {
  const writes = [];
  sendMock.mockReset();
  sendMock.mockImplementation(async (command) => {
    if (command.__type === "Get") {
      return existingLunches === undefined
        ? {}
        : { Item: { lunches: existingLunches } };
    }
    if (command.__type === "Put") {
      writes.push(command.input.Item);
      return {};
    }
    return {};
  });
  initializeDynamoClient();
  return { writtenItem: () => writes[writes.length - 1] };
}

describe("cacheLunchData merge/accumulate semantics", () => {
  beforeEach(() => {
    sendMock.mockReset();
  });

  it("writes the new batch verbatim when nothing is cached yet", async () => {
    const { writtenItem } = setupClient(undefined);
    await cacheLunchData("Kontrast", 25, [lunch("måndag", "Mon dish")]);

    const item = writtenItem();
    expect(item.lunches).toHaveLength(1);
    expect(item.lunches[0]).toMatchObject({ weekday: "måndag" });
    expect(item.lunchCount).toBe(1);
  });

  it("accumulates a new weekday onto the existing week (Kontrast case)", async () => {
    const { writtenItem } = setupClient([lunch("måndag", "Mon dish")]);
    await cacheLunchData("Kontrast", 25, [lunch("tisdag", "Tue dish")], {}, {
      accumulateWeekdays: true,
    });

    const item = writtenItem();
    expect(item.lunches.map((l) => l.weekday)).toEqual(["måndag", "tisdag"]);
    expect(item.lunchCount).toBe(2);
  });

  it("replaces (does not duplicate) a weekday already present", async () => {
    const { writtenItem } = setupClient([
      lunch("måndag", "Old Mon"),
      lunch("tisdag", "Tue dish"),
    ]);
    await cacheLunchData(
      "Kontrast",
      25,
      [lunch("måndag", "New Mon A"), lunch("måndag", "New Mon B")],
      {},
      { accumulateWeekdays: true },
    );

    const item = writtenItem();
    // tisdag preserved; måndag fully swapped for the two new entries
    expect(item.lunches.map((l) => l.name)).toEqual([
      "Tue dish",
      "New Mon A",
      "New Mon B",
    ]);
  });

  it("overwrites by default so dropped weekdays don't survive", async () => {
    // The Niagara week-33 case: Wednesday was closed, the fresh full-week
    // parse has no onsdag rows, and the stale onsdag rows must disappear.
    const existing = [
      lunch("måndag", "old1"),
      lunch("onsdag", "Stängt placeholder"),
      lunch("torsdag", "old3"),
    ];
    const fresh = [
      lunch("måndag", "new1"),
      lunch("torsdag", "new4"),
      lunch("fredag", "new5"),
    ];
    const { writtenItem } = setupClient(existing);
    await cacheLunchData("Niagara", 25, fresh);

    const item = writtenItem();
    expect(item.lunches).toEqual(fresh);
    expect(item.lunchCount).toBe(3);
    // No read is needed for an overwrite
    expect(sendMock.mock.calls.some(([c]) => c.__type === "Get")).toBe(false);
  });

  it("replaces the weekday-less ('') bucket wholesale", async () => {
    const { writtenItem } = setupClient([lunch("", "old A"), lunch("", "old B")]);
    await cacheLunchData("Spill", 25, [lunch("", "new only")], {}, {
      accumulateWeekdays: true,
    });

    const item = writtenItem();
    expect(item.lunches.map((l) => l.name)).toEqual(["new only"]);
  });

  it("falls back to the new batch if reading existing data fails", async () => {
    const writes = [];
    sendMock.mockReset();
    sendMock.mockImplementation(async (command) => {
      if (command.__type === "Get") throw new Error("boom");
      if (command.__type === "Put") {
        writes.push(command.input.Item);
        return {};
      }
      return {};
    });
    initializeDynamoClient();

    await cacheLunchData("Kontrast", 25, [lunch("tisdag", "Tue dish")], {}, {
      accumulateWeekdays: true,
    });
    expect(writes[writes.length - 1].lunches.map((l) => l.weekday)).toEqual([
      "tisdag",
    ]);
  });
});

describe("cache key year around New Year", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("reads week 53 on 1 January from the key it was written to in December", async () => {
    // Thursday 31 Dec 2026 and Friday 1 Jan 2027 are both ISO week 53 of 2026.
    vi.setSystemTime(new Date(2026, 11, 31, 9));
    const { writtenItem } = setupClient(undefined);
    await cacheLunchData("Kontrast", 53, [lunch("torsdag", "Thu dish")]);
    expect(writtenItem().pk).toBe("kontrast-2026-53");
    expect(writtenItem().year).toBe(2026);

    vi.setSystemTime(new Date(2027, 0, 1, 12));
    await getCachedLunchData("Kontrast", 53);
    const read = sendMock.mock.calls
      .map(([command]) => command)
      .find((command) => command.__type === "Get");
    expect(read.input.Key.pk).toBe("kontrast-2026-53");
  });

  it("keys week 1 to the new year while the calendar still says December", () => {
    // Monday 29 Dec 2025 is ISO week 1 of 2026.
    vi.setSystemTime(new Date(2025, 11, 29, 9));
    expect(createCacheKey("Kontrast", 1)).toBe("kontrast-2026-01");
    // Next week's menu, published during week 53 (Tuesday 29 Dec 2026).
    vi.setSystemTime(new Date(2026, 11, 29, 9));
    expect(createCacheKey("Kontrast", 1)).toBe("kontrast-2027-01");
  });

  it("uses the calendar year for an ordinary week", () => {
    vi.setSystemTime(new Date(2026, 5, 17, 9));
    expect(createCacheKey("Kontrast", 25)).toBe("kontrast-2026-25");
    expect(createCacheKey("Kontrast", 25, 2024)).toBe("kontrast-2024-25");
  });
});
