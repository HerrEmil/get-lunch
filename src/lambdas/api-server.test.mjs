/**
 * Unit tests for API Server Lambda Function
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import { handler } from "./api-server.mjs";

// Mock dependencies
vi.mock("../lib/cache-manager.mjs", () => ({
  getCachedLunchData: vi.fn(),
}));

vi.mock("../lib/enhanced-logger.mjs", () => ({
  createRestaurantLogger: vi.fn(() => ({
    info: vi.fn(),
    debug: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  })),
}));

vi.mock("fs", () => ({
  readFileSync: vi.fn(),
}));

import { getCachedLunchData } from "../lib/cache-manager.mjs";
import { readFileSync } from "fs";

// Sample test data
const mockLunchData = [
  {
    week: 47,
    weekday: "måndag",
    name: "Grillad kyckling",
    description: "Med potatis och sallad",
    price: 125,
    restaurant: "niagara",
  },
  {
    week: 47,
    weekday: "tisdag",
    name: "Fish and chips",
    description: "Med remouladsås",
    price: 130,
    restaurant: "niagara",
  },
  {
    week: 47,
    weekday: "onsdag",
    name: "Vegetarisk lasagne",
    description: "Med sallad",
    price: 120,
    restaurant: "niagara",
  },
];

const mockHtmlTemplate = `<!doctype html>
<html>
    <head>
        <link
            rel="stylesheet"
            href="https://uicdn.toast.com/grid/latest/tui-grid.css"
        />
        <script src="https://uicdn.toast.com/grid/latest/tui-grid.js"></script>
    </head>
    <body>
        <div id="grid"></div>
    </body>
    <script>
        const lunches = [];
    </script>
</html>`;

const mockContext = {
  awsRequestId: "test-request-id-123",
};

describe("API Server Lambda", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    readFileSync.mockReturnValue(mockHtmlTemplate);
  });

  it("should return HTML with injected lunch data", async () => {
    getCachedLunchData.mockResolvedValue({ lunches: mockLunchData });

    const event = {
      httpMethod: "GET",
      path: "/",
      queryStringParameters: { day: "all" },
    };

    const result = await handler(event, mockContext);

    expect(result.statusCode).toBe(200);
    expect(result.headers["Content-Type"]).toBe("text/html; charset=utf-8");
    expect(result.body).toContain("Grillad kyckling");
  });

  it("should not serve previous-week data when current week is empty", async () => {
    const currentWeek = 47;
    // Only week-1 has data; current week is empty.
    getCachedLunchData.mockImplementation(async (_name, week) => {
      if (week === currentWeek - 1) {
        return { lunches: mockLunchData };
      }
      return { lunches: [] };
    });

    const event = {
      httpMethod: "GET",
      path: "/",
      queryStringParameters: { day: "all", week: String(currentWeek) },
    };

    const result = await handler(event, mockContext);

    expect(result.statusCode).toBe(200);
    // Previous-week data must never be served.
    expect(result.body).not.toContain("Grillad kyckling");

    // The previous week must never even be queried.
    const queriedWeeks = getCachedLunchData.mock.calls.map((call) => call[1]);
    expect(queriedWeeks).not.toContain(currentWeek - 1);
    expect(queriedWeeks.every((week) => week === currentWeek)).toBe(true);
  });

  it("injects dish text verbatim, without letting it end the script or expand $ patterns", async () => {
    const hostile = {
      week: 47,
      weekday: "måndag",
      name: "</script><script>alert(1)</script>",
      description: "Kid's $' special $& for $$5",
      price: 125,
    };
    getCachedLunchData.mockImplementation(async (name) =>
      name === "Niagara" ? { lunches: [hostile] } : null,
    );

    const result = await handler(
      { httpMethod: "GET", path: "/", queryStringParameters: { week: "47" } },
      mockContext,
    );

    // The template has exactly one inline script; the data must not add one.
    expect(result.body.match(/<script>/g)).toHaveLength(1);
    expect(result.body.match(/<\/script>/g)).toHaveLength(2);

    const injected = result.body.match(/const lunches = (\[[\s\S]*?\n\]);/);
    const [lunch] = JSON.parse(injected[1]);
    expect(lunch.name).toBe(hostile.name);
    expect(lunch.description).toBe(hostile.description);
  });

  it("should handle cache errors gracefully with 200", async () => {
    getCachedLunchData.mockRejectedValue(new Error("Test error"));

    const event = {
      httpMethod: "GET",
      path: "/",
      queryStringParameters: null,
    };

    const result = await handler(event, mockContext);

    // Cache errors are caught internally; handler returns 200 with empty data
    expect(result.statusCode).toBe(200);
  });
});
