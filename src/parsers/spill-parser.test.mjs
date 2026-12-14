import { beforeAll, describe, expect, it, beforeEach, vi } from "vitest";
import { SpillParser } from "./spill-parser.mjs";

function createParser() {
  const parser = new SpillParser();
  parser.logger = {
    info: () => Promise.resolve(),
    warn: () => Promise.resolve(),
    error: () => Promise.resolve(),
    debug: () => Promise.resolve(),
    startTimer: () => {},
    endTimer: () => {},
  };
  return parser;
}

let JSDOM;

beforeAll(async () => {
  vi.doUnmock("jsdom");
  ({ JSDOM } = await import("jsdom"));
});

describe("SpillParser", () => {
  let parser;

  beforeEach(() => {
    parser = createParser();
  });

  it("extracts Gängtappen menu with main and vegetarian dish", async () => {
    const dom = new JSDOM(`
      <div id="dagens">
        <div class="flex-1 flex flex-col gap-8 text-center">
          <h2 class="text-2xl">Gängtappen</h2>
          <h3>Dockan</h3>
          <div class="uppercase">fredag, 27/3, 2026</div>
          <div class="space-y-4">
            <div>Pulled pork burgare serveras med cheddar, karamelliserad lök, rostad majs, relish, tomat och coleslaw Vegetarisk: Portobello burgare</div>
          </div>
          <p>135kr</p>
        </div>
        <div class="flex-1 flex flex-col gap-8 text-center">
          <h2 class="text-2xl">Kvartetten</h2>
          <h3>Hyllie</h3>
          <div class="uppercase">fredag, 27/3, 2026</div>
          <div class="space-y-4">
            <div>Rostade rotfrukter med getostkräm och quinoa</div>
          </div>
          <p>135kr</p>
        </div>
      </div>
    `);

    const container = dom.window.document.querySelector("#dagens");
    const lunches = await parser.extractGangtappenMenu(container);

    expect(lunches).toHaveLength(2);
    expect(lunches[0]).toMatchObject({
      name: expect.stringContaining("Pulled pork burgare"),
      price: 135,
      weekday: "fredag",
      place: "Spill",
    });
    expect(lunches[1]).toMatchObject({
      name: expect.stringContaining("Portobello burgare"),
      price: 135,
      weekday: "fredag",
      place: "Spill",
    });
  });

  it("extracts correct week number from date", () => {
    const dom = new JSDOM(`
      <div>
        <div class="uppercase">måndag, 5/1, 2026</div>
        <div>Pasta med köttfärssås serveras med parmesan</div>
        <p>135kr</p>
      </div>
    `);
    const container = dom.window.document.querySelector("div");
    const { weekday, week } = parser.extractDateInfo(container);

    expect(weekday).toBe("måndag");
    expect(week).toBe(2);
  });

  it("extracts price from text", () => {
    const dom = new JSDOM(`<div><p>135kr</p></div>`);
    const container = dom.window.document.querySelector("div");
    expect(parser.extractPrice(container)).toBe(135);
  });

  it("extracts price with space before kr", () => {
    const dom = new JSDOM(`<div><p>145 kr</p></div>`);
    const container = dom.window.document.querySelector("div");
    expect(parser.extractPrice(container)).toBe(145);
  });

  it("does not read the year and a dish starting with 'Kr' as a price", () => {
    const dom = new JSDOM(
      `<div><h3>Dagens lunch</h3><p>måndag, 12/10, 2026</p><div>Kryddiga färsbiffar med pumpapuré</div><p>135 kr</p></div>`,
    );
    const container = dom.window.document.querySelector("div");
    expect(parser.extractPrice(container)).toBe(135);
  });

  it("splits main and vegetarian dishes", () => {
    const text =
      "Grillad kycklingfilé med ris och sås Vegetarisk: Halloumiburgare med sås";
    const { mainDish, vegetarianDish } = parser.parseMenuText(text);

    expect(mainDish).toContain("Grillad kycklingfilé");
    expect(vegetarianDish).toContain("Halloumiburgare");
  });

  it("strips trailing greeting and price from the dish text", () => {
    // The source's veg field sometimes ends with "Varmt välkomna" after a
    // <br><br>, and extractMenuText can flatten the panel's price onto it.
    const text =
      "Tri-tip med potatiskaka och rödvinssås Vegetarisk: Biff på bönor och svamp med potatiskaka, honungsglacerade grönsaker och rödvinssås Varmt välkomna 135kr";
    const { mainDish, vegetarianDish } = parser.parseMenuText(text);

    expect(mainDish).toBe("Tri-tip med potatiskaka och rödvinssås");
    expect(vegetarianDish).toBe(
      "Biff på bönor och svamp med potatiskaka, honungsglacerade grönsaker och rödvinssås",
    );
  });

  it("strips a lone trailing 'Välkommen' greeting", () => {
    expect(parser.cleanDishText("Caesarsallad med kyckling Välkommen")).toBe(
      "Caesarsallad med kyckling",
    );
  });

  it("handles menu without vegetarian option", () => {
    const text = "Vegansk bowl med tofu, edamame och sesamdressing";
    const { mainDish, vegetarianDish } = parser.parseMenuText(text);

    expect(mainDish).toContain("Vegansk bowl");
    expect(vegetarianDish).toBeNull();
  });

  it("returns empty when no Gängtappen section found", async () => {
    const dom = new JSDOM(`
      <div id="dagens">
        <div class="flex-1">
          <h2>Kvartetten</h2>
          <div class="uppercase">måndag, 5/1, 2026</div>
          <div>Some dish</div>
          <p>135kr</p>
        </div>
      </div>
    `);

    const container = dom.window.document.querySelector("#dagens");
    const lunches = await parser.extractGangtappenMenu(container);

    expect(lunches).toHaveLength(0);
  });

  describe("pre-publication page (dish not posted yet)", () => {
    // Mirrors the live markup of restaurangspill.se #dagens (minified, so the
    // header's textContent concatenates to "GängtappenDockanStora Varvsgatan 11").
    function buildSection({
      heading = "Gängtappen",
      sub = "Dockan",
      address = "Stora Varvsgatan 11",
      date = "måndag, 14/12, 2026",
      dishes = "",
      price = "",
    } = {}) {
      return (
        `<div class="flex-1 flex flex-col gap-8 text-center">` +
        `<div class="flex flex-col gap-4 items-center"><div><h2 class="text-2xl md:text-3xl">${heading}</h2><h3>${sub}</h3></div>` +
        `<p class="text-sm"><a class="hover:underline" href="#">${address}</a></p></div>` +
        `<div class="w-1/2 mx-auto"><div class="flex flex-col items-center"><div class="mt-3 text-sm whitespace-nowrap"><span>0%</span> svinn i dagens lunch</div></div></div>` +
        `<div class="flex flex-col gap-4 md:gap-8 items-center"><h2 class="text-2xl md:text-3xl">Dagens lunch</h2>` +
        `<div class="flex flex-col gap-4 md:gap-24"><div id="client" class="space-y-4"> <div class="space-y-2">` +
        `<div class="uppercase"><div class="">${date}</div></div>` +
        `<div class="space-y-4">${dishes}</div></div>${price}</div></div>` +
        `<div class="pt-2"><a class="underline text-sm" href="/?lang=en#dagens">In English</a></div>` +
        `<p>Beställ <a class="underline" href="https://weiq.app/spill">här</a> via Weiq eller scanna QR-koden.</p>` +
        `</div></div>`
      );
    }

    function parse(sectionHtml) {
      const dom = new JSDOM(
        `<div id="dagens" class="hidden md:flex">${sectionHtml}</div>`,
      );
      return parser.extractGangtappenMenu(
        dom.window.document.querySelector("#dagens"),
      );
    }

    const publishedDishes =
      `<div>Isterband med stuvad potatis, rödbetor, äpple och senap </div>` +
      `<div><span class="text-green-400">Vegetarisk:</span> <div>Blomkålsbiffar med stuvad potatis, rödbetor, äpple och senap </div></div>`;

    it("parses the same markup once dish and price are published", async () => {
      const lunches = await parse(
        buildSection({ dishes: publishedDishes, price: "<p>135<!-- -->kr</p>" }),
      );

      expect(lunches).toHaveLength(2);
      expect(lunches[0]).toMatchObject({
        name: "Isterband med stuvad potatis, rödbetor, äpple och senap",
        price: 135,
        weekday: "måndag",
        week: 51,
      });
      expect(lunches[1]).toMatchObject({
        name: "Blomkålsbiffar med stuvad potatis, rödbetor, äpple och senap",
        price: 135,
        weekday: "måndag",
        week: 51,
        dietary: ["vegetarian"],
      });
    });

    it("returns no rows when the date is shown but dish and price are not (was: 'GängtappenDockanStora Varvsgatan 11' at 0 kr)", async () => {
      // Regression: no price -> no date+price container -> flex-1 fallback;
      // the 19-char date line fell under the 20-char minimum, so the longest
      // remaining block was the location header, emitted as a måndag dish
      // with price 0.
      const lunches = await parse(buildSection());
      expect(lunches).toEqual([]);
    });

    it("returns no rows when date and price are shown but no dish", async () => {
      const lunches = await parse(
        buildSection({ price: "<p>135<!-- -->kr</p>" }),
      );
      expect(lunches).toEqual([]);
    });

    it("returns no rows when a dish is shown without a price", async () => {
      const lunches = await parse(buildSection({ dishes: publishedDishes }));
      expect(lunches).toEqual([]);
    });

    it("returns no rows when neither date, dish nor price is shown", async () => {
      const lunches = await parse(buildSection({ date: "" }));
      expect(lunches).toEqual([]);
    });

    it("returns no rows when a weekday is shown without a date (no fabricated week)", async () => {
      const lunches = await parse(
        buildSection({
          date: "måndag",
          dishes: publishedDishes,
          price: "<p>135<!-- -->kr</p>",
        }),
      );
      expect(lunches).toEqual([]);
    });

    it("never takes header text before the date as the dish", async () => {
      // Long sub-heading/address so the header is the longest block around
      const lunches = await parse(
        buildSection({
          sub: "Dockan, vid kajen mittemot Stapelbäddsparken",
          address: "Stora Varvsgatan 11, 211 74 Malmö",
          price: "<p>135<!-- -->kr</p>",
        }),
      );
      expect(lunches).toEqual([]);
    });
  });

  it("extractPrice returns null (not 0) when no price is present", () => {
    const dom = new JSDOM(`<div><p>måndag, 14/12, 2026</p></div>`);
    expect(parser.extractPrice(dom.window.document.querySelector("div"))).toBeNull();
  });

  it("extractDateInfo does not fall back to the current week", () => {
    const dom = new JSDOM(`<div><p>måndag</p><p>Dagens lunch</p></div>`);
    const info = parser.extractDateInfo(dom.window.document.querySelector("div"));
    expect(info).toEqual({ weekday: "måndag", week: null });

    const bad = new JSDOM(`<div><p>måndag, 31/2, 2026</p></div>`);
    expect(
      parser.extractDateInfo(bad.window.document.querySelector("div")).week,
    ).toBeNull();
  });
});
