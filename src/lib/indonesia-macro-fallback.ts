import type {
  IndonesiaMacroContext,
  IndonesiaMacroSource,
} from "./ai-analytics-types";

export const FRANKFURTER_USD_IDR_URL =
  "https://api.frankfurter.dev/v1/latest?base=USD&symbols=IDR";
export const WORLD_BANK_ID_INFLATION_URL =
  "https://api.worldbank.org/v2/country/ID/indicator/FP.CPI.TOTL.ZG?format=json&per_page=10";
export const WORLD_BANK_ID_INFLATION_PAGE_URL =
  "https://data.worldbank.org/indicator/FP.CPI.TOTL.ZG?locations=ID";
export const INDONESIA_INVESTMENTS_MACRO_URL =
  "https://www.indonesia-investments.com/finance/macroeconomic-indicators/item16";
export const MACRO_FETCH_TIMEOUT_MS = 5_000;

export interface FrankfurterUsdIdrResult {
  usdIdrRate: number;
  date: string;
}

export interface WorldBankInflationResult {
  headlineInflationYoYPct: number;
  year: string;
}

export interface IndonesiaInvestmentsParsedMetrics {
  headlineInflationYoYPct: number | null;
  headlineInflationYear: string | null;
  biRatePct: number | null;
  biRateYear: string | null;
  usdIdrRate: number | null;
  usdIdrYear: string | null;
}

interface YearColumnMeta {
  year: string;
  isForecast: boolean;
}

export function parseFrankfurterUsdIdr(
  payload: unknown
): FrankfurterUsdIdrResult | null {
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) {
    return null;
  }

  const record = payload as Record<string, unknown>;
  if (typeof record.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(record.date)) {
    return null;
  }

  const rates = record.rates;
  if (rates === null || typeof rates !== "object" || Array.isArray(rates)) {
    return null;
  }

  const idr = (rates as Record<string, unknown>).IDR;
  if (typeof idr !== "number" || !Number.isFinite(idr) || idr < 5_000 || idr > 50_000) {
    return null;
  }

  return {
    usdIdrRate: Math.round(idr),
    date: record.date,
  };
}

export function parseWorldBankIndonesiaInflation(
  payload: unknown
): WorldBankInflationResult | null {
  if (!Array.isArray(payload) || payload.length < 2 || !Array.isArray(payload[1])) {
    return null;
  }

  const candidates: Array<{ yearNum: number; year: string; value: number }> = [];
  for (const item of payload[1]) {
    if (item === null || typeof item !== "object" || Array.isArray(item)) {
      continue;
    }
    const entry = item as Record<string, unknown>;
    if (typeof entry.date !== "string" || !/^\d{4}$/.test(entry.date)) {
      continue;
    }
    if (
      typeof entry.value !== "number" ||
      !Number.isFinite(entry.value) ||
      entry.value < -20 ||
      entry.value > 50
    ) {
      continue;
    }

    candidates.push({
      yearNum: Number(entry.date),
      year: entry.date,
      value: Number(entry.value.toFixed(2)),
    });
  }

  if (candidates.length === 0) {
    return null;
  }

  candidates.sort((a, b) => b.yearNum - a.yearNum);
  return {
    headlineInflationYoYPct: candidates[0].value,
    year: candidates[0].year,
  };
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&ndash;/gi, "-")
    .replace(/&mdash;/gi, "-")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_match, code: string) => {
      const numeric = Number.parseInt(code, 10);
      return Number.isFinite(numeric) ? String.fromCharCode(numeric) : "";
    });
}

function cleanCellText(cellHtml: string): string {
  const withoutTags = cellHtml.replace(/<[^>]*>/g, " ");
  return decodeHtmlEntities(withoutTags).replace(/\s+/g, " ").trim();
}

function parseBoundedPct(cellText: string): number | null {
  if (/^\s*20\d{2}\*?\s*$/.test(cellText)) {
    return null;
  }
  const match = /-?\d+(?:[.,]\d+)?/.exec(cellText);
  if (!match) {
    return null;
  }
  const numeric = Number.parseFloat(match[0].replace(",", "."));
  if (!Number.isFinite(numeric) || numeric < -20 || numeric > 50) {
    return null;
  }
  return Number(numeric.toFixed(2));
}

function parseBoundedIdrRate(cellText: string): number | null {
  if (/^\s*20\d{2}\*?\s*$/.test(cellText)) {
    return null;
  }
  const match = /\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?|\d{4,5}(?:[.,]\d{1,2})?/.exec(
    cellText
  );
  if (!match) {
    return null;
  }

  let raw = match[0];
  if (/^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(raw)) {
    raw = raw.replace(/\./g, "").replace(",", ".");
  } else if (/^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(raw)) {
    raw = raw.replace(/,/g, "");
  } else {
    raw = raw.replace(",", ".");
  }

  const numeric = Number.parseFloat(raw);
  if (!Number.isFinite(numeric) || numeric < 5_000 || numeric > 50_000) {
    return null;
  }
  return Math.round(numeric);
}

function extractLatestRealizedFromRow<T>(
  cells: string[],
  headerColumns: Array<YearColumnMeta | null> | null,
  parser: (cell: string) => T | null
): { value: T; year: string | null } | null {
  for (let colIdx = cells.length - 1; colIdx >= 1; colIdx -= 1) {
    const cell = cells[colIdx];
    const headerMeta = headerColumns?.[colIdx] ?? null;
    if (!cell || cell.includes("*") || headerMeta?.isForecast) {
      continue;
    }
    const parsed = parser(cell);
    if (parsed !== null) {
      return {
        value: parsed,
        year: headerMeta?.year ?? null,
      };
    }
  }
  return null;
}

export function parseIndonesiaInvestmentsHtml(
  html: string
): IndonesiaInvestmentsParsedMetrics {
  const empty: IndonesiaInvestmentsParsedMetrics = {
    headlineInflationYoYPct: null,
    headlineInflationYear: null,
    biRatePct: null,
    biRateYear: null,
    usdIdrRate: null,
    usdIdrYear: null,
  };

  if (!html || typeof html !== "string") {
    return empty;
  }

  const sanitizedHtml = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ");

  const rowMatches = sanitizedHtml.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi);
  if (!rowMatches) {
    return empty;
  }

  let currentHeaderColumns: Array<YearColumnMeta | null> | null = null;
  const result: IndonesiaInvestmentsParsedMetrics = { ...empty };

  for (const rowHtml of rowMatches) {
    const cellMatches = rowHtml.match(/<t[hd]\b[^>]*>[\s\S]*?<\/t[hd]>/gi);
    if (!cellMatches || cellMatches.length < 2) {
      continue;
    }

    const cells = cellMatches.map(cleanCellText);
    const parsedYears = cells.map((cell) => {
      const yearMatch = /^(20\d{2})(\*?)$/.exec(cell);
      if (!yearMatch) {
        return null;
      }
      return {
        year: yearMatch[1],
        isForecast: yearMatch[2] === "*",
      };
    });

    const yearCount = parsedYears.filter(Boolean).length;
    if (yearCount >= 2) {
      currentHeaderColumns = parsedYears;
      continue;
    }

    const label = cells[0];
    if (!label) {
      continue;
    }

    if (
      result.headlineInflationYoYPct === null &&
      /inflation|\bcpi\b/i.test(label) &&
      !/food|core|target/i.test(label)
    ) {
      const extracted = extractLatestRealizedFromRow(
        cells,
        currentHeaderColumns,
        parseBoundedPct
      );
      if (extracted) {
        result.headlineInflationYoYPct = extracted.value;
        result.headlineInflationYear = extracted.year;
      }
    } else if (
      result.biRatePct === null &&
      /benchmark\s+interest\s+rate|\bbi[\s-]*rate\b|policy\s+rate/i.test(label)
    ) {
      const extracted = extractLatestRealizedFromRow(
        cells,
        currentHeaderColumns,
        parseBoundedPct
      );
      if (extracted) {
        result.biRatePct = extracted.value;
        result.biRateYear = extracted.year;
      }
    } else if (
      result.usdIdrRate === null &&
      /rupiah|usd\s*\/?\s*idr|exchange\s+rate/i.test(label)
    ) {
      const extracted = extractLatestRealizedFromRow(
        cells,
        currentHeaderColumns,
        parseBoundedIdrRate
      );
      if (extracted) {
        result.usdIdrRate = extracted.value;
        result.usdIdrYear = extracted.year;
      }
    }
  }

  return result;
}

function logFetchFailure(
  source: string,
  url: string,
  error: unknown
): void {
  if (
    error instanceof DOMException ||
    error instanceof TypeError ||
    error instanceof SyntaxError
  ) {
    console.warn(`[MacroFallback:${source}] Fetch or parse failed:`, {
      url,
      name: error.name,
      message: error.message,
    });
    return;
  }
  console.error(`[MacroFallback:${source}] Unexpected error:`, { url, error });
}

async function fetchJsonSafe(
  source: string,
  url: string,
  fetchFn: typeof fetch
): Promise<unknown | null> {
  try {
    const response = await fetchFn(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(MACRO_FETCH_TIMEOUT_MS),
      headers: { Accept: "application/json" },
    });
    if (!response.ok) {
      console.warn(`[MacroFallback:${source}] Non-OK HTTP status:`, {
        status: response.status,
        url,
      });
      return null;
    }
    return (await response.json()) as unknown;
  } catch (error: unknown) {
    logFetchFailure(source, url, error);
    return null;
  }
}

async function fetchTextSafe(
  source: string,
  url: string,
  fetchFn: typeof fetch
): Promise<string | null> {
  try {
    const response = await fetchFn(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(MACRO_FETCH_TIMEOUT_MS),
      headers: {
        Accept: "text/html,application/xhtml+xml",
      },
    });
    if (!response.ok) {
      console.warn(`[MacroFallback:${source}] Non-OK HTTP status:`, {
        status: response.status,
        url,
      });
      return null;
    }
    return await response.text();
  } catch (error: unknown) {
    logFetchFailure(source, url, error);
    return null;
  }
}

function selectHeadlineInflation(
  worldBank: WorldBankInflationResult | null,
  indonesiaInvestments: IndonesiaInvestmentsParsedMetrics | null
): {
  value: number | null;
  year: string | null;
  source: "world_bank" | "indonesia_investments" | null;
} {
  const wbYear = worldBank ? Number.parseInt(worldBank.year, 10) : -1;
  const iiVal = indonesiaInvestments?.headlineInflationYoYPct ?? null;
  const iiYearStr = indonesiaInvestments?.headlineInflationYear ?? null;
  const iiYear = iiYearStr ? Number.parseInt(iiYearStr, 10) : -1;

  if (worldBank !== null && iiVal !== null) {
    if (iiYear > wbYear) {
      return { value: iiVal, year: iiYearStr, source: "indonesia_investments" };
    }
    return {
      value: worldBank.headlineInflationYoYPct,
      year: worldBank.year,
      source: "world_bank",
    };
  }
  if (worldBank !== null) {
    return {
      value: worldBank.headlineInflationYoYPct,
      year: worldBank.year,
      source: "world_bank",
    };
  }
  if (iiVal !== null) {
    return { value: iiVal, year: iiYearStr, source: "indonesia_investments" };
  }
  return { value: null, year: null, source: null };
}

export async function fetchPublicIndonesiaMacroContext(
  todayWib: string,
  unavailableReason: string,
  fetchFn: typeof fetch = fetch
): Promise<IndonesiaMacroContext> {
  const [frankfurterPayload, worldBankPayload, iiHtml] = await Promise.all([
    fetchJsonSafe("frankfurter", FRANKFURTER_USD_IDR_URL, fetchFn),
    fetchJsonSafe("world_bank", WORLD_BANK_ID_INFLATION_URL, fetchFn),
    fetchTextSafe("indonesia_investments", INDONESIA_INVESTMENTS_MACRO_URL, fetchFn),
  ]);

  const frankfurter = parseFrankfurterUsdIdr(frankfurterPayload);
  const worldBank = parseWorldBankIndonesiaInflation(worldBankPayload);
  const iiMetrics = iiHtml ? parseIndonesiaInvestmentsHtml(iiHtml) : null;

  const usdIdrRate = frankfurter?.usdIdrRate ?? iiMetrics?.usdIdrRate ?? null;
  const usdIdrSource: "frankfurter" | "indonesia_investments" | null = frankfurter
    ? "frankfurter"
    : iiMetrics?.usdIdrRate !== null && iiMetrics?.usdIdrRate !== undefined
      ? "indonesia_investments"
      : null;

  const inflationChoice = selectHeadlineInflation(worldBank, iiMetrics);
  const biRatePct = iiMetrics?.biRatePct ?? null;

  const sources: IndonesiaMacroSource[] = [];
  if (usdIdrSource === "frankfurter") {
    sources.push({
      title: "Frankfurter Exchange Rate API (USD/IDR)",
      uri: FRANKFURTER_USD_IDR_URL,
    });
  }
  if (inflationChoice.source === "world_bank") {
    sources.push({
      title: "World Bank Indonesia Consumer Price Inflation (FP.CPI.TOTL.ZG)",
      uri: WORLD_BANK_ID_INFLATION_PAGE_URL,
    });
  }
  if (
    usdIdrSource === "indonesia_investments" ||
    inflationChoice.source === "indonesia_investments" ||
    biRatePct !== null
  ) {
    sources.push({
      title: "Indonesia Investments: Macroeconomic Indicators",
      uri: INDONESIA_INVESTMENTS_MACRO_URL,
    });
  }

  const hasAnyIndicator =
    usdIdrRate !== null ||
    inflationChoice.value !== null ||
    biRatePct !== null;

  if (!hasAnyIndicator) {
    return {
      asOfDate: todayWib,
      headlineInflationYoYPct: null,
      headlineInflationMoMPct: null,
      foodInflationYoYPct: null,
      biRatePct: null,
      usdIdrRate: null,
      economicSummary: unavailableReason,
      sources: [],
    };
  }

  const parts: string[] = [];
  if (inflationChoice.value !== null) {
    const periodLabel = inflationChoice.year ? ` (${inflationChoice.year})` : "";
    parts.push(
      `Indonesia annual CPI inflation${periodLabel} is ${inflationChoice.value.toFixed(2)}%`
    );
  }
  if (biRatePct !== null) {
    const ratePeriod = iiMetrics?.biRateYear ? ` (${iiMetrics.biRateYear})` : "";
    parts.push(`Bank Indonesia policy rate${ratePeriod} is ${biRatePct.toFixed(2)}%`);
  }
  if (usdIdrRate !== null) {
    const fxPeriod = frankfurter?.date
      ? ` as of ${frankfurter.date}`
      : iiMetrics?.usdIdrYear
        ? ` (${iiMetrics.usdIdrYear})`
        : "";
    parts.push(`USD/IDR reference rate${fxPeriod} is Rp ${usdIdrRate.toLocaleString("en-US")}`);
  }

  const economicSummary =
    `${parts.join("; ")}. Monthly BPS MoM and volatile food inflation require paid Gemini search grounding, so spending analysis relies on these public reference figures and your recorded ledger metrics.`;

  return {
    asOfDate: frankfurter?.date ?? todayWib,
    headlineInflationYoYPct: inflationChoice.value,
    headlineInflationMoMPct: null,
    foodInflationYoYPct: null,
    biRatePct,
    usdIdrRate,
    economicSummary,
    sources,
  };
}
