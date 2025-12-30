/**
 * Request Signature Verification for Lambda Functions
 *
 * This module verifies HMAC-SHA256 signatures on incoming requests.
 * Copy this file to each Lambda that needs signature verification.
 *
 * Usage:
 *   const { verifyRequestSignature } = require('./verify-signature');
 *
 *   exports.handler = async (event) => {
 *     const { valid, error, payload } = verifyRequestSignature(event);
 *     if (!valid) {
 *       return { statusCode: 403, body: JSON.stringify({ error }) };
 *     }
 *     // Use verified payload...
 *   };
 */

const crypto = require("crypto");

const SIGNATURE_HEADER = "x-signature";
const TIMESTAMP_HEADER = "x-timestamp";
const MAX_AGE_MS = 5 * 60 * 1000; // 5 minutes

/**
 * Create canonical payload string for signature verification.
 * Sorts keys to ensure consistent ordering.
 */
function createCanonicalPayload(payload) {
  const sortedKeys = Object.keys(payload).sort();
  const sortedPayload = {};
  for (const key of sortedKeys) {
    sortedPayload[key] = payload[key];
  }
  return JSON.stringify(sortedPayload);
}

/**
 * Verify the request signature from an API Gateway event.
 *
 * @param {Object} event - API Gateway Lambda event
 * @returns {{ valid: boolean, error?: string, payload?: Object }}
 */
function verifyRequestSignature(event) {
  const secret = process.env.LAMBDA_SIGNING_SECRET;

  // If signing is not configured, skip verification (development mode)
  if (!secret) {
    console.warn(
      "[SECURITY] LAMBDA_SIGNING_SECRET not configured - signature verification disabled",
    );

    // Parse and return payload without verification
    let payload;
    try {
      payload = event.body ? JSON.parse(event.body) : event;
    } catch (e) {
      return { valid: false, error: "Invalid request body" };
    }
    return { valid: true, payload };
  }

  // Extract headers (API Gateway normalizes to lowercase)
  const headers = event.headers || {};
  const signature =
    headers[SIGNATURE_HEADER] || headers[SIGNATURE_HEADER.toLowerCase()];
  const timestampStr =
    headers[TIMESTAMP_HEADER] || headers[TIMESTAMP_HEADER.toLowerCase()];

  if (!signature || !timestampStr) {
    console.error("[SECURITY] Missing signature headers");
    return { valid: false, error: "Missing signature headers" };
  }

  const timestamp = parseInt(timestampStr, 10);
  if (isNaN(timestamp)) {
    console.error("[SECURITY] Invalid timestamp format");
    return { valid: false, error: "Invalid timestamp" };
  }

  // Check timestamp freshness
  const age = Date.now() - timestamp;
  if (age > MAX_AGE_MS) {
    console.error("[SECURITY] Request expired", { age, maxAge: MAX_AGE_MS });
    return { valid: false, error: "Request expired" };
  }
  if (age < -MAX_AGE_MS) {
    console.error("[SECURITY] Request timestamp in future", { age });
    return { valid: false, error: "Request timestamp in future" };
  }

  // Parse the payload
  let payload;
  try {
    payload = event.body ? JSON.parse(event.body) : event;
  } catch (e) {
    console.error("[SECURITY] Failed to parse request body");
    return { valid: false, error: "Invalid request body" };
  }

  // Recreate the message and expected signature
  const canonicalPayload = createCanonicalPayload(payload);
  const message = `${timestamp}.${canonicalPayload}`;

  const expectedSignature = crypto
    .createHmac("sha256", secret)
    .update(message)
    .digest("hex");

  // Timing-safe comparison
  let valid;
  try {
    valid = crypto.timingSafeEqual(
      Buffer.from(signature),
      Buffer.from(expectedSignature),
    );
  } catch (e) {
    // Buffers have different lengths
    console.error("[SECURITY] Signature comparison failed");
    return { valid: false, error: "Invalid signature format" };
  }

  if (!valid) {
    console.error("[SECURITY] Signature verification failed");
    return { valid: false, error: "Invalid signature" };
  }

  console.log("[SECURITY] Request signature verified successfully");
  return { valid: true, payload };
}

module.exports = { verifyRequestSignature };
