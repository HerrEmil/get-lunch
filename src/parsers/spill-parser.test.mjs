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

  // One venue panel as the page serves it (2026-12-15): the venue header
  // (name, area, address), the food-waste gauge, then the day's menu. The
  // page is minified, so the pieces are joined without whitespace.
  function venuePanel({ venue, area, address, date, dishes, price }) {
    return [
      `<div class="flex-1 flex flex-col gap-8 text-center">`,
      `<div class="flex flex-col gap-4 items-center">`,
      `<div><h2 class="text-2xl">${venue}</h2><h3>${area}</h3></div>`,
      `<p class="text-sm"><a href="#">${address}</a></p>`,
      `</div>`,
      `<div class="w-1/2 mx-auto">`,
      `<div class="mt-3 text-sm"><span>0%</span> svinn i dagens lunch</div>`,
      `</div>`,
      `<div class="flex flex-col gap-4 items-center">`,
      `<h2 class="text-2xl">Dagens lunch</h2>`,
      `<div class="flex flex-col gap-4"><div class="space-y-4">`,
      `<div class="space-y-2">`,
      `<div class="uppercase"><div>${date}</div></div>`,
      `<div class="space-y-4">${dishes}</div>`,
      `</div>`,
      `<p>${price}</p>`,
      `</div></div>`,
      `<div class="pt-2"><a href="/?lang=en#dagens">In English</a></div>`,
      `<p>Beställ <a href="#">här</a> via Weiq eller scanna QR-koden.</p>`,
      `</div>`,
      `</div>`,
    ].join("");
  }

  function dagens(...panels) {
    const dom = new JSDOM(`<div id="dagens">${panels.join("")}</div>`);
    return dom.window.document.querySelector("#dagens");
  }

  const gangtappen = {
    venue: "Gängtappen",
    area: "Dockan",
    address: "Stora Varvsgatan 11",
    date: "måndag, 14/12, 2026",
  };

  const kvartetten = venuePanel({
    venue: "Kvartetten",
    area: "Hyllie",
    address: "Skrivaregatan 21",
    date: "måndag, 14/12, 2026",
    dishes: `<div>Krämig risoni med svamp och rostad blomkål</div>`,
    price: "135<!-- -->kr",
  });

  it("reads the dishes that follow the date line in the page's nested markup", async () => {
    const container = dagens(
      venuePanel({
        ...gangtappen,
        dishes: `<div>Lasagne med sallad och vitlöksdressing </div><div><span class="text-green-400">Vegetarisk:</span> <div>Grönsakslasagne med sallad <br /><br />välkommen </div></div>`,
        price: "135<!-- -->kr",
      }),
      kvartetten,
    );

    const lunches = await parser.extractGangtappenMenu(container);

    expect(
      lunches.map(({ name, price, weekday, week }) => ({
        name,
        price,
        weekday,
        week,
      })),
    ).toEqual([
      {
        name: "Lasagne med sallad och vitlöksdressing",
        price: 135,
        weekday: "måndag",
        week: 51,
      },
      {
        name: "Grönsakslasagne med sallad",
        price: 135,
        weekday: "måndag",
        week: 51,
      },
    ]);
  });

  // On the live site 2026-12-15, Monday's row was the venue name and address
  // as a 0 kr dish ("GängtappenDockanStora Varvsgatan 11"): what a panel
  // with a date but no dish yields when the longest text block is taken.
  it.each([
    ["nor a price", "kr"],
    ["but still a price", "135<!-- -->kr"],
  ])(
    "returns no lunch while the Gängtappen panel has a date and no dish %s",
    async (_label, price) => {
      const container = dagens(
        venuePanel({ ...gangtappen, dishes: `<div></div>`, price }),
        kvartetten,
      );

      const lunches = await parser.extractGangtappenMenu(container);

      expect(lunches).toEqual([]);
    },
  );

  // On the live site 2026-12-23 the closure notice sat in the dish slot and a
  // Christmas greeting in the vegetarian one, and both were stored as 135 kr
  // dishes.
  it("returns no lunch when the dish slot holds a closure notice", async () => {
    const container = dagens(
      venuePanel({
        ...gangtappen,
        dishes: `<div>STÄNGT<br /> Vi har stängt mellan 23/12 - 7/1</div><div><span class="text-green-400">Vegetarisk:</span> <div><br /> Vi önskar er en riktigt god jul! Resaturangen öppnar igen den 7 januari. <br /> Missa inte vår nyårsmeny för avhämtning! Läs mer under fliken jul / nyår på hemsidan </div></div>`,
        price: "135<!-- -->kr",
      }),
      kvartetten,
    );

    const lunches = await parser.extractGangtappenMenu(container);

    expect(lunches).toEqual([]);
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
});
