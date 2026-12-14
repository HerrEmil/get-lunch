/**
 * Spill Gängtappen Restaurant Parser
 * Extends BaseParser to extract lunch menu data from Restaurang Spill (Gängtappen location)
 */

import { BaseParser } from "./base-parser.mjs";
import { SWEDISH_WEEKDAYS } from "./parser-interfaces.mjs";

export class SpillParser extends BaseParser {
  constructor(config = {}) {
    super({
      name: "Spill",
      url: "https://www.restaurangspill.se/",
      timeout: 30000,
      retries: 3,
      retryDelay: 1000,
      ...config,
    });
  }

  getName() {
    return "Spill";
  }

  getUrl() {
    return "https://www.restaurangspill.se/";
  }

  async parseMenu() {
    try {
      await this.logger.info("Starting Spill Gängtappen menu parsing");

      const document = await this.fetchDocument();

      const dagensSection = this.safeQuery(document, "#dagens");
      if (!dagensSection) {
        throw new Error("Could not find #dagens section");
      }

      const lunches = await this.extractGangtappenMenu(dagensSection);

      await this.logger.info("Spill parsing completed", {
        totalLunches: lunches.length,
      });

      return lunches;
    } catch (error) {
      await this.logger.error("Spill menu parsing failed", {}, error);
      throw error;
    }
  }

  /**
   * Extract menu items from the Gängtappen section only
   */
  async extractGangtappenMenu(container) {
    const lunches = [];

    // Find all h2/h3 elements to locate the Gängtappen section
    const headings = this.safeQuery(container, "h2, h3", true);
    if (!headings) {
      await this.logger.warn("No headings found in #dagens");
      return lunches;
    }

    // Find the Gängtappen section by looking for its heading,
    // then walk up to a container that includes the full menu content.
    let gangtappenContainer = null;
    for (const heading of headings) {
      const text = this.extractText(heading).toLowerCase();
      if (text.includes("gängtappen") || text.includes("gangtappen")) {
        // Walk up until we find a parent whose text includes both a date and a price
        let el = heading.parentElement;
        while (el && el !== container) {
          const elText = this.extractText(el).toLowerCase();
          if (
            elText.length > 100 &&
            /(?<!\d)\d{2,3}(?:kr|\s+kr\b)/i.test(elText) &&
            /\d{1,2}\/\d{1,2}/.test(elText)
          ) {
            gangtappenContainer = el;
            break;
          }
          el = el.parentElement;
        }
        break;
      }
    }

    if (!gangtappenContainer) {
      // Fallback: try the first flex-1 section (Gängtappen is listed first)
      const sections = this.safeQuery(container, "[class*='flex-1']", true);
      if (sections && sections.length > 0) {
        gangtappenContainer = sections[0];
        await this.logger.info(
          "Using first flex-1 section as Gängtappen fallback",
        );
      }
    }

    if (!gangtappenContainer) {
      await this.logger.warn("Could not find Gängtappen section");
      return lunches;
    }

    // Extract date and weekday. Both must be published on the page: a missing
    // date means the day's lunch is not posted yet, and we never substitute
    // the current week.
    const { weekday, week } = this.extractDateInfo(gangtappenContainer);

    if (!weekday || !week) {
      await this.logger.warn(
        "No published weekday and date in Gängtappen section, returning no lunches",
      );
      return lunches;
    }

    // Extract the menu text content
    const menuText = this.extractMenuText(gangtappenContainer);
    if (!menuText) {
      await this.logger.warn("No menu text found in Gängtappen section");
      return lunches;
    }

    // Extract price. No published price means no rows (never a default price).
    const price = this.extractPrice(gangtappenContainer);
    if (!price) {
      await this.logger.warn(
        "No price found in Gängtappen section, returning no lunches",
      );
      return lunches;
    }

    // Parse the main dish
    const { mainDish, vegetarianDish } = this.parseMenuText(menuText);

    if (mainDish) {
      lunches.push(
        this.createLunchObject({
          name: mainDish,
          description: "",
          price,
          weekday,
          week,
          place: this.getName(),
        }),
      );
    }

    if (vegetarianDish) {
      lunches.push(
        this.createLunchObject({
          name: vegetarianDish,
          description: "",
          price,
          weekday,
          week,
          place: this.getName(),
          dietary: ["vegetarian"],
        }),
      );
    }

    return lunches;
  }

  /**
   * Extract date info from the section to determine weekday and week number.
   * `week` is null when the section carries no valid date; callers must then
   * emit nothing rather than assume the current week.
   */
  extractDateInfo(container) {
    const result = { weekday: null, week: null };

    // Look for the date text (format: "FREDAG, 27/3, 2026" in an uppercase div)
    const allText = this.extractText(container).toLowerCase();

    // Try to find a Swedish weekday
    for (const day of SWEDISH_WEEKDAYS) {
      if (allText.includes(day)) {
        result.weekday = day;
        break;
      }
    }

    // Try to extract a date to calculate week number
    // Format: "27/3, 2026" or "27/3 2026"
    const dateMatch = allText.match(
      /(\d{1,2})\/(\d{1,2})[,\s]+(\d{4})/,
    );
    if (dateMatch) {
      const day = parseInt(dateMatch[1]);
      const month = parseInt(dateMatch[2]);
      const year = parseInt(dateMatch[3]);
      const date = new Date(year, month - 1, day);
      // Reject impossible dates (e.g. 31/2), which Date would silently roll over
      if (date.getMonth() === month - 1 && date.getDate() === day) {
        result.week = this.getWeekNumber(date);
      }
    }

    return result;
  }

  /**
   * Get ISO week number from date
   */
  getWeekNumber(date) {
    const d = new Date(
      Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()),
    );
    const dayNum = d.getUTCDay() || 7;
    d.setUTCDate(d.getUTCDate() + 4 - dayNum);
    const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
    return Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  }

  /**
   * Extract the menu description text from the section
   */
  extractMenuText(container) {
    // The dish is published right after the date line. Anchor on the date
    // element and only consider blocks that follow it, so that the location
    // header ("Gängtappen" / "Dockan" / street address) and the food-waste
    // gauge above it can never be mistaken for a dish when none is posted.
    const dateElement = this.findDateElement(container);
    if (!dateElement) return null;

    const allDivs = this.safeQuery(container, "div, p", true);
    if (!allDivs) return null;

    const FOLLOWING = 4; // Node.DOCUMENT_POSITION_FOLLOWING
    let bestText = "";
    for (const el of allDivs) {
      // Must come after the date and not be a wrapper around it
      if (el === dateElement || el.contains(dateElement)) continue;
      if (!(dateElement.compareDocumentPosition(el) & FOLLOWING)) continue;
      // Never treat a block holding a heading as dish text
      if (el.querySelector("h1, h2, h3, h4, h5, h6")) continue;

      const text = this.extractText(el).trim();
      // Skip short texts (dates, prices, headings)
      if (text.length < 20) continue;
      // Skip if it contains mostly non-menu content
      if (text.includes("Beställ") || text.includes("Weiq")) continue;

      // Prefer longer, descriptive text blocks
      if (text.length > bestText.length) {
        bestText = text;
      }
    }

    return bestText || null;
  }

  /**
   * Find the innermost element holding the published date ("14/12, 2026")
   */
  findDateElement(container) {
    const datePattern = /\d{1,2}\/\d{1,2}[,\s]+\d{4}/;
    const elements = this.safeQuery(container, "*", true);
    if (!elements) return null;

    let found = null;
    for (const el of elements) {
      // Document order visits ancestors first, so the last match in the
      // first matching branch is the innermost one.
      if (found && !found.contains(el)) break;
      if (datePattern.test(this.extractText(el))) found = el;
    }
    return found;
  }

  /**
   * Extract price from the section. Returns null when no price is published.
   */
  extractPrice(container) {
    const text = this.extractText(container);
    // Match patterns like "135kr", "135 kr"
    const priceMatch = text.match(/(?<!\d)(\d{2,3})(?:kr|\s+kr\b)/i);
    if (priceMatch) {
      return parseInt(priceMatch[1]);
    }
    return null;
  }

  /**
   * Parse menu text into main dish and optional vegetarian dish
   */
  parseMenuText(text) {
    const result = { mainDish: null, vegetarianDish: null };

    if (!text) return result;

    // Split on "Vegetarisk:" or "Vegetariskt:" or "Veg:"
    const vegSplit = text.split(/vegetarisk[t]?\s*[:/]\s*/i);

    if (vegSplit.length >= 2) {
      result.mainDish = this.cleanDishText(vegSplit[0]);
      result.vegetarianDish = this.cleanDishText(vegSplit[1]);
    } else {
      result.mainDish = this.cleanDishText(text);
    }

    return result;
  }

  /**
   * Clean up dish description text
   */
  cleanDishText(text) {
    if (!text) return null;

    let cleaned = text
      .replace(/\s+/g, " ")
      .replace(/^\s*[,.\-–]\s*/, "")
      .replace(/\s*[,.\-–]\s*$/, "")
      .trim();

    // The dish field sometimes ends with a greeting ("Varmt välkomna",
    // "Välkommen") and/or the price ("135kr") — flattened onto the dish text
    // by extractMenuText. Neither belongs in the dish name.
    cleaned = cleaned
      .replace(/\s*(?:varmt\s+)?välkom(?:men|na)\b.*$/i, "")
      .replace(/\s*\d{2,3}\s*kr\s*$/i, "")
      .trim();

    // Remove leading weekday if present
    for (const day of SWEDISH_WEEKDAYS) {
      const regex = new RegExp(`^${day}[,\\s]*`, "i");
      cleaned = cleaned.replace(regex, "");
    }

    // Remove date patterns
    cleaned = cleaned.replace(/\d{1,2}\/\d{1,2}[,\s]*\d{4}/, "").trim();

    return cleaned.length > 0 ? cleaned : null;
  }
}

export default SpillParser;
