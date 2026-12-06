import { createHash, timingSafeEqual } from "node:crypto";

const WIB_TIMEZONE = "Asia/Jakarta";
const MIN_MCP_KEY_LENGTH = 16;
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

export function getWibDateKey(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: WIB_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);

  const year = parts.find((part) => part.type === "year")?.value ?? "1970";
  const month = parts.find((part) => part.type === "month")?.value ?? "01";
  const day = parts.find((part) => part.type === "day")?.value ?? "01";
  return `${year}-${month}-${day}`;
}

export function getNextWibMidnightIso(date: Date = new Date()): string {
  const todayWibKey = getWibDateKey(date);
  const todayMidnightUtcMs = Date.parse(`${todayWibKey}T00:00:00+07:00`);
  const nextMidnightDate = new Date(todayMidnightUtcMs + ONE_DAY_MS);
  const nextWibKey = getWibDateKey(nextMidnightDate);
  return `${nextWibKey}T00:00:00+07:00`;
}

export function verifyMcpBearerToken(
  authHeader: string | null,
  expectedKey: string | undefined
): { ok: true } | { ok: false; status: 401 | 503; error: string } {
  const normalizedExpected = expectedKey?.trim() ?? "";
  if (normalizedExpected.length < MIN_MCP_KEY_LENGTH) {
    return {
      ok: false,
      status: 503,
      error:
        "MCP_API_KEY is not configured with at least 16 characters on the server.",
    };
  }

  if (!authHeader) {
    return {
      ok: false,
      status: 401,
      error: "Missing Authorization header.",
    };
  }

  const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
  if (!match) {
    return {
      ok: false,
      status: 401,
      error: "Authorization header must use Bearer token format.",
    };
  }

  const providedToken = match[1];
  const providedDigest = createHash("sha256").update(providedToken).digest();
  const expectedDigest = createHash("sha256")
    .update(normalizedExpected)
    .digest();

  if (!timingSafeEqual(providedDigest, expectedDigest)) {
    return {
      ok: false,
      status: 401,
      error: "Invalid MCP Bearer token.",
    };
  }

  return { ok: true };
}
