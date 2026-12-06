import { z } from "zod";

export interface MonthlySpendingPoint {
  monthKey: string;
  label: string;
  incomeIdr: number;
  expenseIdr: number;
  netCashflowIdr: number;
  transactionCount: number;
}

export interface CategoryShiftItem {
  category: string;
  currentMonthIdr: number;
  previousMonthIdr: number;
  momChangePct: number | null;
  sharePct: number;
}

export type AiAnalyticsErrorCode =
  | "DAILY_QUOTA_EXCEEDED"
  | "PROVIDER_RATE_LIMITED"
  | "UNCONFIGURED"
  | "EMPTY_LEDGER"
  | "SCHEMA_NOT_MIGRATED"
  | "INTERNAL_ERROR";

export interface DeterministicFinancialMetrics {
  referenceMonthKey: string;
  referenceMonthLabel: string;
  comparisonMode?: "full_month" | "month_to_date";
  elapsedDays?: number | null;
  previousMonthKey: string | null;
  previousYearMonthKey: string | null;
  currentMonthExpenseIdr: number;
  currentMonthIncomeIdr: number;
  monthlyBudgetLimitIdr: number;
  budgetUtilizationPct: number;
  totalLiquidBalanceIdr: number;
  momExpenseDiffIdr: number | null;
  momExpenseChangePct: number | null;
  yoyExpenseDiffIdr: number | null;
  yoyExpenseChangePct: number | null;
  hasYoYHistory: boolean;
  threeMonthAvgExpenseIdr: number;
  savingsRatePct: number;
  monthlySeries: MonthlySpendingPoint[];
  topCategoryShifts: CategoryShiftItem[];
  topSubcategories: Array<{ name: string; amountIdr: number; sharePct: number }>;
  walletDistribution: Array<{
    name: string;
    balanceIdr: number;
    expenseThisMonthIdr: number;
  }>;
  notableExpenses: Array<{
    date: string;
    category: string;
    subcategory: string | null;
    description: string | null;
    amountIdr: number;
  }>;
}

export interface IndonesiaMacroSource {
  title: string;
  uri: string;
}

export interface IndonesiaMacroContext {
  asOfDate: string;
  headlineInflationYoYPct: number | null;
  headlineInflationMoMPct: number | null;
  foodInflationYoYPct: number | null;
  biRatePct: number | null;
  usdIdrRate: number | null;
  economicSummary: string;
  sources: IndonesiaMacroSource[];
}

export interface AiFinancialAnalysis {
  executiveSummary: string;
  spendingHealthStatus: "healthy" | "watch" | "overextended";
  monthlySpendingInsight: string;
  momAnalysis: {
    headline: string;
    detail: string;
    direction: "up" | "down" | "flat" | "insufficient_data";
  };
  yoyAnalysis: {
    headline: string;
    detail: string;
    direction: "up" | "down" | "flat" | "insufficient_data";
  };
  inflationComparison: {
    personalVsIndonesiaVerdict:
      | "below_inflation"
      | "in_line"
      | "above_inflation"
      | "insufficient_data";
    summary: string;
    purchasingPowerImpact: string;
  };
  nextMonthPrediction: {
    projectedExpenseIdr: number;
    projectedRangeLowIdr: number;
    projectedRangeHighIdr: number;
    confidence: "high" | "medium" | "low";
    rationale: string;
    riskDrivers: string[];
  };
  suggestions: Array<{
    title: string;
    category: string;
    priority: "high" | "medium" | "low";
    estimatedMonthlySavingsIdr: number | null;
    action: string;
    macroReason: string;
  }>;
}

export interface AiAnalyticsApiResponse {
  configured: boolean;
  canGenerateToday: boolean;
  dailyLimit: 1;
  usedToday: number;
  reportDateKeyWib: string;
  nextAvailableAtIso: string;
  latestReport: {
    id: string;
    reportDateKey: string;
    modelUsed: string;
    createdAt: string;
    metrics: DeterministicFinancialMetrics;
    macroContext: IndonesiaMacroContext;
    analysis: AiFinancialAnalysis;
  } | null;
}

export const indonesiaMacroSourceSchema = z.object({
  title: z.string(),
  uri: z.string(),
});

export const indonesiaMacroContextSchema = z.object({
  asOfDate: z.string(),
  headlineInflationYoYPct: z.number().nullable(),
  headlineInflationMoMPct: z.number().nullable(),
  foodInflationYoYPct: z.number().nullable(),
  biRatePct: z.number().nullable(),
  usdIdrRate: z.number().nullable(),
  economicSummary: z.string(),
  sources: z.array(indonesiaMacroSourceSchema),
});

export const aiFinancialAnalysisSchema = z.object({
  executiveSummary: z.string(),
  spendingHealthStatus: z.enum(["healthy", "watch", "overextended"]),
  monthlySpendingInsight: z.string(),
  momAnalysis: z.object({
    headline: z.string(),
    detail: z.string(),
    direction: z.enum(["up", "down", "flat", "insufficient_data"]),
  }),
  yoyAnalysis: z.object({
    headline: z.string(),
    detail: z.string(),
    direction: z.enum(["up", "down", "flat", "insufficient_data"]),
  }),
  inflationComparison: z.object({
    personalVsIndonesiaVerdict: z.enum([
      "below_inflation",
      "in_line",
      "above_inflation",
      "insufficient_data",
    ]),
    summary: z.string(),
    purchasingPowerImpact: z.string(),
  }),
  nextMonthPrediction: z
    .object({
      projectedExpenseIdr: z.number().nonnegative(),
      projectedRangeLowIdr: z.number().nonnegative(),
      projectedRangeHighIdr: z.number().nonnegative(),
      confidence: z.enum(["high", "medium", "low"]),
      rationale: z.string(),
      riskDrivers: z.array(z.string()),
    })
    .refine(
      (v) =>
        v.projectedRangeLowIdr <= v.projectedExpenseIdr &&
        v.projectedExpenseIdr <= v.projectedRangeHighIdr,
      {
        message: "Forecast must satisfy low <= projected <= high.",
      }
    ),
  suggestions: z.array(
    z.object({
      title: z.string(),
      category: z.string(),
      priority: z.enum(["high", "medium", "low"]),
      estimatedMonthlySavingsIdr: z.number().nonnegative().nullable(),
      action: z.string(),
      macroReason: z.string(),
    })
  ),
});
