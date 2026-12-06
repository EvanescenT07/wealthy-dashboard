import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({
  prisma: {},
}));
vi.mock("@/lib/mcp-auth", async () => {
  return await import("../src/lib/mcp-auth");
});

import {
  computeMomYoySummary,
  computeMonthlySeriesFromRows,
  type TransactionRowLike,
} from "../src/lib/financial-context";
import {
  getNextWibMidnightIso,
  getWibDateKey,
  verifyMcpBearerToken,
} from "../src/lib/mcp-auth";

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
});

describe("computeMomYoySummary", () => {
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
