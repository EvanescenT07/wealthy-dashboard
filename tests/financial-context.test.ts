import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({
  prisma: {},
}));
vi.mock("@/lib/mcp-auth", () => vi.importActual("../src/lib/mcp-auth"));
vi.mock("@/lib/ai-analytics-types", () =>
  vi.importActual("../src/lib/ai-analytics-types")
);
vi.mock("@/lib/financial-context", () =>
  vi.importActual("../src/lib/financial-context")
);

import { aiFinancialAnalysisSchema } from "../src/lib/ai-analytics-types";
import {
  MONTH_KEY_REGEX,
  computeMomYoyFromRows,
  computeMomYoySummary,
  computeMonthlySeriesFromRows,
  type TransactionRowLike,
} from "../src/lib/financial-context";
import {
  getNextWibMidnightIso,
  getWibDateKey,
  verifyMcpBearerToken,
} from "../src/lib/mcp-auth";
import { POST as mcpPost } from "../src/app/api/mcp/route";

describe("computeMonthlySeriesFromRows", () => {
  it("aggregates income, expense, net cashflow, and counts using WIB month boundaries", () => {
    const rows: TransactionRowLike[] = [
      // 2026-01-31 23:59:59 WIB -> 2026-01
      {
        date: new Date("2026-01-31T16:59:59.000Z"),
        type: "INCOME",
        amountIdr: 10_000_000,
      },
      {
        date: new Date("2026-01-15T05:00:00.000Z"),
        type: "EXPENSE",
        amountIdr: 3_500_000,
      },
      // 2026-02-01 00:00:00 WIB -> 2026-02
      {
        date: new Date("2026-01-31T17:00:00.000Z"),
        type: "EXPENSE",
        amountIdr: 4_000_000,
      },
      {
        date: new Date("2026-02-10T08:00:00.000Z"),
        type: "INCOME",
        amountIdr: 12_000_000,
      },
    ];

    const series = computeMonthlySeriesFromRows(rows);
    expect(series).toHaveLength(2);
    expect(series[0]).toEqual({
      monthKey: "2026-01",
      label: "Jan 2026",
      incomeIdr: 10_000_000,
      expenseIdr: 3_500_000,
      netCashflowIdr: 6_500_000,
      transactionCount: 2,
    });
    expect(series[1]).toEqual({
      monthKey: "2026-02",
      label: "Feb 2026",
      incomeIdr: 12_000_000,
      expenseIdr: 4_000_000,
      netCashflowIdr: 8_000_000,
      transactionCount: 2,
    });
  });

  it("gap-fills empty calendar months with zeroed metrics and transactionCount 0", () => {
    const rows: TransactionRowLike[] = [
      {
        date: new Date("2026-01-10T05:00:00.000Z"),
        type: "EXPENSE",
        amountIdr: 2_000_000,
      },
      {
        date: new Date("2026-04-12T05:00:00.000Z"),
        type: "INCOME",
        amountIdr: 9_000_000,
      },
    ];

    const series = computeMonthlySeriesFromRows(rows);
    expect(series.map((point) => point.monthKey)).toEqual([
      "2026-01",
      "2026-02",
      "2026-03",
      "2026-04",
    ]);
    expect(series[1]).toEqual({
      monthKey: "2026-02",
      label: "Feb 2026",
      incomeIdr: 0,
      expenseIdr: 0,
      netCashflowIdr: 0,
      transactionCount: 0,
    });
    expect(series[2]).toEqual({
      monthKey: "2026-03",
      label: "Mar 2026",
      incomeIdr: 0,
      expenseIdr: 0,
      netCashflowIdr: 0,
      transactionCount: 0,
    });
  });
});

describe("computeMomYoySummary and computeMomYoyFromRows", () => {
  it("computes MoM delta and percentage while returning hasYoYHistory false when under 12 months", () => {
    const series = computeMonthlySeriesFromRows([
      {
        date: new Date("2026-01-10T03:00:00.000Z"),
        type: "EXPENSE",
        amountIdr: 3_000_000,
      },
      {
        date: new Date("2026-02-10T03:00:00.000Z"),
        type: "EXPENSE",
        amountIdr: 4_000_000,
      },
      {
        date: new Date("2026-03-10T03:00:00.000Z"),
        type: "INCOME",
        amountIdr: 10_000_000,
      },
      {
        date: new Date("2026-03-11T03:00:00.000Z"),
        type: "EXPENSE",
        amountIdr: 5_000_000,
      },
    ]);

    const summary = computeMomYoySummary(series, "2026-03");
    expect(summary.referenceMonthKey).toBe("2026-03");
    expect(summary.previousMonthKey).toBe("2026-02");
    expect(summary.momExpenseDiffIdr).toBe(1_000_000);
    expect(summary.momExpenseChangePct).toBe(25);
    expect(summary.hasYoYHistory).toBe(false);
    expect(summary.previousYearMonthKey).toBeNull();
    expect(summary.yoyExpenseDiffIdr).toBeNull();
    expect(summary.yoyExpenseChangePct).toBeNull();
    expect(summary.threeMonthAvgExpenseIdr).toBe(4_000_000);
    expect(summary.savingsRatePct).toBe(50);
  });

  it("computes YoY delta and percentage when 12-month history exists", () => {
    const series = computeMonthlySeriesFromRows([
      {
        date: new Date("2025-03-10T03:00:00.000Z"),
        type: "EXPENSE",
        amountIdr: 4_000_000,
      },
      {
        date: new Date("2026-02-10T03:00:00.000Z"),
        type: "EXPENSE",
        amountIdr: 6_000_000,
      },
      {
        date: new Date("2026-03-10T03:00:00.000Z"),
        type: "EXPENSE",
        amountIdr: 5_000_000,
      },
      {
        date: new Date("2026-03-15T03:00:00.000Z"),
        type: "INCOME",
        amountIdr: 12_500_000,
      },
    ]);

    const summary = computeMomYoySummary(series, "2026-03");
    expect(summary.hasYoYHistory).toBe(true);
    expect(summary.previousYearMonthKey).toBe("2025-03");
    expect(summary.yoyExpenseDiffIdr).toBe(1_000_000);
    expect(summary.yoyExpenseChangePct).toBe(25);
    expect(summary.momExpenseDiffIdr).toBe(-1_000_000);
    expect(summary.momExpenseChangePct).toBe(-16.7);
  });

  it("compares equal elapsed days (MTD) for partial current month vs full_month for completed months", () => {
    const rows: TransactionRowLike[] = [
      // Prior year Dec 2025: 1M within day 6, 9M later in month
      {
        date: new Date("2025-12-04T05:00:00.000Z"),
        type: "EXPENSE",
        amountIdr: 1_000_000,
      },
      {
        date: new Date("2025-12-20T05:00:00.000Z"),
        type: "EXPENSE",
        amountIdr: 9_000_000,
      },
      // Prior month Nov 2026: 2M within day 6, 8M later in month
      {
        date: new Date("2026-11-05T05:00:00.000Z"),
        type: "EXPENSE",
        amountIdr: 2_000_000,
      },
      {
        date: new Date("2026-11-25T05:00:00.000Z"),
        type: "EXPENSE",
        amountIdr: 8_000_000,
      },
      // Current partial month Dec 2026 up to Day 6: 3M expense
      {
        date: new Date("2026-12-06T05:00:00.000Z"),
        type: "EXPENSE",
        amountIdr: 3_000_000,
      },
    ];

    const partialNow = new Date("2026-12-06T07:00:00.000Z"); // 2026-12-06 14:00 WIB (Day 6 of 31)
    const mtdSummary = computeMomYoyFromRows(rows, "2026-12", partialNow);
    expect(mtdSummary.comparisonMode).toBe("month_to_date");
    expect(mtdSummary.elapsedDays).toBe(6);
    expect(mtdSummary.referenceMonthLabel).toBe("Dec 2026 (MTD Day 6)");
    // 3M vs Nov MTD Day 6 (2M) -> +1M (+50%), not vs full Nov (10M)
    expect(mtdSummary.momExpenseDiffIdr).toBe(1_000_000);
    expect(mtdSummary.momExpenseChangePct).toBe(50);
    // 3M vs Dec 2025 MTD Day 6 (1M) -> +2M (+200%)
    expect(mtdSummary.hasYoYHistory).toBe(true);
    expect(mtdSummary.yoyExpenseDiffIdr).toBe(2_000_000);
    expect(mtdSummary.yoyExpenseChangePct).toBe(200);

    // Completed month Nov 2026 evaluated in Dec 2026 -> full_month
    const fullSummary = computeMomYoyFromRows(rows, "2026-11", partialNow);
    expect(fullSummary.comparisonMode).toBe("full_month");
    expect(fullSummary.elapsedDays).toBeNull();
    expect(fullSummary.referenceMonthLabel).toBe("Nov 2026");
    expect(fullSummary.currentMonthExpenseIdr).toBe(10_000_000);
  });
});

describe("MONTH_KEY_REGEX validation", () => {
  it("accepts valid 01-12 YYYY-MM strings and rejects 2026-13 and 2026-00", () => {
    expect(MONTH_KEY_REGEX.test("2026-01")).toBe(true);
    expect(MONTH_KEY_REGEX.test("2026-12")).toBe(true);
    expect(MONTH_KEY_REGEX.test("2026-13")).toBe(false);
    expect(MONTH_KEY_REGEX.test("2026-00")).toBe(false);
    expect(MONTH_KEY_REGEX.test("2026-5")).toBe(false);
  });
});

describe("aiFinancialAnalysisSchema validation", () => {
  const baseValidPayload = {
    executiveSummary: "Spending remains steady against budget.",
    spendingHealthStatus: "healthy" as const,
    monthlySpendingInsight: "Food and transport dominate monthly outflows.",
    momAnalysis: {
      headline: "Up 5.0% MoM",
      detail: "Slightly higher utility bills.",
      direction: "up" as const,
    },
    yoyAnalysis: {
      headline: "Need 12-month history",
      detail: "Less than 12 months available.",
      direction: "insufficient_data" as const,
    },
    inflationComparison: {
      personalVsIndonesiaVerdict: "insufficient_data" as const,
      summary: "YoY personal history is not yet available.",
      purchasingPowerImpact: "Watch volatile food categories.",
    },
    nextMonthPrediction: {
      projectedExpenseIdr: 4_500_000,
      projectedRangeLowIdr: 4_000_000,
      projectedRangeHighIdr: 5_000_000,
      confidence: "medium" as const,
      rationale: "Anchored to 3-month average.",
      riskDrivers: ["Groceries", "Utilities"],
    },
    suggestions: [
      {
        title: "Cap dining out",
        category: "Food & Dining",
        priority: "high" as const,
        estimatedMonthlySavingsIdr: 350_000,
        action: "Batch cook weekday lunches.",
        macroReason: "Volatile food inflation pressures restaurant prices.",
      },
    ],
  };

  it("accepts valid non-negative ordered forecast bounds", () => {
    expect(aiFinancialAnalysisSchema.safeParse(baseValidPayload).success).toBe(
      true
    );
  });

  it("rejects negative forecasts and out-of-order low > projected or high < projected", () => {
    const negativeForecast = {
      ...baseValidPayload,
      nextMonthPrediction: {
        ...baseValidPayload.nextMonthPrediction,
        projectedRangeLowIdr: -100,
      },
    };
    expect(aiFinancialAnalysisSchema.safeParse(negativeForecast).success).toBe(
      false
    );

    const lowAboveProjected = {
      ...baseValidPayload,
      nextMonthPrediction: {
        ...baseValidPayload.nextMonthPrediction,
        projectedRangeLowIdr: 4_800_000,
        projectedExpenseIdr: 4_500_000,
        projectedRangeHighIdr: 5_000_000,
      },
    };
    expect(aiFinancialAnalysisSchema.safeParse(lowAboveProjected).success).toBe(
      false
    );

    const highBelowProjected = {
      ...baseValidPayload,
      nextMonthPrediction: {
        ...baseValidPayload.nextMonthPrediction,
        projectedRangeLowIdr: 4_000_000,
        projectedExpenseIdr: 4_500_000,
        projectedRangeHighIdr: 4_200_000,
      },
    };
    expect(aiFinancialAnalysisSchema.safeParse(highBelowProjected).success).toBe(
      false
    );
  });
});

describe("WIB date helpers", () => {
  it("switches WIB date key and next midnight across 16:59 UTC vs 17:00 UTC boundary", () => {
    const beforeWibMidnight = new Date("2026-12-06T16:59:59.000Z");
    const atWibMidnight = new Date("2026-12-06T17:00:00.000Z");

    expect(getWibDateKey(beforeWibMidnight)).toBe("2026-12-06");
    expect(getNextWibMidnightIso(beforeWibMidnight)).toBe(
      "2026-12-07T00:00:00+07:00"
    );

    expect(getWibDateKey(atWibMidnight)).toBe("2026-12-07");
    expect(getNextWibMidnightIso(atWibMidnight)).toBe(
      "2026-12-08T00:00:00+07:00"
    );
  });
});

describe("verifyMcpBearerToken", () => {
  const validKey = "wealthy_mcp_secret_key_1234567890";

  it("returns 503 when server key is missing or shorter than 16 characters", () => {
    expect(verifyMcpBearerToken(`Bearer ${validKey}`, undefined)).toMatchObject({
      ok: false,
      status: 503,
    });
    expect(verifyMcpBearerToken(`Bearer ${validKey}`, "short-key")).toMatchObject({
      ok: false,
      status: 503,
    });
  });

  it("returns 401 when Authorization header is missing, malformed, or wrong", () => {
    expect(verifyMcpBearerToken(null, validKey)).toMatchObject({
      ok: false,
      status: 401,
    });
    expect(verifyMcpBearerToken(`Basic ${validKey}`, validKey)).toMatchObject({
      ok: false,
      status: 401,
    });
    expect(
      verifyMcpBearerToken("Bearer wrong_token_value_1234567890", validKey)
    ).toMatchObject({
      ok: false,
      status: 401,
    });
  });

  it("returns ok true when Bearer token matches server key", () => {
    expect(verifyMcpBearerToken(`Bearer ${validKey}`, validKey)).toEqual({
      ok: true,
    });
  });
});

async function parseMcpJsonRpcBody(response: Response): Promise<unknown> {
  const contentType = response.headers.get("content-type") ?? "";
  const raw = await response.text();
  if (contentType.includes("text/event-stream")) {
    const dataLines = raw
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim())
      .filter((line) => line.length > 0);
    return JSON.parse(dataLines[dataLines.length - 1]);
  }
  return JSON.parse(raw);
}

describe("Stateless MCP two-request lifecycle (/api/mcp)", () => {
  const originalMcpKey = process.env.MCP_API_KEY;
  const testMcpKey = "wealthy_test_mcp_bearer_key_32_chars";

  afterEach(() => {
    if (originalMcpKey === undefined) {
      delete process.env.MCP_API_KEY;
    } else {
      process.env.MCP_API_KEY = originalMcpKey;
    }
  });

  it("handles initialize on Request 1 and tools/list on fresh Request 2 without Mcp-Session-Id", async () => {
    process.env.MCP_API_KEY = testMcpKey;

    const initReq = new NextRequest("http://localhost:3000/api/mcp", {
      method: "POST",
      headers: {
        authorization: `Bearer ${testMcpKey}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "vitest-mcp-client", version: "1.0.0" },
        },
      }),
    });

    const initRes = await mcpPost(initReq);
    expect(initRes.status).toBe(200);
    const initPayload = (await parseMcpJsonRpcBody(initRes)) as {
      id: number;
      result?: { serverInfo?: { name?: string } };
    };
    expect(initPayload.id).toBe(1);
    expect(initPayload.result?.serverInfo?.name).toBe("wealthy-dashboard-mcp");

    const listReq = new NextRequest("http://localhost:3000/api/mcp", {
      method: "POST",
      headers: {
        authorization: `Bearer ${testMcpKey}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/list",
        params: {},
      }),
    });

    const listRes = await mcpPost(listReq);
    expect(listRes.status).toBe(200);
    const listPayload = (await parseMcpJsonRpcBody(listRes)) as {
      id: number;
      result?: { tools?: Array<{ name: string }> };
    };
    expect(listPayload.id).toBe(2);
    const toolNames = (listPayload.result?.tools ?? []).map((t) => t.name);
    expect(toolNames).toEqual(
      expect.arrayContaining([
        "get_monthly_spending",
        "get_mom_yoy_comparison",
        "get_category_breakdown",
        "get_wallet_balances",
        "get_spending_anomalies",
      ])
    );
    expect(toolNames).toHaveLength(5);
  });
});
