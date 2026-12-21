/**
 * Kockum Fritid Restaurant Parser (FreDa49)
 * Extracts lunch menu from FreDa49's lunch page at Kockum Fritid
 *
 * The page has appeared in four formats over time, so extraction is tiered:
 *  1. Weekday-header format: "Lunch vecka N" + måndag/tisdag/... headers with
 *     dishes under each day, followed by all-week sections ("Veckans
 *     vegetariska", "Veckans sallader", "Veckans 3 smörrebröd").
 *  2. Flat weekly list (seen 2026-07): "Lunchmeny vecka N" followed by
 *     bold-span dish names with non-bold description lines. No weekday
 *     grouping — every dish is served all week. Price in "pris 136kr" line.
 *  3. Menu image (seen 2026-12): the weekly menu is published only as a
 *     typeset A4 image, <img src=".../onewebmedia/vecka 51 stående A4.jpeg">,
 *     with no text anywhere on the site. The image is OCR'd (tesseract.js,
 *     Swedish) and its lines are fed through the tier-1 weekday logic. The
 *     price and the week are read from the image itself and are never
 *     defaulted — see parseOcrMenuLines.
 *  4. Affärsluncher fallback (seen when no weekly menu is published): a
 *     "Vårens affärsluncher i Malmö" section with numbered dishes
 *     ("1. Fläskfilé ..."), applied to all weekdays. Price in the
 *     "Affärslunchen kostar 195kr" line. Not used when a menu image is
 *     present: an image means a weekly menu IS published, and showing 195 kr
 *     catering dishes in its place because the OCR came up empty would mislead.
 *
 * Menu content lives in <p class="mobile-undersized-upper"> elements, except
 * the all-week section headings — see collectMenuParagraphs. A dish is a GROUP
 * of paragraphs rather than a paragraph — see parseWeekdayFormat.
 */

import { createRequire } from "node:module";
import path from "node:path";
import { BaseParser } from "./base-parser.mjs";
import { SWEDISH_WEEKDAYS } from "./parser-interfaces.mjs";

const DEFAULT_WEEKLY_PRICE = 136;
const DEFAULT_BUSINESS_PRICE = 195;

// The CMS serves images through its resizing proxy (impro.usercontent.one);
// the untouched upload lives under the site's own /onewebmedia/ path.
const MENU_IMAGE_SELECTOR = 'img[src*="onewebmedia/vecka"]';
const MENU_IMAGE_BASE = "https://www.freda49.se/onewebmedia/";

// Lines of the menu image that are never a dish, wherever they sit.
const OCR_NON_DISH_LINE = /välkom|^serveras(\s|$)|(^|\s)ingår(\s|$)/i;

const isValidWeek = (week) => Number.isInteger(week) && week >= 1 && week <= 53;

/**
 * Locate the weekly menu image and return the URL of the original upload plus
 * the week number from its filename ("vecka 51 stående A4.jpeg"), or null when
 * the page has no such image.
 */
export function findMenuImage(document) {
  const src = document.querySelector(MENU_IMAGE_SELECTOR)?.getAttribute("src");
  const file = src?.match(/onewebmedia\/(vecka[^?#]*)/i)?.[1];
  if (!file) return null;

  let name = file;
  try {
    name = decodeURIComponent(file);
  } catch {
    // malformed escape — the raw name is still good enough for the week
  }
  const week = parseInt(name.match(/^vecka[\s_-]*(\d{1,2})(?!\d)/i)?.[1]);
  return {
    url: MENU_IMAGE_BASE + file,
    week: isValidWeek(week) ? week : null,
  };
}

const wordsText = (words) => words.map((w) => w.text).join(" ");
const centerY = (bbox) => (bbox.y0 + bbox.y1) / 2;
const median = (values) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

/**
 * Turn one vertical run of text into output lines, inserting "" where the
 * layout separates two blocks:
 *  - at an ornament. The menu's decorative glyphs come out of the OCR as junk
 *    tokens ("v", "Lå", "NE", "-«"); anything with fewer than three letters
 *    and no digit is one of those, never a dish line.
 *  - at a vertical gap clearly larger than the run's own line pitch — the OCR
 *    sometimes drops an ornament altogether, and the gap is what remains.
 */
function pushFlow(out, items) {
  const sorted = [...items].sort((a, b) => a.y - b.y);
  const minPitch = 0.6 * (median(sorted.map((i) => i.height)) || 0);
  const pitches = [];
  for (let i = 1; i < sorted.length; i++) {
    const pitch = sorted[i].y - sorted[i - 1].y;
    if (pitch > minPitch) pitches.push(pitch);
  }
  const gapLimit = pitches.length ? 1.6 * Math.min(...pitches) : Infinity;

  let previous = null;
  for (const item of sorted) {
    const letters = item.text.replace(/[^\p{L}]/gu, "").length;
    if (letters < 3 && !/\d/.test(item.text)) {
      out.push("");
      previous = null;
      continue;
    }
    if (previous && item.y - previous.y > gapLimit) out.push("");
    out.push(item.text);
    previous = item;
  }
}

/**
 * Rebuild reading order from OCR output. Pure: takes the OCR lines
 * (`[{ bbox: {x0,y0,x1,y1}, words: [{ text, bbox }] }]`) and returns text
 * lines, with "" marking a block boundary.
 *
 * The image is a single centred column (week, price, the five weekdays)
 * followed by a footer of side-by-side columns, each under its own "VECKANS
 * ..." heading. Tesseract reads straight across those columns, giving lines
 * like "kryddsmör, skysås & ärtor romansallad, matvete, stekt sill & picklad
 * rödlök" — three dishes in one. So: find the row that holds two or more
 * "VECKANS" headings, cut the page between those headings, and emit the
 * columns one after another, each under its heading.
 *
 * A line below the headings that runs across a cut without a gap (a
 * full-width footer) cannot belong to any column; it ends the column block and
 * it, and whatever follows, is dropped rather than guessed into a column.
 */
export function ocrLayoutToLines(ocrLines) {
  const lines = (ocrLines || [])
    .map((line) => ({
      bbox: line.bbox,
      words: (line.words || []).filter((w) => w.text?.trim()),
    }))
    .filter((line) => line.words.length > 0)
    .sort((a, b) => a.bbox.y0 - b.bbox.y0);

  const asItem = (line, words = line.words) => ({
    text: wordsText(words),
    y: centerY(line.bbox),
    height: line.bbox.y1 - line.bbox.y0,
  });

  // The heading row: the first "VECKANS" word that has another one beside it.
  // Matched per word rather than per line, since the OCR may or may not have
  // merged the headings into one line.
  const headings = lines.flatMap((line) =>
    line.words
      .filter((w) => /^veckans$/i.test(w.text))
      .map((word) => ({ line, word })),
  );
  const sameRow = (a, b) =>
    Math.abs(centerY(a.word.bbox) - centerY(b.word.bbox)) <
    a.word.bbox.y1 - a.word.bbox.y0;
  const anchor = headings.find((h) =>
    headings.some((o) => o !== h && sameRow(h, o)),
  );

  const out = [];
  if (!anchor) {
    pushFlow(
      out,
      lines.map((line) => asItem(line)),
    );
    return out;
  }

  const row = headings.filter((h) => sameRow(anchor, h));
  const headingLines = new Set(row.map((h) => h.line));
  const rowTop = Math.min(...[...headingLines].map((l) => l.bbox.y0));
  const rowBottom = Math.max(...[...headingLines].map((l) => l.bbox.y1));

  pushFlow(
    out,
    lines.filter((l) => centerY(l.bbox) < rowTop).map((line) => asItem(line)),
  );

  // Each column's heading runs from its "VECKANS" to the next one; the cut
  // between two columns is midway between one heading's end and the next's
  // start.
  const starts = row.map((h) => h.word.bbox.x0).sort((a, b) => a - b);
  const headingWords = [...headingLines].flatMap((l) => l.words);
  const columnHeadings = starts.map((start, i) =>
    headingWords
      .filter(
        (w) =>
          (i === 0 || w.bbox.x0 >= start) &&
          (i === starts.length - 1 || w.bbox.x0 < starts[i + 1]),
      )
      .sort((a, b) => a.bbox.x0 - b.bbox.x0),
  );
  const cuts = starts
    .slice(1)
    .map(
      (start, i) =>
        (Math.max(...columnHeadings[i].map((w) => w.bbox.x1)) + start) / 2,
    );
  const columnOf = (word) => {
    const x = (word.bbox.x0 + word.bbox.x1) / 2;
    const index = cuts.findIndex((cut) => x < cut);
    return index === -1 ? cuts.length : index;
  };

  const columns = columnHeadings.map((words) => [
    {
      text: wordsText(words),
      y: (rowTop + rowBottom) / 2,
      height: rowBottom - rowTop,
    },
  ]);
  for (const line of lines.filter((l) => centerY(l.bbox) > rowBottom)) {
    const parts = columns.map(() => []);
    for (const word of line.words) parts[columnOf(word)].push(word);

    const height = line.bbox.y1 - line.bbox.y0;
    const spansCut = parts.some((left, i) => {
      const right = parts[i + 1];
      if (!left.length || !right?.length) return false;
      const gap =
        Math.min(...right.map((w) => w.bbox.x0)) -
        Math.max(...left.map((w) => w.bbox.x1));
      return gap < 1.5 * height;
    });
    if (spansCut) break;

    parts.forEach((words, i) => {
      if (words.length) {
        words.sort((a, b) => a.bbox.x0 - b.bbox.x0);
        columns[i].push(asItem(line, words));
      }
    });
  }

  for (const column of columns) {
    out.push("");
    pushFlow(out, column);
  }
  return out;
}

/**
 * Default OCR step: Swedish tesseract.js on the image bytes, returning the
 * recognised lines with word boxes (the shape ocrLayoutToLines takes).
 *
 * tesseract.js is imported lazily so no other parser, and not the apiServer
 * bundle, pays for it. Everything it needs is local — the wasm core and the
 * traineddata ship in node_modules (see tools/collector-package-patterns.mjs)
 * — so the Lambda makes no download, and `cacheMethod: "none"` stops it from
 * writing the traineddata to the working directory, which is read-only there.
 * `4.0.0_best_int` is the smaller of the two bundled models (2.5 MB vs
 * 6.3 MB) and reads this menu identically.
 */
async function recognizeWithTesseract(imageBuffer) {
  const { createWorker } = await import("tesseract.js");
  const nodeRequire = createRequire(import.meta.url);
  const langPath = path.join(
    path.dirname(nodeRequire.resolve("@tesseract.js-data/swe/package.json")),
    "4.0.0_best_int",
  );

  const worker = await createWorker("swe", 1, {
    langPath,
    gzip: true,
    cacheMethod: "none",
  });
  try {
    const { data } = await worker.recognize(
      imageBuffer,
      {},
      { text: false, blocks: true },
    );
    return (data.blocks || []).flatMap((block) =>
      block.paragraphs.flatMap((paragraph) =>
        paragraph.lines.map((line) => ({
          bbox: line.bbox,
          words: line.words.map((w) => ({ text: w.text, bbox: w.bbox })),
        })),
      ),
    );
  } finally {
    // The worker is a thread; left running it keeps the process alive.
    await worker.terminate();
  }
}

export class KockumParser extends BaseParser {
  constructor(config = {}) {
    super({
      name: "Kockum Fritid",
      url: "https://www.freda49.se/lunch-malmo.html",
      timeout: 30000,
      retries: 3,
      retryDelay: 1000,
      ...config,
    });
    // Injectable so tests (and any other OCR backend) can replace tesseract:
    // (imageBuffer) => [{ bbox, words: [{ text, bbox }] }]
    this.recognizeImage = config.recognizeImage || recognizeWithTesseract;
  }

  getName() {
    return "Kockum Fritid";
  }

  getUrl() {
    return "https://www.freda49.se/lunch-malmo.html";
  }

  async parseMenu() {
    try {
      await this.logger.info("Starting Kockum Fritid menu parsing");

      const document = await this.fetchDocument();

      // Tiers 1–2: the menu as text.
      let lunches = this.extractWeeklyMenu(document);
      if (lunches.length === 0) {
        const image = findMenuImage(document);
        // Tier 3: the menu as an image. Tier 4 (affärsluncher) is only for a
        // page with no weekly menu at all — see the header comment.
        lunches = image
          ? await this.extractImageMenu(image)
          : this.extractBusinessLunches(document);
      }

      await this.logger.info("Kockum Fritid parsing completed", {
        totalLunches: lunches.length,
      });

      return lunches;
    } catch (error) {
      await this.logger.error("Kockum Fritid menu parsing failed", {}, error);
      throw error;
    }
  }

  /**
   * The text tiers, synchronously: the weekly menu (tiers 1–2), else the
   * affärsluncher fallback. parseMenu puts the image tier between the two.
   */
  extractMenu(document) {
    const lunches = this.extractWeeklyMenu(document);
    return lunches.length > 0 ? lunches : this.extractBusinessLunches(document);
  }

  /** Week number and the classed menu paragraphs shared by the text tiers. */
  readTextMenu(document) {
    // Extract week number from "Lunch vecka 14/2026" or "Lunchmeny vecka 27"
    const allText = document.body?.textContent || "";
    const weekMatch = allText.match(/lunch(?:meny)?\s+vecka\s+(\d+)/i);
    const week = weekMatch ? parseInt(weekMatch[1]) : this._getCurrentWeek();

    // Menu content is in <p class="mobile-undersized-upper"> elements. One
    // traversal, then partition — collectMenuParagraphs needs the others too.
    const allParagraphs = [...document.querySelectorAll("p")];
    const paragraphs = allParagraphs.filter((p) =>
      p.classList.contains("mobile-undersized-upper"),
    );
    return { allText, week, allParagraphs, paragraphs };
  }

  /** Tiers 1–2: the weekly menu published as text. */
  extractWeeklyMenu(document) {
    const { allText, week, allParagraphs, paragraphs } =
      this.readTextMenu(document);
    if (paragraphs.length === 0) return [];

    // Tier 1: weekday-header format. It needs the section headings too, so it
    // gets the widened paragraph list; tiers 2/3 key off bold spans and must
    // not see extra bold paragraphs.
    const weekdayLunches = this.parseWeekdayFormat(
      this.collectMenuParagraphs(allParagraphs, paragraphs),
      week,
      this.extractPrice(allText),
    );
    if (weekdayLunches.length > 0) return weekdayLunches;

    // Tier 2: flat "Lunchmeny vecka N" list — dishes served all week
    return this.parseWeeklyListFormat(paragraphs, week);
  }

  /** Tier 4: affärsluncher numbered list — applied to all weekdays. */
  extractBusinessLunches(document) {
    const { week, paragraphs } = this.readTextMenu(document);
    return this.parseBusinessLunchFormat(paragraphs, week);
  }

  /**
   * Tier 3: fetch the menu image, OCR it and parse the result. An image that
   * yields no rows is logged with what was read, so an unreadable menu can be
   * told apart from an empty one in the collector logs.
   */
  async extractImageMenu(image) {
    await this.logger.info("Kockum Fritid menu is an image, running OCR", {
      imageUrl: image.url,
    });
    const response = await this.makeRequest(image.url, {
      headers: { ...this.config.headers, Accept: "image/*" },
    });
    const buffer = Buffer.from(await response.arrayBuffer());

    const lines = ocrLayoutToLines(await this.recognizeImage(buffer));
    const lunches = this.parseOcrMenuLines(lines, image.week);
    if (lunches.length === 0) {
      await this.logger.warn("Kockum Fritid menu image gave no lunches", {
        imageUrl: image.url,
        ocrText: lines.join("\n").slice(0, 2000),
      });
    }
    return lunches;
  }

  /**
   * Text-to-rows for the image tier. Pure: takes the lines ocrLayoutToLines
   * produced (plus the week from the image's filename) and returns lunch rows.
   *
   * The image uses the tier-1 layout — weekday headings, then all-week
   * "VECKANS ..." sections — so the lines go through parseWeekdayFormat. Its
   * headings are set in capitals where the HTML used bold, which is what marks
   * "VECKANS SALLADER" as a section heading here.
   *
   * Nothing is defaulted on this path. The price must be read from the image
   * (a line that starts "136 kr"); without one there are no rows, because a
   * menu whose price could not be read may not have been read right at all.
   * The week is the image's "VECKA 51", else the filename's; never the
   * current week, which would relabel a stale image as this week's menu.
   */
  parseOcrMenuLines(lines, filenameWeek = null) {
    let price = null;
    let week = null;
    const paragraphs = [];

    for (const line of lines) {
      const text = line.trim();

      const priceMatch = text.match(/^(\d{2,3})\s*kr\b/i);
      const weekMatch = text.match(/^vecka\s*(\d{1,2})(?!\d)/i);
      if (priceMatch) price ??= parseInt(priceMatch[1]);
      if (weekMatch && isValidWeek(parseInt(weekMatch[1]))) {
        week ??= parseInt(weekMatch[1]);
      }
      if (priceMatch || weekMatch || OCR_NON_DISH_LINE.test(text)) {
        paragraphs.push(this.textParagraph("")); // closes any open dish
        continue;
      }

      const isHeading = /\p{Lu}/u.test(text) && !/\p{Ll}/u.test(text);
      paragraphs.push(this.textParagraph(text, isHeading));
    }

    week ??= isValidWeek(filenameWeek) ? filenameWeek : null;
    if (price === null || week === null) return [];

    return this.parseWeekdayFormat(paragraphs, week, price);
  }

  /** A stand-in for a menu <p>, for text that did not come from the DOM. */
  textParagraph(text, bold = false) {
    return {
      textContent: text,
      getAttribute: () => (bold ? "font-weight: bold" : ""),
    };
  }

  /**
   * The all-week section headings ("Veckans sallader", "Veckans 3 smörrebröd")
   * are emitted by the CMS as <p style="font-size: 16px"> siblings WITHOUT the
   * mobile-undersized-upper class, so a class-only query drops them and every
   * following block silently inherits the previous section's context — which
   * is how salmon and chicken salads ended up tagged vegetarian. Merge those
   * headings back in, keeping document order — but only the headings and the
   * empty spacer paragraphs: widening to every unclassed sibling also drags in
   * the contact block and the like, which then have to be blocklisted one by
   * one to stop them becoming dishes. Spacers have no text to mistake for a
   * dish and they are what closes a dish group, so an unclassed one has to
   * survive: drop it and the next line is swallowed by the preceding dish.
   */
  collectMenuParagraphs(allParagraphs, classedParagraphs) {
    const classed = new Set(classedParagraphs);
    const containers = new Set(classedParagraphs.map((p) => p.parentElement));
    return allParagraphs.filter((p) => {
      if (classed.has(p)) return true;
      if (!containers.has(p.parentElement)) return false;
      const text = p.textContent.trim();
      return !text || this.matchAllWeekHeader(text, p) !== null;
    });
  }

  /**
   * Tier 1: weekday headers (måndag/tisdag/...) with dishes under each, plus
   * all-week sections ("Veckans vegetariska/sallader/3 smörrebröd") whose
   * dishes are served every weekday.
   *
   * A dish is a GROUP of consecutive paragraphs, because the CMS wraps a long
   * dish name across several <p> elements and separates real dishes with
   * empty &nbsp;/<br> spacer paragraphs. Within a group:
   *  - a bold first line is the dish name and the following lines are its
   *    description (that is where "Innehåller: ..." belongs); and
   *  - an unbold group is one wrapped name, so continuation lines — which
   *    start lower-case, the site's own wrap signal — append to the name.
   * A spacer paragraph, a heading or an info line closes the group.
   */
  parseWeekdayFormat(paragraphs, week, price) {
    // Tier 1 only claims a page that has weekday headers somewhere. Without
    // that guard the flat tier-2 layout would read its ordinary bold dish name
    // "Veckans 3 smörrebröd" as an all-week section heading. This is an
    // existence check, not an ordering one: an all-week heading sitting before
    // the first weekday header is honoured rather than skipped.
    if (!paragraphs.some((p) => this.matchWeekday(p.textContent.trim()))) {
      return [];
    }

    const dishes = [];

    let currentWeekday = null;
    let allWeekDietary = null; // non-null while inside an all-week section
    let skipRest = false;
    let group = null; // the dish being read; already appended to `dishes`

    for (const p of paragraphs) {
      const text = p.textContent.trim();
      if (!text) {
        group = null; // &nbsp;/<br> spacer paragraph — dish boundary
        continue;
      }

      // Skip the "Lunch vecka" / "Lunchmeny vecka" header
      if (/^lunch(?:meny)?\s+vecka/i.test(text)) {
        group = null;
        continue;
      }

      // Check if this is a weekday header
      const weekday = this.matchWeekday(text);
      if (weekday) {
        group = null;
        currentWeekday = weekday;
        allWeekDietary = null;
        skipRest = false;
        continue;
      }

      // All-week section header — its dishes are served every weekday
      const sectionDietary = this.matchAllWeekHeader(text, p);
      if (sectionDietary !== null) {
        group = null;
        currentWeekday = null;
        allWeekDietary = sectionDietary;
        skipRest = false;
        continue;
      }

      // Stop parsing at holiday markers or smörrebröd section
      if (/glad\s+påsk|god\s+jul|semesterstängt|stängt/i.test(text)) {
        group = null;
        skipRest = true;
        continue;
      }

      if (this.isInfoLine(text)) {
        group = null;
        continue;
      }
      // Break at start of catering/smörrebröd section — everything after is
      // noise. Note: "affärslunch" is deliberately unanchored so the boundary
      // fires on "Vårens affärsluncher i Malmö" as well.
      if (/^smörrebröd|affärslunch/i.test(text)) break;
      if (skipRest) continue;

      // Skip very short text or non-dish content (e.g. a stray ".")
      if (text.length < 5) continue;

      // Outside any weekday or all-week section there is nothing to attach to
      if (!currentWeekday && allWeekDietary === null) continue;

      const bold = this.hasBoldText(p);
      if (group && !bold) {
        if (group.bold) {
          // Description line under a bold dish name
          group.description = this.appendLine(group.description, text);
          continue;
        }
        if (!/^[A-ZÅÄÖ]/.test(text)) {
          // Wrapped continuation of an unbold dish name
          group.name = group.name.endsWith("/")
            ? `${group.name}${text}`
            : `${group.name} ${text}`;
          continue;
        }
      }

      group = {
        name: text,
        description: "",
        bold,
        allWeek: !currentWeekday,
        days: currentWeekday ? [currentWeekday] : SWEDISH_WEEKDAYS,
        dietary: allWeekDietary ?? [],
      };
      dishes.push(group);
    }

    // All-week dishes are served on the days that have a dish of their own:
    // a holiday week lists fewer weekdays (week 52 2026 stops at onsdag) and
    // the restaurant is closed on the rest.
    const openDays = SWEDISH_WEEKDAYS.filter((day) =>
      dishes.some((dish) => !dish.allWeek && dish.days.includes(day)),
    );
    if (openDays.length > 0) {
      for (const dish of dishes) {
        if (dish.allWeek) dish.days = openDays;
      }
    }

    return this.expandDishes(dishes, week, price);
  }

  /**
   * The dietary tags for an all-week block heading, or null when `text` is not
   * one. "Veckans vegetariska" is matched unanchored for backwards
   * compatibility with the older markup; the other blocks ("Veckans sallader",
   * "Veckans 3 smörrebröd") are recognised only as bold headings so a dish name
   * that happens to open with "Veckans" is not mistaken for one.
   */
  matchAllWeekHeader(text, p) {
    if (/veckans\s+vegetarisk/i.test(text)) return ["vegetarian"];
    if (/^veckans\s+/i.test(text) && this.hasBoldText(p)) return [];
    return null;
  }

  /**
   * Fan each collected dish out to one lunch row per weekday it is served.
   * `days` defaults to the whole week: tiers 2 and 3 have no weekday grouping.
   */
  expandDishes(dishes, week, price) {
    const lunches = [];
    for (const dish of dishes) {
      for (const day of dish.days || SWEDISH_WEEKDAYS) {
        lunches.push(
          this.createLunchObject({
            name: dish.name,
            description: dish.description || "",
            price,
            weekday: day,
            week,
            ...(dish.dietary ? { dietary: dish.dietary } : {}),
          }),
        );
      }
    }
    return lunches;
  }

  /** Append a continuation line to an accumulating description. */
  appendLine(existing, text) {
    return existing ? `${existing} ${text}` : text;
  }

  /**
   * Tier 2: flat weekly list under a "Lunchmeny vecka N" heading. Dish names
   * are bold spans; the following non-bold line(s) are the description.
   * There is no weekday grouping — every dish is served all week, so each
   * dish is emitted for måndag–fredag (same pattern as the old "veckans
   * vegetariska" handling).
   */
  parseWeeklyListFormat(paragraphs, week) {
    const startIdx = paragraphs.findIndex((p) =>
      /lunch(?:meny)?\s+vecka/i.test(p.textContent),
    );
    if (startIdx === -1) return [];

    let price = DEFAULT_WEEKLY_PRICE;
    const dishes = [];
    let currentDish = null;

    for (let i = startIdx + 1; i < paragraphs.length; i++) {
      const text = paragraphs[i].textContent.trim();
      if (!text) continue; // &nbsp;/<br> spacer paragraphs

      // "Serveras mellan 11.00-14.00, pris 136kr" — scoped price extraction
      const priceMatch = text.match(/pris\s*(\d{2,3})\s*kr/i);
      if (priceMatch) {
        price = parseInt(priceMatch[1]);
        continue;
      }

      if (this.isInfoLine(text)) continue;

      // Boundary: the affärsluncher/catering block ends the weekly menu
      if (/affärslunch|avhämtning|catering/i.test(text)) break;

      if (this.hasBoldText(paragraphs[i])) {
        // Bold span = new dish name (handles bold nested in a non-bold span)
        if (currentDish) dishes.push(currentDish);
        currentDish = { name: text, description: "" };
      } else if (currentDish) {
        // Non-bold line following a dish = its description
        currentDish.description = this.appendLine(currentDish.description, text);
      }
    }
    if (currentDish) dishes.push(currentDish);

    return this.expandDishes(dishes, week, price);
  }

  /**
   * Tier 3: "Vårens affärsluncher i Malmö" numbered list ("1. Fläskfilé ...").
   * Used when no weekly lunch menu is published. Dishes apply to all
   * weekdays; price comes from the "Affärslunchen kostar 195kr" line.
   */
  parseBusinessLunchFormat(paragraphs, week) {
    const startIdx = paragraphs.findIndex((p) =>
      /affärslunch/i.test(p.textContent),
    );
    if (startIdx === -1) return [];

    let price = DEFAULT_BUSINESS_PRICE;
    const dishes = [];

    for (let i = startIdx + 1; i < paragraphs.length; i++) {
      const text = paragraphs[i].textContent.trim();
      if (!text) continue;

      // Numbered dish: "1. Fläskfilé med kålfrikassé & dragonrostade potatisar"
      const dishMatch = text.match(/^\d+\.\s*(.+)$/);
      if (dishMatch) {
        dishes.push({ name: dishMatch[1].trim() });
        continue;
      }

      // "Affärslunchen kostar 195kr / person" — scoped price, ends the section
      const priceMatch = text.match(/kostar\s*(\d{2,3})\s*kr/i);
      if (priceMatch) {
        price = parseInt(priceMatch[1]);
        break;
      }

      // Any other prose after we have collected dishes ends the section
      if (dishes.length > 0) break;
    }

    return this.expandDishes(dishes, week, price);
  }

  /**
   * True for info lines that describe the menu rather than a dish, e.g.
   * "Välj mellan följande rätter", "Serveras mellan 11.00-14.00" or
   * "Ingår måltidsdryck...". These appear in both the weekday and the flat
   * weekly formats (bold or not), so both tiers must skip them. Contact
   * details ("bokning@freda49.se") are booking info, never a dish.
   */
  isInfoLine(text) {
    if (/\S+@\S+\.\w/.test(text)) return true;
    return /^(serveras\s+mellan|ingår|välj\s+mellan)/i.test(text);
  }

  /**
   * True if the paragraph (or any descendant) carries bold styling.
   * The site uses inline styles, e.g. <span style="font-weight: bold;">,
   * sometimes nested inside a non-bold span.
   */
  hasBoldText(p) {
    if (/font-weight:\s*bold/i.test(p.getAttribute?.("style") || "")) {
      return true;
    }
    const styled = p.querySelectorAll?.("[style]") || [];
    for (const el of styled) {
      if (/font-weight:\s*bold/i.test(el.getAttribute("style") || "")) {
        return true;
      }
    }
    return !!p.querySelector?.("b, strong");
  }

  extractPrice(text) {
    const match = text.match(/(\d{2,3})\s*kr/i);
    return match ? parseInt(match[1]) : DEFAULT_WEEKLY_PRICE;
  }

  matchWeekday(text) {
    const lower = text.toLowerCase().trim();
    for (const day of SWEDISH_WEEKDAYS) {
      if (lower === day || lower.startsWith(day + " ")) {
        return day;
      }
    }
    return null;
  }
}

export default KockumParser;
