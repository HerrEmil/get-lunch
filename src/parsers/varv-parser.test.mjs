import { beforeAll, describe, expect, it, beforeEach, vi } from "vitest";
import { VarvParser } from "./varv-parser.mjs";

function createParser() {
  const parser = new VarvParser();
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

// Lunch and evening sections verbatim from https://varvmalmo.com/menu, week 51 2026
const MOCK_HTML = `
<section class="varv-web-menu" id="varv-lunch" aria-labelledby="varv-lunch-heading">
  <div class="varv-menu-intro">
    <h2 class="varv-menu-eyebrow" id="varv-lunch-heading">Varv’s Lunch Week 51</h2>
    <div class="varv-menu-intro-body"><p class="varv-menu-intro-copy">Our lunch restaurant is open every weekday, <em>11.30–13.30.</em><br>All Lunches include salad &amp; bread + coffee to take away<br><em>Lunch 165kr</em></p></div>
    <a class="varv-book-link" href="https://www.varvmalmo.com/booking" aria-label="Book lunch">Book here</a>
  </div>
  <div class="varv-menu-groups">
    <div class="varv-menu-group">
      <h3>Monday</h3>
      <ul class="varv-menu-items">
        <li><span class="varv-menu-description">Beef tartare, Dijon mayonnaise, celery, pine nuts, fries</span></li>
        <li><span class="varv-menu-description">Gnocchi, tomato sauce, stracciatella, basil, olives</span></li>
      </ul>
    </div>
    <div class="varv-menu-group">
      <h3>Tuesday</h3>
      <ul class="varv-menu-items">
        <li><span class="varv-menu-description">Meatballs, potatoes, cucumber, lingonberry, pepper sauce</span></li>
        <li><span class="varv-menu-description">Farrotto, trumpet mushroom, chives, parmesan, rocket</span></li>
      </ul>
    </div>
    <div class="varv-menu-group">
      <h3>Wednesday</h3>
      <ul class="varv-menu-items">
        <li><span class="varv-menu-description">Pollock, savoy cabbage, potato, butter sauce, dill, chives</span></li>
        <li><span class="varv-menu-description">Hummus, pointed cabbage, harissa butter, almond, mint</span></li>
      </ul>
    </div>
    <div class="varv-menu-group">
      <h3>Thursday</h3>
      <ul class="varv-menu-items">
        <li><span class="varv-menu-description">Duck leg, Puy lentils, tarragon, shallots, mustard, cornichons</span></li>
        <li><span class="varv-menu-description">Pasta casarecce, parmesan sauce, artichoke, oregano</span></li>
      </ul>
    </div>
    <div class="varv-menu-group">
      <h3>Friday</h3>
      <ul class="varv-menu-items">
        <li><span class="varv-menu-description">Schnitzel, potatoes, peas, Café de Paris, gravy</span></li>
        <li><span class="varv-menu-description">Puy lentils, pumpkin purée, braised endive, parsley</span></li>
      </ul>
    </div>
  </div>
</section>
<section class="varv-web-menu" id="varv-dinner" aria-labelledby="varv-dinner-heading">
  <div class="varv-menu-intro">
    <h2 class="varv-menu-eyebrow" id="varv-dinner-heading">Varv’s Evening Menu</h2>
    <div class="varv-menu-intro-body"><p class="varv-menu-intro-copy">Our evening restaurant is open every <em>Wednesday – Saturday, 17.00 – 22.00.</em> Join us and enjoy our evening menu limited special, <em>350kr for three courses.</em></p></div>
    <a class="varv-book-link" href="https://www.varvmalmo.com/booking" aria-label="Book dinner">Book here</a>
  </div>
  <div class="varv-menu-groups">
    <div class="varv-menu-group">
      <h3>Snacks</h3>
      <ul class="varv-menu-items">
        <li><span class="varv-menu-description">Charcuterie, feferoni</span> <em class="varv-menu-price">75</em></li>
        <li><span class="varv-menu-description">Olives</span> <em class="varv-menu-price">55</em></li>
        <li><span class="varv-menu-description">Anchovies, grilled bread, lemon</span> <em class="varv-menu-price">95</em></li>
        <li><span class="varv-menu-description">Duck rillette, mustard, cornichons &amp; shallots</span> <em class="varv-menu-price">95</em></li>
      </ul>
    </div>
    <div class="varv-menu-group">
      <h3>Starters <em class="varv-menu-price">110kr</em></h3>
      <ul class="varv-menu-items">
        <li><span class="varv-menu-description">Hamachi, green apple, kohlrabi</span></li>
        <li><span class="varv-menu-description">Fresh goat’s cheese, leeks, pine nuts, sauce grenobloise</span></li>
        <li><span class="varv-menu-description">Beef tartare, marrow emulsion, rye, mustard seeds, feta</span></li>
      </ul>
    </div>
    <div class="varv-menu-group">
      <h3>Main Course <em class="varv-menu-price">245kr</em></h3>
      <ul class="varv-menu-items">
        <li><span class="varv-menu-description">Onglet, Hasselback potatoes, salad, pepper sauce</span></li>
        <li><span class="varv-menu-description">Char, fennel, tomato, mussels</span></li>
        <li><span class="varv-menu-description">Mushroom-stuffed potato dumpling, porcini sauce, kale</span></li>
        <li><span class="varv-menu-description">Beef tartare, marrow emulsion, rye, mustard seeds, feta &amp; fries</span></li>
      </ul>
    </div>
    <div class="varv-menu-group">
      <h3>Dessert <em class="varv-menu-price">95kr</em></h3>
      <ul class="varv-menu-items">
        <li><span class="varv-menu-description">Apple, roasted oats, vanilla cream, almond cake</span></li>
        <li><span class="varv-menu-description">Baked chocolate, cherry, sour cream</span></li>
        <li><span class="varv-menu-description">Pain d’épices, blue cornflower, fig jam, walnuts</span></li>
        <li><span class="varv-menu-description">Three cheeses, marmalade, crispbread</span></li>
      </ul>
    </div>
  </div>
</section>
`;

let JSDOM;

beforeAll(async () => {
  vi.doUnmock("jsdom");
  ({ JSDOM } = await import("jsdom"));
});

describe("VarvParser", () => {
  let parser;

  beforeEach(() => {
    parser = createParser();
  });

  it("extracts week number from H2", () => {
    const dom = new JSDOM(`
      <html><body>
        <h2>Lunch menu week 32, 11:30 — 14:00</h2>
      </body></html>
    `);
    const document = dom.window.document;
    expect(parser.extractWeekNumber(document)).toBe(32);
  });

  it("extracts week number from legacy H1 markup", () => {
    const dom = new JSDOM(`
      <html><body>
        <h1>Lunch menu week 14, 11:30 — 14:00</h1>
      </body></html>
    `);
    const document = dom.window.document;
    expect(parser.extractWeekNumber(document)).toBe(14);
  });

  it("extracts price from H2", () => {
    const dom = new JSDOM(`
      <html><body>
        <h2>Lunch for 145</h2>
      </body></html>
    `);
    const document = dom.window.document;
    expect(parser.extractPrice(document)).toBe(145);
  });

  it("returns null when no lunch price is published", () => {
    const dom = new JSDOM(`
      <html><body>
        <h2>Lunch menu week 32, 11:30 — 14:00</h2>
        <h2>Breakfast</h2>
        <p>Yoghurt, granola 45 kr</p>
        <h2>Coffee</h2>
        <p>Cappuccino 38 kr</p>
      </body></html>
    `);
    const document = dom.window.document;
    expect(parser.extractPrice(document)).toBeNull();
  });

  it("extracts dishes grouped by day with Swedish weekday names", () => {
    const dom = new JSDOM(`
      <html><body>
        <h2>Lunch menu week 32, 11:30 — 14:00</h2>
        <p>All lunches include salad and bread.</p>
        <h2>Monday</h2>
        <p>Beef tartare, soy, jerusalem artichokes, coriander &amp; fries</p>
        <p>Pointed cabbage, hummous, harissa, almonds &amp; mint</p>
        <h2>Tuesday</h2>
        <p>Cottage pie (beef mince topped with potato mash)</p>
        <p>Gnocchi, taleggio, radicchio, peppers</p>
      </body></html>
    `);
    const document = dom.window.document;
    const dayDishes = parser.extractDayDishes(document);

    expect(dayDishes).toHaveLength(2);

    expect(dayDishes[0].weekday).toBe("måndag");
    expect(dayDishes[0].dishes).toHaveLength(2);
    expect(dayDishes[0].dishes[0]).toContain("Beef tartare");
    expect(dayDishes[0].dishes[1]).toContain("Pointed cabbage");

    expect(dayDishes[1].weekday).toBe("tisdag");
    expect(dayDishes[1].dishes).toHaveLength(2);
    expect(dayDishes[1].dishes[0]).toContain("Cottage pie");
    expect(dayDishes[1].dishes[1]).toContain("Gnocchi");
  });

  it("does not count an italic disclaimer paragraph as a dish", () => {
    const dom = new JSDOM(`
      <html><body>
        <h2>Friday</h2>
        <p>Pork Schnitzel, potato, peas, café de paris, gravy</p>
        <p>or</p>
        <p>Mozzarella, tomatoes, fermented chilli, string beans, lovage</p>
        <p></p>
        <p><em>All dishes are available for take-away.</em></p>
        <h2>Breakfast</h2>
      </body></html>
    `);
    const document = dom.window.document;
    const dayDishes = parser.extractDayDishes(document);

    expect(dayDishes).toHaveLength(1);
    expect(dayDishes[0].dishes).toHaveLength(2);
    expect(dayDishes[0].dishes.join(" ")).not.toContain("take-away");
  });

  it("extracts full menu data end-to-end", () => {
    const dom = new JSDOM(`
      <html><body>
        <h2>Lunch menu week 32, 11:30 — 14:00</h2>
        <p>All lunches include salad and bread.</p>
        <h2>Monday</h2>
        <p>Beef tartare, soy, jerusalem artichokes, coriander &amp; fries</p>
        <p>Pointed cabbage, hummous, harissa, almonds &amp; mint</p>
        <h2>Tuesday</h2>
        <p>Cottage pie (beef mince topped with potato mash)</p>
        <p>Gnocchi, taleggio, radicchio, peppers</p>
        <h2>Wednesday</h2>
        <p>Fish and chips</p>
        <p>Mushroom risotto</p>
        <h2>Thursday</h2>
        <p>Steak frites</p>
        <p>Cauliflower gratin</p>
        <h2>Friday</h2>
        <p>Fish tacos</p>
        <p>Bean burrito</p>
        <p><em>All dishes are available for take-away.</em></p>
        <h2>Breakfast</h2>
        <p>Yoghurt, granola 45 kr</p>
      </body></html>
    `);
    const document = dom.window.document;
    const { week, price, dayDishes } = parser.extractMenuData(document);

    expect(week).toBe(32);
    expect(price).toBeNull();
    expect(dayDishes).toHaveLength(5);
    expect(dayDishes[4].weekday).toBe("fredag");
    expect(dayDishes[4].dishes).toHaveLength(2);
  });

  it("extracts full menu data from legacy H1 + priced markup", () => {
    const dom = new JSDOM(`
      <html><body>
        <h1>Lunch menu week 14, 11:30 — 14:00</h1>
        <h2>Lunch for 145</h2>
        <p>All lunches include salad and bread.</p>
        <h2>Monday</h2>
        <p>Beef tartare, soy, jerusalem artichokes, coriander &amp; fries</p>
        <p>Pointed cabbage, hummous, harissa, almonds &amp; mint</p>
        <h2>Tuesday</h2>
        <p>Cottage pie (beef mince topped with potato mash)</p>
        <p>Gnocchi, taleggio, radicchio, peppers</p>
      </body></html>
    `);
    const document = dom.window.document;
    const { week, price, dayDishes } = parser.extractMenuData(document);

    expect(week).toBe(14);
    expect(price).toBe(145);
    expect(dayDishes).toHaveLength(2);
  });

  it("returns empty array when no day headings found", () => {
    const dom = new JSDOM(`
      <html><body>
        <h2>Lunch menu week 32</h2>
        <p>No menu this week</p>
      </body></html>
    `);
    const document = dom.window.document;
    const dayDishes = parser.extractDayDishes(document);
    expect(dayDishes).toHaveLength(0);
  });

  it("skips non-day H2 headings", () => {
    const dom = new JSDOM(`
      <html><body>
        <h2>Lunch for 145</h2>
        <h2>Monday</h2>
        <p>Dish 1</p>
        <h2>Special offers</h2>
        <p>Some promo text</p>
        <h2>Tuesday</h2>
        <p>Dish 2</p>
      </body></html>
    `);
    const document = dom.window.document;
    const dayDishes = parser.extractDayDishes(document);

    expect(dayDishes).toHaveLength(2);
    expect(dayDishes[0].weekday).toBe("måndag");
    expect(dayDishes[1].weekday).toBe("tisdag");
  });

  it("emits no lunches when no lunch price is published", async () => {
    const dom = new JSDOM(`
      <html><body>
        <h2>Lunch menu week 32, 11:30 — 14:00</h2>
        <h2>Monday</h2>
        <p>Beef tartare, soy, jerusalem artichokes, coriander &amp; fries</p>
        <p>Pointed cabbage, hummous, harissa, almonds &amp; mint</p>
        <h2>Breakfast</h2>
        <p>Yoghurt, granola 45 kr</p>
      </body></html>
    `);
    parser.fetchDocument = () => Promise.resolve(dom.window.document);

    await expect(parser.parseMenu()).resolves.toEqual([]);
  });

  it("emits priced lunches when a lunch price is published", async () => {
    const dom = new JSDOM(`
      <html><body>
        <h2>Lunch menu week 32, 11:30 — 14:00</h2>
        <h2>Lunch for 165</h2>
        <h2>Monday</h2>
        <p>Beef tartare, soy, jerusalem artichokes, coriander &amp; fries</p>
        <p>Pointed cabbage, hummous, harissa, almonds &amp; mint</p>
      </body></html>
    `);
    parser.fetchDocument = () => Promise.resolve(dom.window.document);

    const lunches = await parser.parseMenu();

    expect(lunches).toHaveLength(2);
    expect(lunches[0].price).toBe(165);
    expect(lunches[0].week).toBe(32);
    expect(lunches[0].weekday).toBe("måndag");
  });

  it("reads the varv-lunch section and nothing from the evening menu", async () => {
    const dom = new JSDOM(MOCK_HTML);
    parser.fetchDocument = () => Promise.resolve(dom.window.document);

    const lunches = await parser.parseMenu();

    expect(lunches.map(({ weekday, name }) => [weekday, name])).toEqual([
      ["måndag", "Beef tartare, Dijon mayonnaise, celery, pine nuts, fries"],
      ["måndag", "Gnocchi, tomato sauce, stracciatella, basil, olives"],
      ["tisdag", "Meatballs, potatoes, cucumber, lingonberry, pepper sauce"],
      ["tisdag", "Farrotto, trumpet mushroom, chives, parmesan, rocket"],
      ["onsdag", "Pollock, savoy cabbage, potato, butter sauce, dill, chives"],
      ["onsdag", "Hummus, pointed cabbage, harissa butter, almond, mint"],
      [
        "torsdag",
        "Duck leg, Puy lentils, tarragon, shallots, mustard, cornichons",
      ],
      ["torsdag", "Pasta casarecce, parmesan sauce, artichoke, oregano"],
      ["fredag", "Schnitzel, potatoes, peas, Café de Paris, gravy"],
      ["fredag", "Puy lentils, pumpkin purée, braised endive, parsley"],
    ]);
    expect(lunches.every(({ week }) => week === 51)).toBe(true);
    expect(lunches.every(({ price }) => price === 165)).toBe(true);
  });

  it("emits no lunches when only the evening menu has prices", async () => {
    const dom = new JSDOM(MOCK_HTML.replace("<em>Lunch 165kr</em>", ""));
    parser.fetchDocument = () => Promise.resolve(dom.window.document);

    await expect(parser.parseMenu()).resolves.toEqual([]);
  });

  it("returns correct getName and getUrl", () => {
    expect(parser.getName()).toBe("Varv");
    expect(parser.getUrl()).toBe("https://varvmalmo.com/menu");
  });
});
