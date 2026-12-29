import { expect, it, vi } from "vitest";
import http from "http";
import { readFileSync } from "fs";

vi.mock("http", () => ({
  default: { createServer: vi.fn(() => ({ listen: vi.fn() })) },
}));
vi.mock("./lib/cache-manager.mjs", () => ({}));
vi.mock("./parsers/parser-factory.mjs", () => ({
  ParserFactory: class {
    restaurants = [];
    validateParserConfig() { return { isValid: true }; }
    createParser(config) { this.restaurants.push(config); }
    async executeAllParsers() {
      return this.restaurants.map(({ name }) => ({
        restaurant: name,
        success: true,
        lunches: ["måndag", "tisdag"].map((weekday) => ({
          name: "Synthetic $& </script>",
          weekday,
        })),
      }));
    }
    destroy() {}
  },
}));

it("previews every restaurant and weekday with the same links, walks and safe markup as production", async () => {
  readFileSync.mockReturnValue("<script>const lunches = [];</script>");
  await import("./local-test-server.mjs");
  const handle = http.createServer.mock.calls[0][0];
  const preview = async (url) => {
    const response = { writeHead: vi.fn(), end: vi.fn() };
    await handle({ url }, response);
    const html = response.end.mock.calls[0][0];
    expect(html.match(/<\/script>/g)).toHaveLength(1);
    return JSON.parse(html.match(/const lunches = (.*);<\/script>/s)[1]);
  };

  const rows = await preview("/");
  const { RESTAURANT_CONFIGS } = await import("./lambdas/data-collector.mjs");
  const active = RESTAURANT_CONFIGS.filter((c) => c.active);
  expect(rows).toHaveLength(2 * active.length);
  expect(new Set(rows.map((row) => row.restaurant))).toEqual(new Set(active.map((c) => c.id)));
  expect(rows.every((row) => row.walkMinutes > 0)).toBe(true);
  expect(rows).toContainEqual(expect.objectContaining({
    place: "Kolga", placeUrl: "https://kolga.gastrogate.com/lunch/",
    name: "Synthetic $& </script>",
  }));
  expect(await preview("/?day=tuesday")).toEqual(rows.filter((row) => row.weekday === "tisdag"));
});
