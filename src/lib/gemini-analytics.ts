import { ApiError, GoogleGenAI } from "@google/genai";
import { z } from "zod";
import {
  aiFinancialAnalysisSchema,
  indonesiaMacroContextSchema,
  type AiFinancialAnalysis,
  type DeterministicFinancialMetrics,
  type IndonesiaMacroContext,
  type IndonesiaMacroSource,
} from "@/lib/ai-analytics-types";
import { getWibDateKey } from "@/lib/mcp-auth";
import { fetchPublicIndonesiaMacroContext } from "@/lib/indonesia-macro-fallback";

const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

export type GeminiAnalyticsErrorCode =
  | "UNCONFIGURED"
  | "PROVIDER_RATE_LIMITED"
  | "UPSTREAM_ERROR";

export class GeminiAnalyticsError extends Error {
  readonly status: 503 | 429 | 502;
  readonly code: GeminiAnalyticsErrorCode;

  constructor(
    status: 503 | 429 | 502,
    message: string,
    code?: GeminiAnalyticsErrorCode,
    options?: ErrorOptions
  ) {
    super(message, options);
    this.name = "GeminiAnalyticsError";
    this.status = status;
    this.code =
      code ??
      (status === 429
        ? "PROVIDER_RATE_LIMITED"
        : status === 503
          ? "UNCONFIGURED"
          : "UPSTREAM_ERROR");
  }
}

export function isGeminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY?.trim());
}

export function getConfiguredGeminiModel(): string {
  return process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
}

export function isSearchGroundingEnabled(): boolean {
  return process.env.GEMINI_ENABLE_SEARCH_GROUNDING?.trim().toLowerCase() === "true";
}

const aiFinancialAnalysisJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: [
    "executiveSummary",
    "spendingHealthStatus",
    "monthlySpendingInsight",
    "momAnalysis",
    "yoyAnalysis",
    "inflationComparison",
    "nextMonthPrediction",
    "suggestions",
  ],
  properties: {
    executiveSummary: {
      type: "string",
      description: "Concise 2 to 3 sentence summary of the user's financial state and macro alignment.",
    },
    spendingHealthStatus: {
      type: "string",
      enum: ["healthy", "watch", "overextended"],
    },
    monthlySpendingInsight: {
      type: "string",
      description: "Focused insight on current month spending, budget utilization, and top categories.",
    },
    momAnalysis: {
      type: "object",
      additionalProperties: false,
      required: ["headline", "detail", "direction"],
      properties: {
        headline: { type: "string" },
        detail: { type: "string" },
        direction: {
          type: "string",
          enum: ["up", "down", "flat", "insufficient_data"],
        },
      },
    },
    yoyAnalysis: {
      type: "object",
      additionalProperties: false,
      required: ["headline", "detail", "direction"],
      properties: {
        headline: { type: "string" },
        detail: { type: "string" },
        direction: {
          type: "string",
          enum: ["up", "down", "flat", "insufficient_data"],
        },
      },
    },
    inflationComparison: {
      type: "object",
      additionalProperties: false,
      required: ["personalVsIndonesiaVerdict", "summary", "purchasingPowerImpact"],
      properties: {
        personalVsIndonesiaVerdict: {
          type: "string",
          enum: ["below_inflation", "in_line", "above_inflation", "insufficient_data"],
        },
        summary: { type: "string" },
        purchasingPowerImpact: { type: "string" },
      },
    },
    nextMonthPrediction: {
      type: "object",
      additionalProperties: false,
      required: [
        "projectedExpenseIdr",
        "projectedRangeLowIdr",
        "projectedRangeHighIdr",
        "confidence",
        "rationale",
        "riskDrivers",
      ],
      properties: {
        projectedExpenseIdr: { type: "number" },
        projectedRangeLowIdr: { type: "number" },
        projectedRangeHighIdr: { type: "number" },
        confidence: {
          type: "string",
          enum: ["high", "medium", "low"],
        },
        rationale: { type: "string" },
        riskDrivers: {
          type: "array",
          items: { type: "string" },
        },
      },
    },
    suggestions: {
      type: "array",
      minItems: 3,
      maxItems: 5,
      items: {
        type: "object",
        additionalProperties: false,
        required: [
          "title",
          "category",
          "priority",
          "estimatedMonthlySavingsIdr",
          "action",
          "macroReason",
        ],
        properties: {
          title: { type: "string" },
          category: { type: "string" },
          priority: {
            type: "string",
            enum: ["high", "medium", "low"],
          },
          estimatedMonthlySavingsIdr: {
            anyOf: [{ type: "number" }, { type: "null" }],
          },
          action: { type: "string" },
          macroReason: { type: "string" },
        },
      },
    },
  },
} as const;

function stripEmDashes(value: string): string {
  return value.replace(/\u2014/g, " - ").replace(/\u2013/g, "-");
}

function sanitizeJsonStrings<T>(input: T): T {
  if (typeof input === "string") {
    return stripEmDashes(input) as unknown as T;
  }
  if (Array.isArray(input)) {
    return input.map((item) => sanitizeJsonStrings(item)) as unknown as T;
  }
  if (input !== null && typeof input === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(input)) {
      out[key] = sanitizeJsonStrings(val);
    }
    return out as T;
  }
  return input;
}

function extractJsonObjectFromText(rawText: string): unknown {
  const trimmed = rawText.trim();
  const withoutFences = trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  try {
    return JSON.parse(withoutFences);
  } catch {
    const firstBrace = withoutFences.indexOf("{");
    const lastBrace = withoutFences.lastIndexOf("}");
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      return JSON.parse(withoutFences.slice(firstBrace, lastBrace + 1));
    }
    throw new SyntaxError("No valid JSON object found in Gemini response text.");
  }
}

function mapGeminiError(error: unknown, stage: string): GeminiAnalyticsError {
  if (error instanceof GeminiAnalyticsError) {
    return error;
  }
  if (error instanceof ApiError) {
    console.error(`[GeminiAnalytics:${stage}] Gemini API error:`, {
      status: error.status,
      message: error.message,
    });
    if (error.status === 429) {
      return new GeminiAnalyticsError(
        429,
        "Gemini API rate limit reached. Please retry in a few moments.",
        "PROVIDER_RATE_LIMITED",
        { cause: error }
      );
    }
    if (error.status === 401 || error.status === 403) {
      return new GeminiAnalyticsError(
        503,
        "Gemini API key is invalid or unauthorized. Verify GEMINI_API_KEY.",
        "UNCONFIGURED",
        { cause: error }
      );
    }
    return new GeminiAnalyticsError(
      502,
      `Gemini API failed during ${stage} (HTTP ${error.status}).`,
      "UPSTREAM_ERROR",
      { cause: error }
    );
  }
  if (error instanceof SyntaxError || error instanceof z.ZodError) {
    console.error(`[GeminiAnalytics:${stage}] Schema/JSON parse error:`, {
      name: error.name,
      message: error.message,
    });
    return new GeminiAnalyticsError(
      502,
      `Gemini returned an invalid structured payload during ${stage}.`,
      "UPSTREAM_ERROR",
      { cause: error }
    );
  }

  console.error(`[GeminiAnalytics:${stage}] Unexpected error:`, error);
  return new GeminiAnalyticsError(
    502,
    `Unexpected failure during ${stage}.`,
    "UPSTREAM_ERROR",
    { cause: error }
  );
}

export async function generateIndonesiaMacroContext(
  ai: GoogleGenAI,
  model: string
): Promise<IndonesiaMacroContext> {
  const todayWib = getWibDateKey();
  if (!isSearchGroundingEnabled()) {
    return indonesiaMacroContextSchema.parse(
      await fetchPublicIndonesiaMacroContext(
        todayWib,
        "Live Indonesian macro search grounding is disabled on this environment. Analysis relies on your recorded ledger metrics."
      )
    );
  }
  const prompt = [
    `Today's date in Jakarta (WIB) is ${todayWib}.`,
    "Use Google Search to find the latest official Indonesian macroeconomic indicators:",
    "1. BPS (Badan Pusat Statistik) Indonesia headline inflation (IHK) Year-on-Year (%) and Month-on-Month (%).",
    "2. Indonesia volatile food inflation (inflasi komponen bergejolak / bahan makanan) Year-on-Year (%).",
    "3. Bank Indonesia policy rate (BI-Rate %).",
    "4. Current USD/IDR exchange rate (JISDOR / Bank Indonesia / market spot rate).",
    "",
    "Return ONLY a single raw JSON object (no markdown fences, no commentary) with these exact keys:",
    "{",
    '  "asOfDate": "YYYY-MM-DD or latest BPS/BI period label",',
    '  "headlineInflationYoYPct": number or null,',
    '  "headlineInflationMoMPct": number or null,',
    '  "foodInflationYoYPct": number or null,',
    '  "biRatePct": number or null,',
    '  "usdIdrRate": number or null,',
    '  "economicSummary": "2 concise sentences summarizing Indonesia inflation, food prices, BI-Rate, and IDR context for household budgets.",',
    '  "sources": []',
    "}",
    "",
    "Strict rules:",
    "- NEVER invent or guess numbers. If a figure is not clearly verified in search results, set it to null.",
    "- NEVER use em dashes in economicSummary; use commas, periods, colons, or hyphens only.",
  ].join("\n");

  try {
    const response = await ai.models.generateContent({
      model,
      contents: prompt,
      config: {
        temperature: 0.1,
        tools: [{ googleSearch: {} }],
      },
    });

    const rawText = response.text ?? "";
    if (!rawText.trim()) {
      throw new GeminiAnalyticsError(
        502,
        "Gemini returned an empty response for Indonesia macro context.",
        "UPSTREAM_ERROR"
      );
    }

    const parsedJson = sanitizeJsonStrings(extractJsonObjectFromText(rawText));

    const groundingChunks =
      response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
    const seenUris = new Set<string>();
    const groundingSources: IndonesiaMacroSource[] = [];

    for (const chunk of groundingChunks) {
      const uri = chunk.web?.uri?.trim();
      if (!uri || seenUris.has(uri)) {
        continue;
      }
      seenUris.add(uri);
      groundingSources.push({
        title: stripEmDashes(chunk.web?.title?.trim() || uri),
        uri,
      });
    }

    const mergedPayload =
      parsedJson !== null && typeof parsedJson === "object"
        ? {
            ...(parsedJson as Record<string, unknown>),
            sources: groundingSources,
          }
        : parsedJson;

    return indonesiaMacroContextSchema.parse(mergedPayload);
  } catch (error: unknown) {
    if (error instanceof ApiError && error.status === 429) {
      console.warn(
        "[GeminiAnalytics:macro_context] Search grounding quota unavailable; falling back to public macro sources.",
        { status: error.status, model }
      );
      return indonesiaMacroContextSchema.parse(
        await fetchPublicIndonesiaMacroContext(
          todayWib,
          "Live Indonesian macro search grounding is unavailable on the current Gemini quota tier. Analysis relies on your recorded ledger metrics."
        )
      );
    }
    throw mapGeminiError(error, "macro_context");
  }
}

export async function generateFinancialInsights(
  metrics: DeterministicFinancialMetrics
): Promise<{
  modelUsed: string;
  macroContext: IndonesiaMacroContext;
  analysis: AiFinancialAnalysis;
}> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new GeminiAnalyticsError(
      503,
      "GEMINI_API_KEY is not configured on the server.",
      "UNCONFIGURED"
    );
  }

  const model = getConfiguredGeminiModel();
  const ai = new GoogleGenAI({ apiKey });

  const macroContext = await generateIndonesiaMacroContext(ai, model);

  const analysisPrompt = [
    "You are an objective personal finance analyst specializing in Indonesian household budgeting and macroeconomics.",
    "Analyze the user's deterministic ledger metrics alongside the grounded Indonesia macroeconomic context below.",
    "",
    "DETERMINISTIC LEDGER METRICS (IDR):",
    JSON.stringify(metrics),
    "",
    "INDONESIA MACROECONOMIC CONTEXT:",
    JSON.stringify(macroContext),
    "",
    "STRICT ANALYSIS RULES:",
    "1. Never invent numbers. Use only figures directly present in the deterministic metrics and macro context above.",
    "2. If metrics.hasYoYHistory is false or metrics.yoyExpenseChangePct is null, set yoyAnalysis.direction to 'insufficient_data' and clearly explain that 12 months of ledger history are not yet available.",
    "3. If metrics.previousMonthKey is null or metrics.momExpenseChangePct is null, set momAnalysis.direction to 'insufficient_data'.",
    "4. For inflationComparison, compare the user's spending growth rate against Indonesia's headlineInflationYoYPct (and foodInflationYoYPct if relevant). If YoY spending history or headlineInflationYoYPct is missing, set personalVsIndonesiaVerdict to 'insufficient_data' or state clearly that comparison relies on available MoM / macro pressure.",
    "5. Ground nextMonthPrediction (projectedExpenseIdr, projectedRangeLowIdr, projectedRangeHighIdr) in threeMonthAvgExpenseIdr, currentMonthExpenseIdr, momExpenseChangePct, and Indonesia inflation pressure. Ensure projectedRangeLowIdr <= projectedExpenseIdr <= projectedRangeHighIdr.",
    "6. Provide 3 to 5 concrete, prioritized suggestions tied to actual top categories, subcategories, or wallet distribution, with realistic estimatedMonthlySavingsIdr in IDR (or null if non-quantifiable) and a clear macroReason.",
    "7. NEVER use em dashes in any text field. Use colons, commas, periods, or hyphens instead.",
  ].join("\n");

  try {
    const response = await ai.models.generateContent({
      model,
      contents: analysisPrompt,
      config: {
        temperature: 0.2,
        responseMimeType: "application/json",
        responseJsonSchema: aiFinancialAnalysisJsonSchema,
      },
    });

    const rawText = response.text ?? "";
    if (!rawText.trim()) {
      throw new GeminiAnalyticsError(
        502,
        "Gemini returned an empty response for financial insights.",
        "UPSTREAM_ERROR"
      );
    }

    const parsed = sanitizeJsonStrings(extractJsonObjectFromText(rawText));
    const analysis = aiFinancialAnalysisSchema.parse(parsed);

    return {
      modelUsed: model,
      macroContext,
      analysis,
    };
  } catch (error: unknown) {
    throw mapGeminiError(error, "financial_insights");
  }
}
