/**
 * La Fonderie Restaurant Parser
 * Extends BaseParser to extract lunch menu data from La Fonderie
 */

import { BaseParser } from "./base-parser.mjs";
import { SWEDISH_WEEKDAYS } from "./parser-interfaces.mjs";

export class FonderieParser extends BaseParser {
  constructor(config = {}) {
    super({
      name: "La Fonderie",
      url: "https://www.lafonderie.se/lunch",
      timeout: 30000,
      retries: 3,
      retryDelay: 1000,
      ...config,
    });
  }

  getName() {
    return "La Fonderie";
  }

  getUrl() {
    return "https://www.lafonderie.se/lunch";
  }

  async parseMenu() {
    try {
      await this.logger.info("Starting La Fonderie menu parsing");

      const document = await this.fetchDocument();

      const week = this.extractWeekNumber(document);
      const weekdays = this.extractServingDays(document);
      const dishes = this.extractWeeklyDishes(document);

      const lunches = [];
      for (const { name, description, price } of dishes) {
        for (const weekday of weekdays) {
          lunches.push(
            this.createLunchObject({
              name,
              description,
              price,
              weekday,
              week,
              place: this.getName(),
            }),
          );
        }
      }

      await this.logger.info("La Fonderie parsing completed", {
        totalLunches: lunches.length,
      });

      return lunches;
    } catch (error) {
      await this.logger.error("La Fonderie menu parsing failed", {}, error);
      throw error;
    }
  }

  /**
   * Extract week number from the H1 "LE LUNCH v.14". Holiday menus span
   * several weeks ("LE LUNCH v.52+53"): use the current week when the heading
   * lists it, otherwise the first one.
   */
  extractWeekNumber(document) {
    const headings = this.safeQuery(document, "h1", true);
    if (!headings) return this._getCurrentWeek();

    for (const h1 of headings) {
      const text = this.extractText(h1);
      const match = text.match(/LE LUNCH v\.\s*(\d+(?:\s*[+&]\s*\d+)*)/i);
      if (match) {
        const weeks = match[1].match(/\d+/g).map(Number);
        const currentWeek = this._getCurrentWeek();
        return weeks.includes(currentWeek) ? currentWeek : weeks[0];
      }
    }

    return this._getCurrentWeek();
  }

  /**
   * Weekdays the lunch is served, from the "Serveras måndag till onsdag" line
   * under the heading (the range shrinks in holiday weeks). All five weekdays
   * when the page does not state a range.
   */
  extractServingDays(document) {
    const days = SWEDISH_WEEKDAYS.join("|");
    const range = new RegExp(`serveras\\s+(${days})\\s+till\\s+(${days})`, "i");
    const match = (document.body?.textContent || "").match(range);
    if (!match) return SWEDISH_WEEKDAYS;

    const from = SWEDISH_WEEKDAYS.indexOf(match[1].toLowerCase());
    const to = SWEDISH_WEEKDAYS.indexOf(match[2].toLowerCase());
    return from <= to ? SWEDISH_WEEKDAYS.slice(from, to + 1) : SWEDISH_WEEKDAYS;
  }

  /**
   * Extract weekly dishes from the VECKANS section.
   * Supports three layouts:
   *  - single <p> per dish: "<strong>Name – 195</strong><br>Description"
   *  - pairs of <p> elements: first = dish name + price, second = description
   *  - pairs of <p> elements: first = dish name, second = description + price
   */
  extractWeeklyDishes(document) {
    const dishes = [];

    // Find the H4 "VECKANS" section
    const h4Elements = this.safeQuery(document, "h4", true);
    if (!h4Elements) return dishes;

    let veckansHeading = null;
    for (const h4 of h4Elements) {
      const text = this.extractText(h4).toUpperCase();
      if (text.includes("VECKANS")) {
        veckansHeading = h4;
        break;
      }
    }

    if (!veckansHeading) return dishes;

    // Price at end of a line: dash (hyphen/en/em) + amount, optional "kr"
    // (the site dropped "kr" at some point), e.g. "… – 195" or "… - 195 kr".
    const PRICE_RE = /\s*[-–—]\s*(\d+)\s*(?:kr)?\s*$/;

    // Walk <p> elements after the VECKANS heading until the next heading.
    // Single-paragraph dishes are emitted directly; other non-empty lines are
    // collected for pair parsing, with a null break so pairs never span a
    // single-paragraph dish.
    // Each entry is { text, gapBefore }; gapBefore marks an empty spacer <p>
    // between this line and the previous one.
    const paragraphs = [];
    let gap = false;
    let sibling = veckansHeading.nextElementSibling;
    while (sibling) {
      const tag = sibling.tagName.toLowerCase();
      if (tag === "h1" || tag === "h2" || tag === "h3" || tag === "h4") break;

      if (tag === "p") {
        const single = this._parseSingleParagraphDish(sibling, PRICE_RE);
        if (single) {
          dishes.push(single);
          paragraphs.push(null);
          gap = false;
        } else {
          const text = this.extractText(sibling);
          if (text) {
            paragraphs.push({ text, gapBefore: gap });
            gap = false;
          } else {
            gap = true;
          }
        }
      }

      sibling = sibling.nextElementSibling;
    }

    // Parse the remaining lines. Lines without a price that are not part of a
    // dish are general notes (e.g., "Alla rätter serveras med...") and skipped.
    let i = 0;
    while (i < paragraphs.length) {
      const first = paragraphs[i];
      if (first === null) {
        i += 1;
        continue;
      }
      const second = i + 1 < paragraphs.length ? paragraphs[i + 1] : null;

      // Price on the first line: "Name – 195", description in the next <p>
      // (unless that one is separated by a spacer or is itself a priced line).
      const firstPrice = first.text.match(PRICE_RE);
      if (firstPrice) {
        const name = first.text.replace(PRICE_RE, "").trim();
        const hasDescription =
          second !== null && !second.gapBefore && !PRICE_RE.test(second.text);
        if (name) {
          dishes.push({
            name,
            description: hasDescription ? second.text : "",
            price: parseInt(firstPrice[1]),
          });
        }
        i += hasDescription ? 2 : 1;
        continue;
      }

      // Price on the second line: "Name" then "description – 195 kr"
      const secondPrice = second !== null ? second.text.match(PRICE_RE) : null;
      if (secondPrice) {
        dishes.push({
          name: first.text,
          description: second.text.replace(PRICE_RE, "").trim(),
          price: parseInt(secondPrice[1]),
        });
        i += 2;
      } else {
        // Not a dish, skip this line
        i += 1;
      }
    }

    return dishes;
  }

  /**
   * Parse "<p>Name – 195<br>Description</p>": the text before the first <br>
   * must end with a price. Returns null when the paragraph is not that shape.
   */
  _parseSingleParagraphDish(paragraph, priceRe) {
    const br = paragraph.querySelector("br");
    if (!br) return null;

    let head = "";
    let tail = "";
    let afterBr = false;
    const walk = (node) => {
      for (const child of node.childNodes) {
        if (child === br) {
          afterBr = true;
        } else if (child.nodeType === 3) {
          if (afterBr) tail += child.textContent;
          else head += child.textContent;
        } else if (child.nodeName === "BR") {
          if (afterBr) tail += " ";
          else head += " ";
        } else {
          walk(child);
        }
      }
    };
    walk(paragraph);

    head = head.replace(/\s+/g, " ").trim();
    const priceMatch = head.match(priceRe);
    if (!priceMatch) return null;

    const name = head.replace(priceRe, "").trim();
    if (!name) return null;

    return {
      name,
      description: tail.replace(/\s+/g, " ").trim(),
      price: parseInt(priceMatch[1]),
    };
  }
}

export default FonderieParser;
