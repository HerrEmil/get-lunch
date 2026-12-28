import { afterEach, beforeAll, describe, expect, it, beforeEach, vi } from "vitest";
import { UbatshallenParser } from "./ubatshallen-parser.mjs";

function createParser() {
  const parser = new UbatshallenParser();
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

describe("UbatshallenParser", () => {
  let parser;

  beforeEach(() => {
    parser = createParser();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("has correct name and url", () => {
    expect(parser.getName()).toBe("Ubåtshallen");
    // The "Veckans Meny" page, not the site root: from the 2026 summer pause
    // the root serves a menu-less "Sommarpaus" landing page.
    expect(parser.getUrl()).toBe(
      "https://www.ubatshallen.se/modern-svensk-husmanskost/",
    );
  });

  it("returns no lunches for the menu-less Sommarpaus landing page", () => {
    // Mirrors the site root as served from 2026-07-13: an .entry-content with
    // a closure notice and no weekday or category labels anywhere.
    const dom = new JSDOM(`
      <div class="entry-content">
        <h2 class="wp-block-heading">Sommarpaus</h2>
        <p>Kära Gäster,</p>
        <p>Vi tar en liten paus för att ladda upp med ny energi och nya menyer.
        Från 13 juli till 2 augusti stänger vi dörrarna här, men vi ser fram emot
        att välkomna er tillbaka när vi öppnar igen!</p>
        <p>Med varma sommarhälsningar,</p>
      </div>
    `);
    expect(parser.extractMenu(dom.window.document)).toEqual([]);
  });

  it("extracts dishes from concatenated category format", () => {
    const dom = new JSDOM(`
      <div class="entry-content">
        <h2 class="wp-block-heading">Vecka 14</h2>
        <p>Måndag</p>
        <p>Det gröna: Tortellini med ricotta.Husman: Kycklinggryta med ris.Internationell: Pad thai med tofu.</p>
        <p>Tisdag</p>
        <p>Det gröna: Vegoburgare.Husman: Pannbiff med potatis.Internationell: Tacos.</p>
      </div>
    `);

    const lunches = parser.extractMenu(dom.window.document);

    expect(lunches.length).toBe(6);

    const monday = lunches.filter((l) => l.weekday === "måndag");
    expect(monday.length).toBe(3);
    expect(monday[0].name).toBe("Det gröna");
    expect(monday[0].description).toContain("Tortellini");
    expect(monday[1].name).toBe("Husman");
    expect(monday[2].name).toBe("Internationell");

    const tuesday = lunches.filter((l) => l.weekday === "tisdag");
    expect(tuesday.length).toBe(3);
    expect(tuesday[0].description).toContain("Vegoburgare");
  });

  it("uses current week regardless of site week number", () => {
    const dom = new JSDOM(`
      <div class="entry-content">
        <h2 class="wp-block-heading">Vecka 99</h2>
        <p>Måndag</p>
        <p>Det gröna: Pasta.Husman: Köttbullar.Internationell: Sushi.</p>
      </div>
    `);

    const lunches = parser.extractMenu(dom.window.document);
    expect(lunches[0].week).toBe(parser._getCurrentWeek());
  });

  it("skips closed days", () => {
    const dom = new JSDOM(`
      <div class="entry-content">
        <h2 class="wp-block-heading">Vecka 14</h2>
        <p>Fredag – STÄNGT</p>
        <p>Det gröna: Husman: Internationell:</p>
      </div>
    `);

    const lunches = parser.extractMenu(dom.window.document);
    expect(lunches.length).toBe(0);
  });

  it("extracts a weekday whose label is glued to the previous day's dishes", () => {
    // Source frequently appends the next day's label to the end of the prior
    // day's dish paragraph, e.g. "...sötsur såsOnsdag" with no separate header.
    const dom = new JSDOM(`
      <div class="entry-content">
        <p>Tisdag</p>
        <p>Det gröna: Vetekornsotto.Husman: Spättafile.Internationell: Sticky chickenOnsdag</p>
        <p>Det gröna: MajsFritters.Husman: Pytt i panna.Internationell: Boeuf bourguignon.</p>
      </div>
    `);

    const lunches = parser.extractMenu(dom.window.document);

    const onsdag = lunches.filter((l) => l.weekday === "onsdag");
    expect(onsdag.length).toBe(3);
    expect(onsdag[0].name).toBe("Det gröna");
    expect(onsdag[0].description).toContain("MajsFritters");
    expect(onsdag[2].description).toContain("Boeuf bourguignon");

    // Tuesday's Internationell must not be polluted by the trailing "Onsdag".
    const tuesdayIntl = lunches.find(
      (l) => l.weekday === "tisdag" && l.name === "Internationell",
    );
    expect(tuesdayIntl.description).toBe("Sticky chicken");
  });

  it("does not emit duplicate weekday+category entries when a closed day is inlined after another day's dishes", () => {
    // Real Midsummer week: Torsdag's dishes are immediately followed, in the
    // same paragraph, by an inlined closed Fredag. The old parser leaked the
    // Fredag closure text into torsdag, producing duplicate "Det gröna" rows.
    const dom = new JSDOM(`
      <div class="entry-content">
        <p>Torsdag</p>
        <p>Det gröna: Bibimbap sojafärs.Husman: Raggmunkar.Internationell: Bibimbap nötfärs Fredag Det gröna: Husman: STÄNGT — GLAD MIDSOMMAR — STÄNGTInternationell: ( Vi är tillbaka Måndag 22 Juni)</p>
      </div>
    `);

    const lunches = parser.extractMenu(dom.window.document);

    // No duplicate weekday+category combinations.
    const keys = lunches.map((l) => `${l.weekday}|${l.name}`);
    expect(new Set(keys).size).toBe(keys.length);

    // Torsdag gets exactly its three real dishes.
    const torsdag = lunches.filter((l) => l.weekday === "torsdag");
    expect(torsdag.length).toBe(3);
    expect(torsdag.map((l) => l.name)).toEqual([
      "Det gröna",
      "Husman",
      "Internationell",
    ]);
    expect(
      torsdag.find((l) => l.name === "Internationell").description,
    ).toBe("Bibimbap nötfärs");

    // Fredag is closed (STÄNGT) and must not appear at all.
    expect(lunches.filter((l) => l.weekday === "fredag").length).toBe(0);
  });

  it("ends the last dish at its paragraph, not at the end of the page", () => {
    // Live 2026-12-26: Friday's Internationell was stored with every
    // paragraph after it appended (the Friday treat, the weekly salad, the
    // price lines, the allergy note and the newsletter prompt).
    const dom = new JSDOM(`
      <div class="entry-content">
        <p><strong>Torsdag</strong></p>
        <p><strong>Det gröna:</strong> Fylld aubergine<br><strong>Husman:</strong> Pannbiff<br><strong>Internationell:</strong> Marockansk högrevsgryta</p>
        <p><br><strong>Fredag&nbsp;</strong><br><br><strong>Det gröna: </strong>Majsfritters<br><strong>Husman:</strong> Kåldolmar<br><strong>Internationell:</strong> Ubåtshallens pyttipanna med senapskräm,
          inlagda rödbetor och stekt ägg</p>
        <p><em>På fredagar bjuder vi på något sött efter maten</em></p>
        <p><strong>Veckans Sallad:</strong> Caesarsallad med kyckling</p>
        <p><strong>Dagens Lunch eller veckans sallad 135,-</strong></p>
        <p>Med reservation för ändringar</p>
      </div>
    `);

    const lunches = parser.extractMenu(dom.window.document);

    expect(lunches).toHaveLength(6);
    const fridayIntl = lunches.find(
      (l) => l.weekday === "fredag" && l.name === "Internationell",
    );
    expect(fridayIntl.description).toBe(
      "Ubåtshallens pyttipanna med senapskräm, inlagda rödbetor och stekt ägg",
    );
  });

  it("reads a dish whose category label and text are in separate paragraphs", () => {
    const dom = new JSDOM(`
      <div class="entry-content">
        <p>Måndag</p>
        <p>Det gröna:</p>
        <p>Gnocchi i tomatsås</p>
        <p>Husman: Karré</p>
      </div>
    `);

    const lunches = parser.extractMenu(dom.window.document);

    expect(lunches.map((l) => [l.name, l.description])).toEqual([
      ["Det gröna", "Gnocchi i tomatsås"],
      ["Husman", "Karré"],
    ]);
  });

  it("extracts a full Mon-Thu week with no duplicates (Midsummer-week shape)", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 5, 17, 12));
    const dom = new JSDOM(`
      <div class="entry-content">
        <p>15 Juni till 19 Juni</p>
        <p>Måndag</p>
        <p>Det gröna: M1.Husman: M2.Internationell: M3.</p>
        <p>Tisdag</p>
        <p>Det gröna: T1.Husman: T2.Internationell: T3Onsdag</p>
        <p>Det gröna: O1.Husman: O2.Internationell: O3.</p>
        <p>Torsdag</p>
        <p>Det gröna: To1.Husman: To2.Internationell: To3 Fredag Det gröna: Husman: STÄNGT — GLAD MIDSOMMAR — STÄNGTInternationell: ( tillbaka Måndag 22 Juni)</p>
        <p>Dagens Lunch 129,-</p>
      </div>
    `);

    const lunches = parser.extractMenu(dom.window.document);

    expect(lunches.length).toBe(12);
    const days = [...new Set(lunches.map((l) => l.weekday))];
    expect(days).toEqual(["måndag", "tisdag", "onsdag", "torsdag"]);

    const keys = lunches.map((l) => `${l.weekday}|${l.name}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  // Live markup during the 2026 Juluppehåll (closed 21 December to 4 January):
  // the Veckans Meny page kept the last served week, heading split as
  // "<strong>Vecka 5</strong>1" and the dates in a paragraph of their own.
  const christmasBreakPage = `
    <div class="entry-content">
      <p class="wp-block-paragraph"></p>
      <h2 class="wp-block-heading has-medium-font-size"><strong>Vecka 5</strong>1</h2>
      <p class="wp-block-paragraph"></p>
      <p class="wp-block-paragraph">14 December till 18 December</p>
      <p class="wp-block-paragraph"><strong>Måndag</strong></p>
      <p class="wp-block-paragraph"><strong>Det gröna:</strong> Gnocchi i krämig tomatsås</p>
      <p class="wp-block-paragraph"><strong>Husman:</strong> Ugnsbakad karré med julkryddor</p>
      <p class="wp-block-paragraph"><strong>Internationell:</strong> Cevapcici med kajmak</p>
      <p class="wp-block-paragraph"><strong>Dagens Lunch eller veckans sallad 135,-</strong></p>
    </div>
  `;

  it("returns no lunches when the page's date line names an earlier week", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 28, 12));
    const dom = new JSDOM(christmasBreakPage);

    expect(parser.extractMenu(dom.window.document)).toEqual([]);
  });

  it("returns the lunches during the week the page's date line names", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 16, 12));
    const dom = new JSDOM(christmasBreakPage);

    const lunches = parser.extractMenu(dom.window.document);

    expect(lunches.map((l) => [l.weekday, l.name, l.week, l.price])).toEqual([
      ["måndag", "Det gröna", 51, 135],
      ["måndag", "Husman", 51, 135],
      ["måndag", "Internationell", 51, 135],
    ]);
  });

  it("reads a January date line across the turn of the year", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 31, 12));
    const dom = new JSDOM(`
      <div class="entry-content">
        <p>28 December till 1 Januari</p>
        <p>Måndag</p>
        <p>Det gröna: M1.Husman: M2.Internationell: M3.</p>
        <p>Dagens Lunch 135,-</p>
      </div>
    `);
    expect(parser.extractMenu(dom.window.document).length).toBe(3);

    vi.setSystemTime(new Date(2027, 0, 5, 12));
    expect(parser.extractMenu(dom.window.document)).toEqual([]);
  });
});
