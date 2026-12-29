/**
 * Local Development Server for Enhanced Lunch Table
 * Fetches live data from all restaurant parsers via ParserFactory
 */

import http from "http";
import { URL } from "url";
import { readFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { ParserFactory } from "./parsers/parser-factory.mjs";
import { RESTAURANT_CONFIGS } from "./lambdas/data-collector.mjs";
import {
  RESTAURANT_CONFIGS as menuConfigs,
  filterDataByDay,
  injectDataIntoHtml,
  withRestaurantDetails,
} from "./lambdas/api-server.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

let cachedData = null;
let cacheTime = 0;
const CACHE_TTL = 5 * 60 * 1000; // 5 minutes

async function fetchAllLunchData() {
  if (cachedData && Date.now() - cacheTime < CACHE_TTL) {
    console.log("  Using cached data");
    return cachedData;
  }

  const factory = new ParserFactory({
    healthCheck: { enabled: false },
    circuitBreaker: { enabled: true, failureThreshold: 3, timeout: 60000 },
  });

  for (const config of RESTAURANT_CONFIGS) {
    if (!config.active) continue;
    const validation = factory.validateParserConfig(config);
    if (validation.isValid) {
      factory.createParser(config);
    }
  }

  const results = await factory.executeAllParsers({
    parallel: true,
    maxConcurrency: 5,
    continueOnError: true,
  });

  const allData = [];
  for (const result of results) {
    if (result.success && result.lunches.length > 0) {
      const config = menuConfigs.find((c) => c.name === result.restaurant && c.active);
      if (!config) continue;
      allData.push(...withRestaurantDetails(result.lunches, config));
      console.log(`  ${result.restaurant}: ${result.lunches.length} items`);
    } else if (!result.success) {
      console.log(`  ${result.restaurant}: FAILED - ${result.error?.message}`);
    }
  }

  factory.destroy();
  cachedData = allData;
  cacheTime = Date.now();
  console.log(`  Total: ${allData.length} items`);
  return allData;
}

function getHtmlTemplate() {
  return readFileSync(join(__dirname, "lambdas", "index.html"), "utf-8");
}

const PORT = 3000;

console.log("Local Dev Server — get-lunch");
console.log(`${RESTAURANT_CONFIGS.filter(r => r.active).length} restaurants configured`);

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, `http://localhost:${PORT}`);
  if (url.pathname === "/favicon.ico") { response.writeHead(404); response.end(); return; }

  console.log(`${request.method} ${url.pathname}${url.search}`);
  const startTime = Date.now();

  try {
    const lunchData = await fetchAllLunchData();
    const filtered = filterDataByDay(lunchData, url.searchParams.get("day"));
    const responseHtml = injectDataIntoHtml(getHtmlTemplate(), filtered);

    const duration = Date.now() - startTime;
    console.log(`  ${filtered.length} items, ${duration}ms`);
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" });
    response.end(responseHtml);
  } catch (error) {
    console.error("  ERROR:", error.message);
    response.writeHead(500, { "Content-Type": "text/plain" });
    response.end("Error: " + error.message);
  }
});

server.listen(PORT, () => {
  console.log(`http://localhost:${PORT}`);
  console.log("Data cached for 5 minutes between requests");
});
