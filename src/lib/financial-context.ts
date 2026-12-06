import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getWibDateKey } from "@/lib/mcp-auth";
import type {
  CategoryShiftItem,
  DeterministicFinancialMetrics,
  MonthlySpendingPoint,
} from "@/lib/ai-analytics-types";

const WIB_TIMEZONE = "Asia/Jakarta";
const DEFAULT_MONTHLY_BUDGET_IDR = 5_000_000;
export const MONTH_KEY_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;

export interface TransactionRowLike {
  date: Date;
  type: "INCOME" | "EXPENSE";
  amountIdr: number | bigint;
  category?: string;
  subcategory?: string | null;
  description?: string | null;
}

export interface MomYoySummary {
  referenceMonthKey: string;
  referenceMonthLabel: string;
  comparisonMode: "full_month" | "month_to_date";
  elapsedDays: number | null;
  previousMonthKey: string | null;
  previousYearMonthKey: string | null;
  currentMonthExpenseIdr: number;
  currentMonthIncomeIdr: number;
  momExpenseDiffIdr: number | null;
  momExpenseChangePct: number | null;
  yoyExpenseDiffIdr: number | null;
  yoyExpenseChangePct: number | null;
  hasYoYHistory: boolean;
  threeMonthAvgExpenseIdr: number;
  savingsRatePct: number;
}

function getWibDayOfMonth(date: Date): number {
  return Number.parseInt(getWibDateKey(date).slice(8, 10), 10);
}

function getDaysInMonth(monthKey: string): number {
  const [yearStr, monthStr] = monthKey.split("-");
  const year = Number.parseInt(yearStr, 10);
  const month = Number.parseInt(monthStr, 10);
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function getWibMonthKey(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: WIB_TIMEZONE,
    year: "numeric",
    month: "2-digit",
  }).formatToParts(date);

  const year = parts.find((part) => part.type === "year")?.value ?? "1970";
  const month = parts.find((part) => part.type === "month")?.value ?? "01";
  return `${year}-${month}`;
}

export function formatMonthLabel(monthKey: string): string {
  if (!MONTH_KEY_REGEX.test(monthKey)) {
    return monthKey;
  }
  const [yearStr, monthStr] = monthKey.split("-");
  const year = Number.parseInt(yearStr, 10);
  const monthIndex = Number.parseInt(monthStr, 10) - 1;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, monthIndex, 1)));
}

export function shiftMonthKey(monthKey: string, deltaMonths: number): string {
  const [yearStr, monthStr] = monthKey.split("-");
  const year = Number.parseInt(yearStr, 10);
  const monthIndex = Number.parseInt(monthStr, 10) - 1;
  const shifted = new Date(Date.UTC(year, monthIndex + deltaMonths, 1));
  const outYear = shifted.getUTCFullYear();
  const outMonth = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  return `${outYear}-${outMonth}`;
}

function truncateDescription(
  text: string | null | undefined,
  maxLength = 80
): string | null {
  if (!text) {
    return null;
  }
  const cleaned = text.trim().replace(/\s+/g, " ");
  if (!cleaned) {
    return null;
  }
  if (cleaned.length <= maxLength) {
    return cleaned;
  }
  return `${cleaned.slice(0, maxLength - 3)}...`;
}

function computePctDelta(current: number, previous: number): number | null {
  if (previous <= 0) {
    return null;
  }
  return Number((((current - previous) / previous) * 100).toFixed(1));
}

export function computeMonthlySeriesFromRows(
  rows: TransactionRowLike[]
): MonthlySpendingPoint[] {
  const buckets = new Map<
    string,
    { incomeIdr: number; expenseIdr: number; transactionCount: number }
  >();

  for (const row of rows) {
    const monthKey = getWibMonthKey(row.date);
    const current = buckets.get(monthKey) ?? {
      incomeIdr: 0,
      expenseIdr: 0,
      transactionCount: 0,
    };
    const amount = Number(row.amountIdr);
    if (row.type === "INCOME") {
      current.incomeIdr += amount;
    } else {
      current.expenseIdr += amount;
    }
    current.transactionCount += 1;
    buckets.set(monthKey, current);
  }

  if (buckets.size === 0) {
    return [];
  }

  const sortedKeys = Array.from(buckets.keys()).sort((a, b) => a.localeCompare(b));
  const endKey = sortedKeys[sortedKeys.length - 1];
  const series: MonthlySpendingPoint[] = [];

  let cursor = sortedKeys[0];
  while (cursor <= endKey) {
    const stats = buckets.get(cursor) ?? {
      incomeIdr: 0,
      expenseIdr: 0,
      transactionCount: 0,
    };
    series.push({
      monthKey: cursor,
      label: formatMonthLabel(cursor),
      incomeIdr: stats.incomeIdr,
      expenseIdr: stats.expenseIdr,
      netCashflowIdr: stats.incomeIdr - stats.expenseIdr,
      transactionCount: stats.transactionCount,
    });
    cursor = shiftMonthKey(cursor, 1);
  }

  return series;
}

export function computeMomYoySummary(
  monthlySeries: MonthlySpendingPoint[],
  referenceMonthKey?: string,
  nowDate: Date = new Date()
): MomYoySummary {
  const fallbackMonthKey =
    monthlySeries.length > 0
      ? monthlySeries[monthlySeries.length - 1].monthKey
      : getWibDateKey(nowDate).slice(0, 7);

  const resolvedRefKey =
    referenceMonthKey && MONTH_KEY_REGEX.test(referenceMonthKey)
      ? referenceMonthKey
      : fallbackMonthKey;

  const byMonth = new Map(monthlySeries.map((point) => [point.monthKey, point]));
  const currentPoint = byMonth.get(resolvedRefKey);
  const currentExpense = currentPoint?.expenseIdr ?? 0;
  const currentIncome = currentPoint?.incomeIdr ?? 0;

  const prevMonthCandidate = shiftMonthKey(resolvedRefKey, -1);
  const prevMonthPoint = byMonth.get(prevMonthCandidate);
  const hasPrevMonth = Boolean(prevMonthPoint && prevMonthPoint.transactionCount > 0);
  const previousMonthKey = hasPrevMonth ? prevMonthCandidate : null;
  const momExpenseDiffIdr = hasPrevMonth
    ? currentExpense - (prevMonthPoint?.expenseIdr ?? 0)
    : null;
  const momExpenseChangePct = hasPrevMonth
    ? computePctDelta(currentExpense, prevMonthPoint?.expenseIdr ?? 0)
    : null;

  const prevYearCandidate = shiftMonthKey(resolvedRefKey, -12);
  const prevYearPoint = byMonth.get(prevYearCandidate);
  const hasYoYHistory = Boolean(prevYearPoint && prevYearPoint.transactionCount > 0);
  const previousYearMonthKey = hasYoYHistory ? prevYearCandidate : null;
  const yoyExpenseDiffIdr = hasYoYHistory
    ? currentExpense - (prevYearPoint?.expenseIdr ?? 0)
    : null;
  const yoyExpenseChangePct = hasYoYHistory
    ? computePctDelta(currentExpense, prevYearPoint?.expenseIdr ?? 0)
    : null;

  const trailingThreePoints = monthlySeries
    .filter((point) => point.monthKey <= resolvedRefKey)
    .slice(-3);
  const threeMonthAvgExpenseIdr =
    trailingThreePoints.length > 0
      ? Math.round(
          trailingThreePoints.reduce((sum, point) => sum + point.expenseIdr, 0) /
            trailingThreePoints.length
        )
      : 0;

  const savingsRatePct =
    currentIncome > 0
      ? Number((((currentIncome - currentExpense) / currentIncome) * 100).toFixed(1))
      : 0;

  return {
    referenceMonthKey: resolvedRefKey,
    referenceMonthLabel: formatMonthLabel(resolvedRefKey),
    comparisonMode: "full_month",
    elapsedDays: null,
    previousMonthKey,
    previousYearMonthKey,
    currentMonthExpenseIdr: currentExpense,
    currentMonthIncomeIdr: currentIncome,
    momExpenseDiffIdr,
    momExpenseChangePct,
    yoyExpenseDiffIdr,
    yoyExpenseChangePct,
    hasYoYHistory,
    threeMonthAvgExpenseIdr,
    savingsRatePct,
  };
}

export function computeMomYoyFromRows(
  rows: TransactionRowLike[],
  referenceMonthKey?: string,
  nowDate: Date = new Date()
): MomYoySummary {
  const monthlySeries = computeMonthlySeriesFromRows(rows);
  const baseSummary = computeMomYoySummary(
    monthlySeries,
    referenceMonthKey,
    nowDate
  );

  const todayWibKey = getWibDateKey(nowDate);
  const currentWibMonthKey = todayWibKey.slice(0, 7);
  const currentWibDay = Number.parseInt(todayWibKey.slice(8, 10), 10);
  const daysInRefMonth = getDaysInMonth(baseSummary.referenceMonthKey);

  if (
    baseSummary.referenceMonthKey !== currentWibMonthKey ||
    currentWibDay >= daysInRefMonth
  ) {
    return baseSummary;
  }

  const elapsedDays = currentWibDay;
  const prevMonthCandidate = shiftMonthKey(baseSummary.referenceMonthKey, -1);
  const prevYearCandidate = shiftMonthKey(baseSummary.referenceMonthKey, -12);

  let mtdRefExpense = 0;
  let mtdPrevMonthExpense = 0;
  let mtdPrevYearExpense = 0;

  for (const row of rows) {
    if (row.type !== "EXPENSE") {
      continue;
    }
    if (getWibDayOfMonth(row.date) > elapsedDays) {
      continue;
    }
    const rowMonthKey = getWibMonthKey(row.date);
    const amount = Number(row.amountIdr);
    if (rowMonthKey === baseSummary.referenceMonthKey) {
      mtdRefExpense += amount;
    } else if (rowMonthKey === prevMonthCandidate) {
      mtdPrevMonthExpense += amount;
    } else if (rowMonthKey === prevYearCandidate) {
      mtdPrevYearExpense += amount;
    }
  }

  const hasPrevMonth = baseSummary.previousMonthKey !== null;
  const momExpenseDiffIdr = hasPrevMonth
    ? mtdRefExpense - mtdPrevMonthExpense
    : null;
  const momExpenseChangePct = hasPrevMonth
    ? computePctDelta(mtdRefExpense, mtdPrevMonthExpense)
    : null;

  const yoyExpenseDiffIdr = baseSummary.hasYoYHistory
    ? mtdRefExpense - mtdPrevYearExpense
    : null;
  const yoyExpenseChangePct = baseSummary.hasYoYHistory
    ? computePctDelta(mtdRefExpense, mtdPrevYearExpense)
    : null;

  return {
    ...baseSummary,
    referenceMonthLabel: `${formatMonthLabel(baseSummary.referenceMonthKey)} (MTD Day ${elapsedDays})`,
    comparisonMode: "month_to_date",
    elapsedDays,
    momExpenseDiffIdr,
    momExpenseChangePct,
    yoyExpenseDiffIdr,
    yoyExpenseChangePct,
  };
}

export async function buildDeterministicFinancialMetrics(options?: {
  referenceMonth?: string;
}): Promise<DeterministicFinancialMetrics> {
  const [transactions, wallets, budgetSetting] = await prisma.$transaction(
    async (tx) => {
      return Promise.all([
        tx.transaction.findMany({
          include: {
            wallet: {
              select: { id: true, name: true },
            },
          },
          orderBy: { date: "desc" },
        }),
        tx.wallet.findMany({
          orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
        }),
        tx.budgetSetting.findUnique({
          where: { id: "default" },
        }),
      ]);
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead }
  );

  const monthlySeries = computeMonthlySeriesFromRows(transactions);
  const summary = computeMomYoyFromRows(transactions, options?.referenceMonth);

  const monthlyBudgetLimitIdr = Number(
    budgetSetting?.monthlyLimitIdr ?? BigInt(DEFAULT_MONTHLY_BUDGET_IDR)
  );
  const budgetUtilizationPct =
    monthlyBudgetLimitIdr > 0
      ? Number(
          ((summary.currentMonthExpenseIdr / monthlyBudgetLimitIdr) * 100).toFixed(1)
        )
      : 0;

  const visibleWallets = wallets.filter((wallet) => wallet.isVisible);
  const totalLiquidBalanceIdr = visibleWallets.reduce(
    (sum, wallet) => sum + Number(wallet.manualBalance),
    0
  );

  const refExpenseRows = transactions.filter(
    (tx) =>
      tx.type === "EXPENSE" && getWibMonthKey(tx.date) === summary.referenceMonthKey
  );
  const mtdLimitDay =
    summary.comparisonMode === "month_to_date" ? summary.elapsedDays : null;
  const refExpenseRowsForShift =
    mtdLimitDay !== null
      ? refExpenseRows.filter((tx) => getWibDayOfMonth(tx.date) <= mtdLimitDay)
      : refExpenseRows;
  const prevExpenseRows = summary.previousMonthKey
    ? transactions.filter(
        (tx) =>
          tx.type === "EXPENSE" &&
          getWibMonthKey(tx.date) === summary.previousMonthKey &&
          (mtdLimitDay === null || getWibDayOfMonth(tx.date) <= mtdLimitDay)
      )
    : [];

  const currentCategoryTotals = new Map<string, number>();
  const shiftCategoryTotals = new Map<string, number>();
  const previousCategoryTotals = new Map<string, number>();
  const subcategoryTotals = new Map<string, number>();
  const walletExpenseTotals = new Map<string, number>();

  for (const tx of refExpenseRowsForShift) {
    const amount = Number(tx.amountIdr);
    shiftCategoryTotals.set(
      tx.category,
      (shiftCategoryTotals.get(tx.category) ?? 0) + amount
    );
  }

  for (const tx of refExpenseRows) {
    const amount = Number(tx.amountIdr);
    currentCategoryTotals.set(
      tx.category,
      (currentCategoryTotals.get(tx.category) ?? 0) + amount
    );
    const subLabel = tx.subcategory
      ? `${tx.category} - ${tx.subcategory}`
      : tx.category;
    subcategoryTotals.set(
      subLabel,
      (subcategoryTotals.get(subLabel) ?? 0) + amount
    );
    walletExpenseTotals.set(
      tx.walletId,
      (walletExpenseTotals.get(tx.walletId) ?? 0) + amount
    );
  }

  for (const tx of prevExpenseRows) {
    const amount = Number(tx.amountIdr);
    previousCategoryTotals.set(
      tx.category,
      (previousCategoryTotals.get(tx.category) ?? 0) + amount
    );
  }

  const allShiftCategories = new Set([
    ...shiftCategoryTotals.keys(),
    ...previousCategoryTotals.keys(),
  ]);
  const shiftRefTotal = Array.from(shiftCategoryTotals.values()).reduce(
    (sum, val) => sum + val,
    0
  );

  const topCategoryShifts: CategoryShiftItem[] = Array.from(allShiftCategories)
    .map((category) => {
      const currentMonthIdr = shiftCategoryTotals.get(category) ?? 0;
      const previousMonthIdr = previousCategoryTotals.get(category) ?? 0;
      const momChangePct =
        summary.previousMonthKey !== null
          ? computePctDelta(currentMonthIdr, previousMonthIdr)
          : null;
      const sharePct =
        shiftRefTotal > 0
          ? Number(((currentMonthIdr / shiftRefTotal) * 100).toFixed(1))
          : 0;
      return {
        category,
        currentMonthIdr,
        previousMonthIdr,
        momChangePct,
        sharePct,
      };
    })
    .sort(
      (a, b) =>
        b.currentMonthIdr - a.currentMonthIdr ||
        Math.abs(b.currentMonthIdr - b.previousMonthIdr) -
          Math.abs(a.currentMonthIdr - a.previousMonthIdr)
    )
    .slice(0, 6);

  const topSubcategories = Array.from(subcategoryTotals.entries())
    .map(([name, amountIdr]) => ({
      name,
      amountIdr,
      sharePct:
        summary.currentMonthExpenseIdr > 0
          ? Number(((amountIdr / summary.currentMonthExpenseIdr) * 100).toFixed(1))
          : 0,
    }))
    .sort((a, b) => b.amountIdr - a.amountIdr)
    .slice(0, 6);

  const walletDistribution = visibleWallets
    .map((wallet) => ({
      name: wallet.name,
      balanceIdr: Number(wallet.manualBalance),
      expenseThisMonthIdr: walletExpenseTotals.get(wallet.id) ?? 0,
    }))
    .sort((a, b) => b.balanceIdr - a.balanceIdr);

  const notableExpenses = [...refExpenseRows]
    .sort((a, b) => Number(b.amountIdr) - Number(a.amountIdr))
    .slice(0, 8)
    .map((tx) => ({
      date: getWibDateKey(tx.date),
      category: tx.category,
      subcategory: tx.subcategory ?? null,
      description: truncateDescription(tx.description ?? tx.note, 80),
      amountIdr: Number(tx.amountIdr),
    }));

  return {
    ...summary,
    monthlyBudgetLimitIdr,
    budgetUtilizationPct,
    totalLiquidBalanceIdr,
    monthlySeries,
    topCategoryShifts,
    topSubcategories,
    walletDistribution,
    notableExpenses,
  };
}

export async function queryMonthlySpending(months = 12): Promise<{
  referenceMonthKey: string;
  monthsRequested: number;
  monthsReturned: number;
  series: MonthlySpendingPoint[];
}> {
  const clampedMonths = Math.max(1, Math.min(36, Math.trunc(months)));
  const transactions = await prisma.transaction.findMany({
    select: {
      date: true,
      type: true,
      amountIdr: true,
    },
    orderBy: { date: "asc" },
  });

  const fullSeries = computeMonthlySeriesFromRows(transactions);
  const sliced = fullSeries.slice(-clampedMonths);
  const referenceMonthKey =
    sliced.length > 0
      ? sliced[sliced.length - 1].monthKey
      : getWibDateKey().slice(0, 7);

  return {
    referenceMonthKey,
    monthsRequested: clampedMonths,
    monthsReturned: sliced.length,
    series: sliced,
  };
}

export async function queryMomYoyComparison(referenceMonth?: string) {
  const metrics = await buildDeterministicFinancialMetrics({ referenceMonth });
  return {
    referenceMonthKey: metrics.referenceMonthKey,
    referenceMonthLabel: metrics.referenceMonthLabel,
    comparisonMode: metrics.comparisonMode,
    elapsedDays: metrics.elapsedDays,
    previousMonthKey: metrics.previousMonthKey,
    previousYearMonthKey: metrics.previousYearMonthKey,
    currentMonthExpenseIdr: metrics.currentMonthExpenseIdr,
    currentMonthIncomeIdr: metrics.currentMonthIncomeIdr,
    monthlyBudgetLimitIdr: metrics.monthlyBudgetLimitIdr,
    budgetUtilizationPct: metrics.budgetUtilizationPct,
    momExpenseDiffIdr: metrics.momExpenseDiffIdr,
    momExpenseChangePct: metrics.momExpenseChangePct,
    yoyExpenseDiffIdr: metrics.yoyExpenseDiffIdr,
    yoyExpenseChangePct: metrics.yoyExpenseChangePct,
    hasYoYHistory: metrics.hasYoYHistory,
    threeMonthAvgExpenseIdr: metrics.threeMonthAvgExpenseIdr,
    savingsRatePct: metrics.savingsRatePct,
    topCategoryShifts: metrics.topCategoryShifts,
  };
}

export async function queryCategoryBreakdown(options: {
  month?: string;
  type?: "INCOME" | "EXPENSE";
  limit?: number;
}) {
  const type = options.type ?? "EXPENSE";
  const limit = Math.max(1, Math.min(25, Math.trunc(options.limit ?? 10)));

  const transactions = await prisma.transaction.findMany({
    where: { type },
    select: {
      date: true,
      category: true,
      subcategory: true,
      amountIdr: true,
    },
    orderBy: { date: "desc" },
  });

  const latestAvailableMonth =
    transactions.length > 0
      ? getWibMonthKey(transactions[0].date)
      : getWibDateKey().slice(0, 7);

  const monthKey =
    options.month && MONTH_KEY_REGEX.test(options.month)
      ? options.month
      : latestAvailableMonth;

  const monthRows = transactions.filter(
    (tx) => getWibMonthKey(tx.date) === monthKey
  );

  let totalAmountIdr = 0;
  const byCategory = new Map<
    string,
    { amountIdr: number; transactionCount: number }
  >();

  for (const tx of monthRows) {
    const amt = Number(tx.amountIdr);
    totalAmountIdr += amt;
    const current = byCategory.get(tx.category) ?? {
      amountIdr: 0,
      transactionCount: 0,
    };
    current.amountIdr += amt;
    current.transactionCount += 1;
    byCategory.set(tx.category, current);
  }

  const categories = Array.from(byCategory.entries())
    .map(([category, stats]) => ({
      category,
      amountIdr: stats.amountIdr,
      transactionCount: stats.transactionCount,
      sharePct:
        totalAmountIdr > 0
          ? Number(((stats.amountIdr / totalAmountIdr) * 100).toFixed(1))
          : 0,
    }))
    .sort((a, b) => b.amountIdr - a.amountIdr)
    .slice(0, limit);

  return {
    monthKey,
    monthLabel: formatMonthLabel(monthKey),
    type,
    totalAmountIdr,
    transactionCount: monthRows.length,
    categories,
  };
}

export async function queryWalletBalances() {
  const wallets = await prisma.wallet.findMany({
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
  });

  const totalVisibleBalanceIdr = wallets
    .filter((wallet) => wallet.isVisible)
    .reduce((sum, wallet) => sum + Number(wallet.manualBalance), 0);

  const totalAllWalletsBalanceIdr = wallets.reduce(
    (sum, wallet) => sum + Number(wallet.manualBalance),
    0
  );

  return {
    totalVisibleBalanceIdr,
    totalAllWalletsBalanceIdr,
    walletCount: wallets.length,
    wallets: wallets.map((wallet) => {
      const balanceIdr = Number(wallet.manualBalance);
      return {
        name: wallet.name,
        slug: wallet.slug,
        balanceIdr,
        isVisible: wallet.isVisible,
        isDefault: wallet.isDefault,
        shareOfVisiblePct:
          wallet.isVisible && totalVisibleBalanceIdr > 0
            ? Number(((balanceIdr / totalVisibleBalanceIdr) * 100).toFixed(1))
            : 0,
      };
    }),
  };
}

export async function querySpendingAnomalies(options: {
  month?: string;
  limit?: number;
}) {
  const limit = Math.max(1, Math.min(20, Math.trunc(options.limit ?? 8)));
  const transactions = await prisma.transaction.findMany({
    where: { type: "EXPENSE" },
    include: {
      wallet: { select: { name: true } },
    },
    orderBy: { date: "desc" },
  });

  const latestAvailableMonth =
    transactions.length > 0
      ? getWibMonthKey(transactions[0].date)
      : getWibDateKey().slice(0, 7);

  const targetMonthKey =
    options.month && MONTH_KEY_REGEX.test(options.month)
      ? options.month
      : latestAvailableMonth;

  const targetRows = transactions.filter(
    (tx) => getWibMonthKey(tx.date) === targetMonthKey
  );
  const baselineRows = transactions.filter(
    (tx) => getWibMonthKey(tx.date) < targetMonthKey
  );

  const categoryBaselines = new Map<
    string,
    { sum: number; count: number; max: number }
  >();
  for (const tx of baselineRows) {
    const amt = Number(tx.amountIdr);
    const current = categoryBaselines.get(tx.category) ?? {
      sum: 0,
      count: 0,
      max: 0,
    };
    current.sum += amt;
    current.count += 1;
    if (amt > current.max) {
      current.max = amt;
    }
    categoryBaselines.set(tx.category, current);
  }

  const targetMonthAvg =
    targetRows.length > 0
      ? targetRows.reduce((sum, tx) => sum + Number(tx.amountIdr), 0) /
        targetRows.length
      : 0;

  const anomalies = targetRows
    .map((tx) => {
      const amountIdr = Number(tx.amountIdr);
      const baseline = categoryBaselines.get(tx.category);
      const categoryAvgIdr =
        baseline && baseline.count > 0
          ? Math.round(baseline.sum / baseline.count)
          : Math.round(targetMonthAvg);
      const ratioToBaseline =
        categoryAvgIdr > 0
          ? Number((amountIdr / categoryAvgIdr).toFixed(2))
          : 1;

      return {
        date: getWibDateKey(tx.date),
        wallet: tx.wallet.name,
        category: tx.category,
        subcategory: tx.subcategory ?? null,
        description: truncateDescription(tx.description ?? tx.note, 80),
        amountIdr,
        baselineCategoryAvgIdr: categoryAvgIdr,
        ratioToBaseline,
        isElevated: ratioToBaseline >= 1.75 || amountIdr >= targetMonthAvg * 2,
      };
    })
    .sort(
      (a, b) =>
        Number(b.isElevated) - Number(a.isElevated) ||
        b.ratioToBaseline - a.ratioToBaseline ||
        b.amountIdr - a.amountIdr
    )
    .slice(0, limit);

  return {
    monthKey: targetMonthKey,
    monthLabel: formatMonthLabel(targetMonthKey),
    totalExpensesInMonth: targetRows.length,
    anomalies,
  };
}
