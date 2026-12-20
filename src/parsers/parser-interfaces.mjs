/**
 * Standardized Parser Interfaces and Data Formats
 * Defines the contracts and data structures for restaurant parsers
 */

/**
 * Create a standardized lunch object
 * @param {Object} data - Raw lunch data
 * @returns {Object} Standardized lunch object
 */
export function createLunchObject(data = {}) {
  return {
    name: String(data.name || "").trim(),
    description: String(data.description || "").trim(),
    price: Number(data.price) || 0,
    weekday: String(data.weekday || "").toLowerCase().trim(),
    week: Number(data.week) || getCurrentWeek(),
    place: String(data.place || "").trim(),
    allergens: Array.isArray(data.allergens) ? data.allergens : [],
    dietary: Array.isArray(data.dietary) ? data.dietary : [],
    category: data.category ? String(data.category).trim() : undefined,
    image: data.image ? String(data.image).trim() : undefined,
  };
}

/**
 * Get current ISO week number, matching the week the API serves
 * @returns {number} Current week number (1-53)
 */
export function getCurrentWeek() {
  const now = new Date();
  const d = new Date(
    Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()),
  );
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
}

/**
 * Swedish weekdays for validation
 */
export const SWEDISH_WEEKDAYS = ["måndag", "tisdag", "onsdag", "torsdag", "fredag"];

/**
 * Default parser configuration
 */
export const DEFAULT_PARSER_CONFIG = {
  timeout: 30000,
  retries: 3,
  retryDelay: 1000,
  headers: {
    "User-Agent": "Enhanced-Lunch-Table/1.0 (https://github.com/enhanced-lunch-table)",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "sv-SE,sv;q=0.9,en;q=0.8",
    "Accept-Encoding": "gzip, deflate, br",
    "DNT": "1",
    "Connection": "keep-alive",
    "Upgrade-Insecure-Requests": "1"
  }
};

export default {
  createLunchObject,
  SWEDISH_WEEKDAYS,
  DEFAULT_PARSER_CONFIG
};
