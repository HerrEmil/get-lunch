/**
 * DynamoDB Cache Manager for Lunch Data
 * Handles storage, retrieval, and management of cached lunch data from restaurants
 */

import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  DeleteCommand,
  BatchWriteCommand,
  ScanCommand,
} from "@aws-sdk/lib-dynamodb";

// Configuration
const DEFAULT_REGION = process.env.AWS_REGION || "eu-north-1";
const TABLE_NAME = process.env.LUNCH_CACHE_TABLE || "lunch-cache";
const TTL_DAYS = parseInt(process.env.CACHE_TTL_DAYS || "14");

// Retry configuration
const MAX_RETRIES = 3;
const BASE_DELAY = 100; // Base delay in milliseconds
const MAX_DELAY = 5000; // Maximum delay in milliseconds
const RETRY_JITTER = 0.1; // Add 10% jitter to prevent thundering herd

// Initialize DynamoDB client
let dynamoClient;
let docClient;

/**
 * Initialize DynamoDB clients
 * @param {Object} config - Optional configuration override
 */
export function initializeDynamoClient(config = {}) {
  const clientConfig = {
    region: config.region || DEFAULT_REGION,
    ...config,
  };

  dynamoClient = new DynamoDBClient(clientConfig);
  docClient = DynamoDBDocumentClient.from(dynamoClient, {
    marshallOptions: {
      convertEmptyValues: false,
      removeUndefinedValues: true,
      convertClassInstanceToMap: false,
    },
    unmarshallOptions: {
      wrapNumbers: false,
    },
  });

  console.log(`DynamoDB client initialized for region: ${clientConfig.region}`);
}

/**
 * Get current TTL timestamp (current time + TTL_DAYS)
 * @returns {number} - Unix timestamp for TTL
 */
function getTtlTimestamp() {
  const now = new Date();
  const ttlDate = new Date(now.getTime() + TTL_DAYS * 24 * 60 * 60 * 1000);
  return Math.floor(ttlDate.getTime() / 1000);
}

/**
 * Sleep for a specified duration
 * @param {number} ms - Milliseconds to sleep
 * @returns {Promise} - Promise that resolves after the delay
 */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Calculate exponential backoff delay with jitter
 * @param {number} attempt - Attempt number (0-based)
 * @returns {number} - Delay in milliseconds
 */
function calculateDelay(attempt) {
  const exponentialDelay = Math.min(
    BASE_DELAY * Math.pow(2, attempt),
    MAX_DELAY,
  );
  const jitter = exponentialDelay * RETRY_JITTER * Math.random();
  return Math.floor(exponentialDelay + jitter);
}

/**
 * Check if an error is retryable
 * @param {Error} error - The error to check
 * @returns {boolean} - True if the error is retryable
 */
function isRetryableError(error) {
  if (!error) return false;

  // AWS SDK error codes that should be retried
  const retryableErrorCodes = [
    "ProvisionedThroughputExceededException",
    "ThrottlingException",
    "RequestLimitExceeded",
    "InternalServerError",
    "ServiceUnavailable",
    "UnknownError",
    "NetworkingError",
    "TimeoutError",
  ];

  // Check error code
  if (error.name && retryableErrorCodes.includes(error.name)) {
    return true;
  }

  // Check for network errors
  if (error.code && retryableErrorCodes.includes(error.code)) {
    return true;
  }

  // Check for HTTP status codes that should be retried
  if (error.$metadata && error.$metadata.httpStatusCode) {
    const statusCode = error.$metadata.httpStatusCode;
    return statusCode >= 500 || statusCode === 429;
  }

  return false;
}

/**
 * Execute a DynamoDB operation with retry logic
 * @param {Function} operation - The operation to execute
 * @param {string} operationName - Name of the operation for logging
 * @returns {Promise} - The result of the operation
 */
async function executeWithRetry(operation, operationName) {
  let lastError;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      const result = await operation();

      // Log successful retry if this wasn't the first attempt
      if (attempt > 0) {
        console.log(`${operationName} succeeded after ${attempt + 1} attempts`);
      }

      return result;
    } catch (error) {
      lastError = error;

      // Don't retry on the last attempt
      if (attempt === MAX_RETRIES) {
        break;
      }

      // Check if the error is retryable
      if (!isRetryableError(error)) {
        console.warn(
          `${operationName} failed with non-retryable error:`,
          error.message,
        );
        throw error;
      }

      // Calculate delay and wait before retrying
      const delay = calculateDelay(attempt);
      console.warn(
        `${operationName} failed (attempt ${attempt + 1}/${MAX_RETRIES + 1}), retrying in ${delay}ms:`,
        error.message,
      );

      await sleep(delay);
    }
  }

  // All retries exhausted
  console.error(
    `${operationName} failed after ${MAX_RETRIES + 1} attempts:`,
    lastError.message,
  );
  throw new Error(
    `${operationName} failed after ${MAX_RETRIES + 1} attempts: ${lastError.message}`,
  );
}

/**
 * The ISO week-numbering year a week number belongs to, seen from today.
 * Around New Year it differs from the calendar year: 1 January 2027 is still
 * week 53 of 2026, and 29 December 2025 was already week 1 of 2026. A week
 * number more than half a year from the current week lies across the
 * boundary.
 * @param {number} week - ISO week number
 * @returns {number} - ISO week-numbering year
 */
function isoWeekYear(week) {
  const now = new Date();
  const thursday = new Date(
    Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()),
  );
  thursday.setUTCDate(
    thursday.getUTCDate() + 4 - (thursday.getUTCDay() || 7),
  );
  const year = thursday.getUTCFullYear();
  const currentWeek = Math.ceil(
    ((thursday - Date.UTC(year, 0, 1)) / 86400000 + 1) / 7,
  );

  if (week - currentWeek > 26) return year - 1;
  if (currentWeek - week > 26) return year + 1;
  return year;
}

/**
 * Create cache key for restaurant and week
 * @param {string} restaurant - Restaurant name
 * @param {number} week - Week number
 * @param {number} year - Year (optional, defaults to the week's ISO year)
 * @returns {string} - Cache key
 */
export function createCacheKey(
  restaurant,
  week,
  year = isoWeekYear(Number(week)),
) {
  if (!restaurant || !week) {
    throw new Error(
      "Restaurant name and week number are required for cache key",
    );
  }
  return `${restaurant.toLowerCase()}-${year}-${String(week).padStart(2, "0")}`;
}

/**
 * Merge newly-collected lunches into the lunches already cached for a week,
 * using replace-by-weekday semantics:
 *   - Any weekday present in the new batch fully replaces that weekday's
 *     previously cached entries (so refreshed data wins, no duplicates).
 *   - Weekdays only present in the existing cache are preserved.
 *
 * This lets restaurants that publish a single day at a time (e.g. Kontrast,
 * whose public API only exposes the current day) accumulate a full week across
 * daily collection runs. For restaurants that publish the whole week in one
 * run, every weekday is replaced, so the result is identical to an overwrite.
 *
 * Lunches without a weekday are treated as a single "" bucket and are likewise
 * replaced wholesale whenever the new batch contains any weekday-less entry,
 * preserving the previous overwrite behaviour for those parsers.
 *
 * @param {Array} existingLunches - Lunches already cached for the week
 * @param {Array} newLunches - Lunches from the current collection run
 * @returns {Array} - Merged lunches array
 */
function mergeLunchesByWeekday(existingLunches, newLunches) {
  if (!Array.isArray(existingLunches) || existingLunches.length === 0) {
    return newLunches;
  }

  const weekdayKey = (lunch) => (lunch?.weekday || "").toLowerCase();
  const replacedWeekdays = new Set(newLunches.map(weekdayKey));

  const preserved = existingLunches.filter(
    (lunch) => !replacedWeekdays.has(weekdayKey(lunch)),
  );

  return [...preserved, ...newLunches];
}

/**
 * Store lunch data in cache
 * @param {string} restaurant - Restaurant name
 * @param {number} week - Week number
 * @param {Array} lunches - Array of lunch objects
 * @param {Object} metadata - Optional metadata
 * @param {Object} options - `accumulateWeekdays: true` merges the batch into
 *   the cached week per weekday (for restaurants that publish one day at a
 *   time). Default is a plain overwrite: a full-week parse is the whole
 *   truth, so weekdays it no longer returns (closed days, filtered junk)
 *   must not survive from earlier collections.
 * @returns {Promise<boolean>} - Success status
 */
export async function cacheLunchData(
  restaurant,
  week,
  lunches,
  metadata = {},
  options = {},
) {
  if (!docClient) {
    initializeDynamoClient();
  }

  try {
    if (!restaurant || !week || !Array.isArray(lunches)) {
      throw new Error(
        "Invalid parameters: restaurant, week, and lunches array are required",
      );
    }

    const cacheKey = createCacheKey(restaurant, week);
    const timestamp = new Date().toISOString();
    const ttl = getTtlTimestamp();

    // Day-at-a-time restaurants merge into the cached week so daily runs
    // accumulate a full week; everyone else overwrites (see doc comment).
    let mergedLunches = lunches;
    if (options.accumulateWeekdays) {
      try {
        const existing = await executeWithRetry(
          () =>
            docClient.send(
              new GetCommand({ TableName: TABLE_NAME, Key: { pk: cacheKey } }),
            ),
          `cacheLunchData.read(${restaurant}, week ${week})`,
        );
        mergedLunches = mergeLunchesByWeekday(existing?.Item?.lunches, lunches);
      } catch (readError) {
        // A failed read should not block writing fresh data; fall back to the
        // new batch (plain overwrite behaviour).
        console.warn(
          `cacheLunchData: could not read existing data for ${cacheKey}, writing new batch only:`,
          readError.message,
        );
      }
    }

    const item = {
      pk: cacheKey,
      restaurant: restaurant.toLowerCase(),
      week: Number(week),
      year: isoWeekYear(Number(week)),
      lunches: mergedLunches,
      lunchCount: mergedLunches.length,
      cachedAt: timestamp,
      ttl: ttl,
      metadata: {
        version: "1.0",
        source: "niagara-parser",
        ...metadata,
      },
    };

    const command = new PutCommand({
      TableName: TABLE_NAME,
      Item: item,
    });

    await executeWithRetry(
      () => docClient.send(command),
      `cacheLunchData(${restaurant}, week ${week})`,
    );

    console.log(
      `Successfully cached ${lunches.length} lunches for ${restaurant} week ${week}`,
    );
    return true;
  } catch (error) {
    console.error("Error caching lunch data:", error);
    throw new Error(`Failed to cache lunch data: ${error.message}`, {
      cause: error,
    });
  }
}

/**
 * Retrieve lunch data from cache
 * @param {string} restaurant - Restaurant name
 * @param {number} week - Week number
 * @param {number} year - Year (optional, defaults to the week's ISO year)
 * @returns {Promise<Object|null>} - Cached data or null if not found
 */
export async function getCachedLunchData(restaurant, week, year) {
  if (!docClient) {
    initializeDynamoClient();
  }

  try {
    if (!restaurant || !week) {
      throw new Error("Restaurant name and week number are required");
    }

    const cacheKey = createCacheKey(restaurant, week, year);

    const command = new GetCommand({
      TableName: TABLE_NAME,
      Key: {
        pk: cacheKey,
      },
    });

    const response = await executeWithRetry(
      () => docClient.send(command),
      `getCachedLunchData(${restaurant}, week ${week})`,
    );

    if (!response.Item) {
      console.log(`No cached data found for ${restaurant} week ${week}`);
      return null;
    }

    console.log(
      `Retrieved cached data for ${restaurant} week ${week} (${response.Item.lunchCount} lunches)`,
    );
    return response.Item;
  } catch (error) {
    console.error("Error retrieving cached lunch data:", error);
    throw new Error(`Failed to retrieve cached data: ${error.message}`, {
      cause: error,
    });
  }
}

/**
 * Get all cached data for a restaurant
 * @param {string} restaurant - Restaurant name
 * @param {number} limit - Maximum number of items to return (default: 10)
 * @returns {Promise<Array>} - Array of cached lunch data
 */
export async function getRestaurantCache(restaurant, limit = 10) {
  if (!docClient) {
    initializeDynamoClient();
  }

  try {
    if (!restaurant) {
      throw new Error("Restaurant name is required");
    }

    const command = new QueryCommand({
      TableName: TABLE_NAME,
      IndexName: "RestaurantIndex", // GSI on restaurant field
      KeyConditionExpression: "restaurant = :restaurant",
      ExpressionAttributeValues: {
        ":restaurant": restaurant.toLowerCase(),
      },
      ScanIndexForward: false, // Most recent first
      Limit: limit,
    });

    const response = await executeWithRetry(
      () => docClient.send(command),
      `getRestaurantCache(${restaurant})`,
    );
    console.log(
      `Retrieved ${response.Items.length} cached entries for ${restaurant}`,
    );
    return response.Items || [];
  } catch (error) {
    console.error("Error retrieving restaurant cache:", error);
    // If GSI doesn't exist, fall back to scan (less efficient)
    return await scanForRestaurant(restaurant, limit);
  }
}

/**
 * Fallback method to scan for restaurant data when GSI is not available
 * @param {string} restaurant - Restaurant name
 * @param {number} limit - Maximum number of items to return
 * @returns {Promise<Array>} - Array of cached lunch data
 */
async function scanForRestaurant(restaurant, limit) {
  try {
    const command = new ScanCommand({
      TableName: TABLE_NAME,
      FilterExpression: "restaurant = :restaurant",
      ExpressionAttributeValues: {
        ":restaurant": restaurant.toLowerCase(),
      },
      Limit: limit,
    });

    const scanResponse = await executeWithRetry(
      () => docClient.send(command),
      `scanForRestaurant(${restaurant})`,
    );
    console.log(
      `Scanned and found ${scanResponse.Items.length} cached entries for ${restaurant}`,
    );
    return scanResponse.Items || [];
  } catch (error) {
    console.error("Error scanning for restaurant data:", error);
    return [];
  }
}

/**
 * Delete cached data for a specific restaurant and week
 * @param {string} restaurant - Restaurant name
 * @param {number} week - Week number
 * @param {number} year - Year (optional, defaults to the week's ISO year)
 * @returns {Promise<boolean>} - Success status
 */
export async function deleteCachedData(restaurant, week, year) {
  if (!docClient) {
    initializeDynamoClient();
  }

  try {
    if (!restaurant || !week) {
      throw new Error("Restaurant name and week number are required");
    }

    const cacheKey = createCacheKey(restaurant, week, year);

    const command = new DeleteCommand({
      TableName: TABLE_NAME,
      Key: {
        pk: cacheKey,
      },
    });

    await executeWithRetry(
      () => docClient.send(command),
      `deleteCachedData(${restaurant}, week ${week})`,
    );

    console.log(
      `Successfully deleted cached data for ${restaurant} week ${week}`,
    );
    return true;
  } catch (error) {
    console.error("Error deleting cached data:", error);
    throw new Error(`Failed to delete cached data: ${error.message}`, {
      cause: error,
    });
  }
}

/**
 * Batch write multiple lunch data entries
 * @param {Array} entries - Array of {restaurant, week, lunches, metadata} objects
 * @returns {Promise<Object>} - Result with success/failure counts
 */
export async function batchCacheLunchData(entries) {
  if (!docClient) {
    initializeDynamoClient();
  }

  try {
    if (!Array.isArray(entries) || entries.length === 0) {
      throw new Error("Entries must be a non-empty array");
    }

    const timestamp = new Date().toISOString();
    const ttl = getTtlTimestamp();
    const writeRequests = [];

    for (const entry of entries) {
      const { restaurant, week, lunches, metadata = {} } = entry;

      if (!restaurant || !week || !Array.isArray(lunches)) {
        console.warn(`Skipping invalid entry: ${JSON.stringify(entry)}`);
        continue;
      }

      const cacheKey = createCacheKey(restaurant, week);
      const item = {
        pk: cacheKey,
        restaurant: restaurant.toLowerCase(),
        week: Number(week),
        year: isoWeekYear(Number(week)),
        lunches: lunches,
        lunchCount: lunches.length,
        cachedAt: timestamp,
        ttl: ttl,
        metadata: {
          version: "1.0",
          source: "batch-operation",
          ...metadata,
        },
      };

      writeRequests.push({
        PutRequest: {
          Item: item,
        },
      });
    }

    if (writeRequests.length === 0) {
      throw new Error("No valid entries to write");
    }

    // DynamoDB batch write supports up to 25 items
    const batches = [];
    for (let i = 0; i < writeRequests.length; i += 25) {
      batches.push(writeRequests.slice(i, i + 25));
    }

    let successCount = 0;
    let failureCount = 0;

    for (let batchIndex = 0; batchIndex < batches.length; batchIndex++) {
      const batch = batches[batchIndex];
      try {
        const command = new BatchWriteCommand({
          RequestItems: {
            [TABLE_NAME]: batch,
          },
        });

        const response = await executeWithRetry(
          () => docClient.send(command),
          `batchCacheLunchData(batch ${batchIndex + 1})`,
        );
        successCount +=
          batch.length - (response.UnprocessedItems?.[TABLE_NAME]?.length || 0);
        failureCount += response.UnprocessedItems?.[TABLE_NAME]?.length || 0;

        // Handle unprocessed items
        if (response.UnprocessedItems?.[TABLE_NAME]?.length > 0) {
          console.warn(
            `${response.UnprocessedItems[TABLE_NAME].length} items were not processed in batch`,
          );
        }
      } catch (batchError) {
        console.error("Error in batch write:", batchError);
        failureCount += batch.length;
      }
    }

    console.log(
      `Batch operation completed: ${successCount} success, ${failureCount} failures`,
    );
    return {
      success: true,
      successCount,
      failureCount,
      totalCount: writeRequests.length,
    };
  } catch (error) {
    console.error("Error in batch cache operation:", error);
    throw new Error(`Batch cache operation failed: ${error.message}`, {
      cause: error,
    });
  }
}

/**
 * Get cache statistics
 * @returns {Promise<Object>} - Cache statistics
 */
export async function getCacheStats() {
  if (!docClient) {
    initializeDynamoClient();
  }

  try {
    const command = new ScanCommand({
      TableName: TABLE_NAME,
      Select: "COUNT",
    });

    const response = await executeWithRetry(
      () => docClient.send(command),
      "getCacheStats",
    );

    return {
      totalEntries: response.Count || 0,
      scannedAt: new Date().toISOString(),
    };
  } catch (error) {
    console.error("Error getting cache statistics:", error);
    return {
      totalEntries: 0,
      error: error.message,
      scannedAt: new Date().toISOString(),
    };
  }
}

/**
 * Clean up expired cache entries (manual cleanup, TTL should handle this automatically)
 * @returns {Promise<number>} - Number of items deleted
 */
export async function cleanupExpiredCache() {
  if (!docClient) {
    initializeDynamoClient();
  }

  try {
    const now = Math.floor(Date.now() / 1000);
    let deletedCount = 0;
    let lastEvaluatedKey = null;

    do {
      const scanCommand = new ScanCommand({
        TableName: TABLE_NAME,
        FilterExpression: "attribute_exists(ttl) AND ttl < :now",
        ExpressionAttributeValues: {
          ":now": now,
        },
        ProjectionExpression: "pk",
        ExclusiveStartKey: lastEvaluatedKey,
      });

      const scanResponse = await executeWithRetry(
        () => docClient.send(scanCommand),
        "cleanupExpiredCache(scan)",
      );

      if (scanResponse.Items && scanResponse.Items.length > 0) {
        // Delete expired items
        for (const item of scanResponse.Items) {
          try {
            const deleteCommand = new DeleteCommand({
              TableName: TABLE_NAME,
              Key: { pk: item.pk },
            });

            await executeWithRetry(
              () => docClient.send(deleteCommand),
              `cleanupExpiredCache(delete ${item.pk})`,
            );

            deletedCount++;
          } catch (deleteError) {
            console.warn(
              `Failed to delete expired item ${item.pk}:`,
              deleteError.message,
            );
          }
        }
      }

      lastEvaluatedKey = scanResponse.LastEvaluatedKey;
    } while (lastEvaluatedKey);

    console.log(`Cleaned up ${deletedCount} expired cache entries`);
    return deletedCount;
  } catch (error) {
    console.error("Error cleaning up expired cache:", error);
    throw new Error(`Cache cleanup failed: ${error.message}`, {
      cause: error,
    });
  }
}

/**
 * Health check for cache manager
 * @returns {Promise<Object>} - Health status
 */
export async function healthCheck() {
  try {
    if (!docClient) {
      initializeDynamoClient();
    }

    // Simple operation to test connectivity
    const testKey = `health-check-${Date.now()}`;

    // Write test item
    const putCommand = new PutCommand({
      TableName: TABLE_NAME,
      Item: {
        pk: testKey,
        healthCheck: true,
        timestamp: new Date().toISOString(),
        ttl: Math.floor(Date.now() / 1000) + 60, // Expire in 1 minute
      },
    });

    await executeWithRetry(
      () => docClient.send(putCommand),
      "healthCheck(put)",
    );

    // Read test item
    const getCommand = new GetCommand({
      TableName: TABLE_NAME,
      Key: { pk: testKey },
    });

    const getResponse = await executeWithRetry(
      () => docClient.send(getCommand),
      "healthCheck(get)",
    );

    if (!getResponse.Item) {
      throw new Error("Health check failed: test item not found after write");
    }

    // Delete test item
    const deleteCommand = new DeleteCommand({
      TableName: TABLE_NAME,
      Key: { pk: testKey },
    });

    await executeWithRetry(
      () => docClient.send(deleteCommand),
      "healthCheck(delete)",
    );

    return {
      status: "healthy",
      table: TABLE_NAME,
      region: DEFAULT_REGION,
      testSuccessful: !!getResponse.Item,
      timestamp: new Date().toISOString(),
    };
  } catch (error) {
    console.error("Cache manager health check failed:", error);
    return {
      status: "unhealthy",
      error: error.message,
      timestamp: new Date().toISOString(),
    };
  }
}

// Export configuration for external use
export const config = {
  tableName: TABLE_NAME,
  region: DEFAULT_REGION,
  ttlDays: TTL_DAYS,
};

// Initialize client on module load if running in AWS environment
if (process.env.AWS_REGION || process.env.AWS_EXECUTION_ENV) {
  initializeDynamoClient();
}

export default {
  initializeDynamoClient,
  createCacheKey,
  cacheLunchData,
  getCachedLunchData,
  getRestaurantCache,
  deleteCachedData,
  batchCacheLunchData,
  getCacheStats,
  cleanupExpiredCache,
  healthCheck,
  config,
};
