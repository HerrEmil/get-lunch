/**
 * Data Collection Lambda Function
 * Collects lunch data from all registered restaurants and caches it in DynamoDB
 */

import { ParserFactory } from "../parsers/parser-factory.mjs";
import { cacheLunchData, deleteCachedData } from "../lib/cache-manager.mjs";
import { createRestaurantLogger } from "../lib/enhanced-logger.mjs";

// Restaurant configurations
const RESTAURANT_CONFIGS = [
  {
    id: "niagara",
    name: "Niagara",
    parser: "niagara",
    url: "https://restaurangniagara.se/lunch/",
    active: true,
  },
  {
    id: "spill",
    name: "Spill",
    parser: "spill",
    url: "https://www.restaurangspill.se/",
    active: true,
    // Publishes one day at a time; daily runs accumulate into a full week.
    accumulateWeekdays: true,
  },
  {
    id: "kontrast",
    name: "Kontrast",
    parser: "kontrast",
    url: "https://www.kontrastrestaurang.se/vastra-hamnen/",
    active: true,
    accumulateWeekdays: true,
  },
  {
    id: "p2",
    name: "P2",
    parser: "p2",
    url: "https://restaurangp2.se/",
    active: true,
  },
  {
    id: "taste",
    name: "Taste",
    parser: "taste",
    url: "https://www.nordrest.se/restaurang/taste-by-nordrest-malmo/",
    active: true,
  },
  {
    id: "varv",
    name: "Varv",
    parser: "varv",
    url: "https://varvmalmo.com/menu",
    active: true,
  },
  {
    id: "fonderie",
    name: "La Fonderie",
    parser: "fonderie",
    url: "https://www.lafonderie.se/lunch",
    active: true,
  },
  {
    id: "laziza",
    name: "Laziza",
    parser: "laziza",
    url: "https://www.laziza.se/lunch/",
    active: true,
  },
  {
    id: "kockum",
    name: "Kockum Fritid",
    parser: "kockum",
    url: "https://www.freda49.se/lunch-malmo.html",
    active: true,
  },
  {
    id: "ubåtshallen",
    name: "Ubåtshallen",
    parser: "ubatshallen",
    url: "https://www.ubatshallen.se/modern-svensk-husmanskost/",
    active: true,
  },
  {
    id: "miamarias",
    name: "MiaMarias",
    parser: "miamarias",
    url: "https://miamarias.nu/lunch/",
    active: true,
  },
  {
    id: "ica",
    name: "ICA Maxi",
    parser: "ica",
    url: "https://www.ica.se/butiker/maxi/malmo/maxi-ica-stormarknad-vastra-hamnen-1003569/tjanster/dagens-lunch/",
    active: true,
  },
  {
    id: "lokal17",
    name: "Lokal 17",
    parser: "lokal17",
    url: "https://lokal17.se/",
    active: true,
  },
  {
    id: "lokal12",
    name: "Lokal 12",
    parser: "lokal12",
    url: "https://lokal12.se/",
    active: true,
  },
  {
    id: "como",
    name: "COMO",
    parser: "como",
    url: "https://comomalmo.se/",
    active: true,
  },
  {
    id: "papi",
    name: "PAPI",
    parser: "papi",
    url: "https://www.papisaluhallen.se/",
    active: true,
  },
  {
    id: "holygreens",
    name: "Holy Greens",
    parser: "holygreens",
    url: "https://holygreens.se/meny/",
    active: true,
  },
  {
    id: "kolga",
    name: "Kolga",
    parser: "kolga",
    url: "https://kolga.gastrogate.com/lunch/",
    active: true,
  },
];

/**
 * Main Lambda handler for data collection
 */
export async function handler(event, context) {
  const logger = createRestaurantLogger("DataCollector", {
    component: "lambda",
    requestId: context.awsRequestId,
  });

  const startTime = Date.now();
  let results = [];

  try {
    await logger.info("Starting data collection", {
      trigger: detectEventSource(event),
      restaurantCount: RESTAURANT_CONFIGS.length,
      activeRestaurants: RESTAURANT_CONFIGS.filter((r) => r.active).length,
    });

    // Initialize parser factory
    const factory = new ParserFactory({
      circuitBreaker: {
        enabled: true,
        failureThreshold: 3,
        timeout: 300000, // 5 minutes
        monitoringPeriod: 900000, // 15 minutes
      },
      healthCheck: {
        enabled: false, // Disable for Lambda
        interval: 300000,
        timeout: 10000,
      },
    });

    // Register and create parsers for active restaurants
    const activeParsers = await setupParsers(factory, logger);

    if (activeParsers.length === 0) {
      throw new Error("No active parsers available");
    }

    // Execute all parsers
    results = await executeAllParsers(factory, activeParsers, logger);

    // Process and cache results
    const cacheResults = await cacheData(results, logger);

    // Calculate final statistics
    const stats = calculateStats(results, cacheResults);

    const duration = Date.now() - startTime;
    await logger.info("Data collection completed", {
      duration: `${duration}ms`,
      stats,
    });

    // Clean up
    factory.destroy();

    return {
      statusCode: 200,
      body: JSON.stringify({
        success: true,
        duration: duration,
        stats: stats,
        results: results.map((r) => ({
          restaurant: r.restaurant,
          success: r.success,
          lunchCount: r.lunches.length,
          error: r.error?.message,
        })),
        timestamp: new Date().toISOString(),
      }),
    };
  } catch (error) {
    const duration = Date.now() - startTime;
    await logger.error(
      "Data collection failed",
      {
        duration: `${duration}ms`,
        partialResults: results.length,
      },
      error,
    );

    return {
      statusCode: 500,
      body: JSON.stringify({
        success: false,
        error: error.message,
        duration: duration,
        partialResults: results.length,
        timestamp: new Date().toISOString(),
      }),
    };
  }
}

/**
 * Detect the event source (EventBridge, manual, etc.)
 */
function detectEventSource(event) {
  if (event.source === "aws.events") {
    return "scheduled";
  }
  if (event.httpMethod) {
    return "manual-http";
  }
  return "manual";
}

/**
 * Setup parsers for active restaurants
 */
async function setupParsers(factory, logger) {
  const activeParsers = [];

  for (const config of RESTAURANT_CONFIGS) {
    if (!config.active) {
      await logger.debug(`Skipping inactive restaurant: ${config.id}`);
      continue;
    }

    try {
      // Validate configuration
      const validation = factory.validateParserConfig(config);
      if (!validation.isValid) {
        await logger.warn(`Invalid configuration for ${config.id}`, {
          errors: validation.errors,
        });
        continue;
      }

      // Create parser
      const parser = factory.createParser(config);
      if (parser) {
        activeParsers.push(config.id);
        await logger.info(`Registered parser: ${config.id}`, {
          name: config.name,
          url: config.url,
        });
      } else {
        await logger.warn(`Failed to create parser: ${config.id}`);
      }
    } catch (error) {
      await logger.error(`Error setting up parser: ${config.id}`, {}, error);
    }
  }

  return activeParsers;
}

/**
 * Execute all parsers with parallel processing
 */
async function executeAllParsers(factory, activeParsers, logger) {
  const options = {
    parallel: true,
    maxConcurrency: parseInt(process.env.MAX_CONCURRENCY || "3"),
    continueOnError: true,
  };

  await logger.info("Starting parser execution", {
    parserCount: activeParsers.length,
    options,
  });

  try {
    const results = await factory.executeAllParsers(options);

    // Log execution summary
    const successful = results.filter((r) => r.success).length;
    const failed = results.filter((r) => !r.success).length;

    await logger.info("Parser execution completed", {
      successful,
      failed,
      total: results.length,
      successRate: `${((successful / results.length) * 100).toFixed(1)}%`,
    });

    return results;
  } catch (error) {
    await logger.error("Parser execution failed", {}, error);
    throw error;
  }
}

/**
 * Cache data in DynamoDB
 */
async function cacheData(results, logger) {
  const cacheResults = {
    successful: 0,
    failed: 0,
    cleared: 0,
    totalItems: 0,
    errors: [],
  };

  for (const result of results) {
    // A parser that ran fine and found no menu (restaurant closed, or the page
    // still shows an earlier week) means there is nothing to serve this week.
    // Drop what an earlier run cached for the week, otherwise rows a later
    // parser fix or a closure notice has withdrawn stay live until the TTL.
    // Not for day-at-a-time restaurants: their earlier days must survive a day
    // without a menu. A parser that failed keeps its cached rows as well.
    if (result.success && result.lunches.length === 0) {
      const config = RESTAURANT_CONFIGS.find(
        (c) => c.name === result.restaurant,
      );
      if (config && config.accumulateWeekdays !== true) {
        try {
          await deleteCachedData(result.restaurant, getCurrentWeek());
          cacheResults.cleared++;
          await logger.info(
            `Cleared cached week for ${result.restaurant}: parser returned no lunches`,
          );
        } catch (error) {
          cacheResults.errors.push({
            restaurant: result.restaurant,
            error: error.message,
          });
          await logger.error(
            `Failed to clear cached week for ${result.restaurant}`,
            {},
            error,
          );
        }
      }
    }

    if (!result.success || result.lunches.length === 0) {
      cacheResults.failed++;
      if (result.error) {
        cacheResults.errors.push({
          restaurant: result.restaurant,
          error: result.error.message,
        });
      }
      continue;
    }

    try {
      await logger.debug(`Caching data for ${result.restaurant}`, {
        itemCount: result.lunches.length,
      });

      // Group lunches by week for caching
      const weekGroups = groupLunchesByWeek(result.lunches);

      // Only day-at-a-time restaurants merge into the cached week; full-week
      // parsers overwrite so removed weekdays (closed days, dropped junk)
      // don't survive from earlier collections.
      const config = RESTAURANT_CONFIGS.find(
        (c) => c.name === result.restaurant,
      );

      for (const [week, lunches] of Object.entries(weekGroups)) {
        await cacheLunchData(
          result.restaurant,
          parseInt(week),
          lunches,
          result.metadata,
          { accumulateWeekdays: config?.accumulateWeekdays === true },
        );
        cacheResults.totalItems += lunches.length;
      }

      cacheResults.successful++;
      await logger.info(`Successfully cached data for ${result.restaurant}`, {
        weeks: Object.keys(weekGroups).length,
        totalLunches: result.lunches.length,
      });
    } catch (error) {
      cacheResults.failed++;
      cacheResults.errors.push({
        restaurant: result.restaurant,
        error: error.message,
      });
      await logger.error(
        `Failed to cache data for ${result.restaurant}`,
        {},
        error,
      );
    }
  }

  return cacheResults;
}

/**
 * Group lunches by week number
 */
function groupLunchesByWeek(lunches) {
  const groups = {};

  for (const lunch of lunches) {
    const week = lunch.week || getCurrentWeek();
    if (!groups[week]) {
      groups[week] = [];
    }
    groups[week].push(lunch);
  }

  return groups;
}

/**
 * Calculate final statistics
 */
function calculateStats(results, cacheResults) {
  const totalRestaurants = results.length;
  const successfulParsing = results.filter((r) => r.success).length;
  const failedParsing = results.filter((r) => !r.success).length;
  const totalLunches = results.reduce((sum, r) => sum + r.lunches.length, 0);

  return {
    parsing: {
      total: totalRestaurants,
      successful: successfulParsing,
      failed: failedParsing,
      successRate:
        totalRestaurants > 0
          ? `${((successfulParsing / totalRestaurants) * 100).toFixed(1)}%`
          : "0%",
    },
    lunches: {
      total: totalLunches,
      cached: cacheResults.totalItems,
      averagePerRestaurant:
        successfulParsing > 0
          ? Math.round(totalLunches / successfulParsing)
          : 0,
    },
    caching: {
      successful: cacheResults.successful,
      failed: cacheResults.failed,
      errors: cacheResults.errors,
    },
  };
}

/**
 * Get current ISO week number
 */
function getCurrentWeek() {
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
 * Resolve cache configuration from environment variables
 * Ensures the Lambda uses the same table name as the deployed stack
 */
export function resolveCacheConfig() {
  return {
    tableName:
      process.env.LUNCH_CACHE_TABLE ||
      process.env.LUNCH_TABLE_NAME ||
      "lunch-data",
    ttlHours: 168, // 1 week
  };
}
