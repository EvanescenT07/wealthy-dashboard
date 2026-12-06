"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  Calendar,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileSpreadsheet,
  Globe,
  Landmark,
  Loader2,
  Minus,
  RotateCcw,
  ShieldAlert,
  TrendingUp,
} from "lucide-react";
import type {
  AiAnalyticsApiResponse,
  AiAnalyticsErrorCode,
  AiFinancialAnalysis,
} from "@/lib/ai-analytics-types";
import { formatCompactIdr, formatIdr } from "@/lib/utils";

interface AiFinancialInsightsCardProps {
  isMasked: boolean;
  onOpenImportExcel: () => void;
}

interface ApiErrorState {
  status: number;
  code?: AiAnalyticsErrorCode | string;
  message: string;
}

const HEALTH_BADGE_MAP: Record<
  AiFinancialAnalysis["spendingHealthStatus"],
  { label: string; className: string; icon: React.ComponentType<{ className?: string }> }
> = {
  healthy: {
    label: "Healthy",
    className:
      "border-semanticIncome/30 bg-semanticIncome/10 text-semanticIncome",
    icon: CheckCircle2,
  },
  watch: {
    label: "Watch",
    className:
      "border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300",
    icon: AlertTriangle,
  },
  overextended: {
    label: "Overextended",
    className:
      "border-semanticExpense/30 bg-semanticExpense/10 text-semanticExpense",
    icon: ShieldAlert,
  },
};

const INFLATION_VERDICT_MAP: Record<
  AiFinancialAnalysis["inflationComparison"]["personalVsIndonesiaVerdict"],
  { label: string; className: string }
> = {
  below_inflation: {
    label: "Below Indonesia Inflation",
    className:
      "border-semanticIncome/30 bg-semanticIncome/10 text-semanticIncome",
  },
  in_line: {
    label: "In Line with Inflation",
    className:
      "border-accentPrimary/30 bg-accentPrimary/10 text-accentPrimary",
  },
  above_inflation: {
    label: "Above Indonesia Inflation",
    className:
      "border-semanticExpense/30 bg-semanticExpense/10 text-semanticExpense",
  },
  insufficient_data: {
    label: "Insufficient History",
    className:
      "border-borderSubtle bg-surface text-textSecondary",
  },
};

const PRIORITY_BADGE_MAP: Record<
  AiFinancialAnalysis["suggestions"][number]["priority"],
  { label: string; className: string }
> = {
  high: {
    label: "High Priority",
    className:
      "border-semanticExpense/30 bg-semanticExpense/10 text-semanticExpense",
  },
  medium: {
    label: "Medium Priority",
    className:
      "border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  },
  low: {
    label: "Low Priority",
    className:
      "border-accentPrimary/30 bg-accentPrimary/10 text-accentPrimary",
  },
};

const CONFIDENCE_LABEL_MAP: Record<
  AiFinancialAnalysis["nextMonthPrediction"]["confidence"],
  { label: string; className: string }
> = {
  high: {
    label: "High Confidence",
    className:
      "border-semanticIncome/30 bg-semanticIncome/10 text-semanticIncome",
  },
  medium: {
    label: "Medium Confidence",
    className:
      "border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  },
  low: {
    label: "Low Confidence",
    className:
      "border-borderSubtle bg-elevated text-textSecondary",
  },
};

function formatMaskedIdr(amount: number, isMasked: boolean): string {
  return isMasked ? "Rp ••••••" : formatIdr(amount);
}

function formatMaskedCompactIdr(amount: number, isMasked: boolean): string {
  return isMasked ? "Rp ••••••" : formatCompactIdr(amount);
}

function formatMaskedSignedIdr(amount: number, isMasked: boolean): string {
  if (isMasked) {
    return "Rp ••••••";
  }
  const sign = amount > 0 ? "+" : "";
  return `${sign}${formatIdr(amount)}`;
}

function formatSignedPct(pct: number): string {
  const sign = pct > 0 ? "+" : "";
  return `${sign}${pct.toFixed(1)}%`;
}

function formatMacroPct(value: number | null): string {
  if (value === null || !Number.isFinite(value)) {
    return "N/A";
  }
  return `${value.toFixed(2)}%`;
}

function formatReportTimestampWib(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return iso;
  }
  const formatted = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jakarta",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(parsed);
  return `${formatted} WIB`;
}

function isSafeExternalUrl(uri: string): boolean {
  try {
    const parsed = new URL(uri);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

async function parseErrorResponse(
  response: Response,
  fallbackMessage: string
): Promise<ApiErrorState> {
  try {
    const payload = (await response.json()) as {
      error?: unknown;
      code?: unknown;
    };
    const message =
      typeof payload.error === "string" && payload.error.trim().length > 0
        ? payload.error
        : fallbackMessage;
    const code =
      typeof payload.code === "string" && payload.code.trim().length > 0
        ? payload.code
        : undefined;
    return { status: response.status, code, message };
  } catch {
    return { status: response.status, message: fallbackMessage };
  }
}

type StatusFetchResult =
  | { kind: "ok"; data: AiAnalyticsApiResponse }
  | { kind: "error"; error: ApiErrorState }
  | { kind: "aborted" };

async function requestAiAnalyticsStatus(
  signal?: AbortSignal
): Promise<StatusFetchResult> {
  try {
    const response = await fetch("/api/analytics/ai", {
      method: "GET",
      cache: "no-store",
      signal,
    });
    if (!response.ok) {
      const parsedError = await parseErrorResponse(
        response,
        `Failed to load AI brief status (HTTP ${response.status}).`
      );
      return { kind: "error", error: parsedError };
    }
    const data = (await response.json()) as AiAnalyticsApiResponse;
    return { kind: "ok", data };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      return { kind: "aborted" };
    }
    const message =
      error instanceof Error
        ? error.message
        : "Network error while checking AI brief status.";
    return { kind: "error", error: { status: 0, message } };
  }
}

function renderTrendIcon(direction: "up" | "down" | "flat" | "insufficient_data") {
  if (direction === "up") {
    return <ArrowUpRight className="h-4 w-4 text-semanticExpense" aria-hidden="true" />;
  }
  if (direction === "down") {
    return <ArrowDownRight className="h-4 w-4 text-semanticIncome" aria-hidden="true" />;
  }
  return <Minus className="h-4 w-4 text-textSecondary" aria-hidden="true" />;
}

export function AiFinancialInsightsCard({
  isMasked,
  onOpenImportExcel,
}: AiFinancialInsightsCardProps) {
  const [statusData, setStatusData] = useState<AiAnalyticsApiResponse | null>(null);
  const [isInitialLoading, setIsInitialLoading] = useState<boolean>(true);
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [errorState, setErrorState] = useState<ApiErrorState | null>(null);

  const applyStatusResult = useCallback(
    (result: StatusFetchResult, preserveError = false) => {
      if (result.kind === "aborted") {
        return;
      }
      if (result.kind === "ok") {
        setStatusData(result.data);
        if (!preserveError) {
          setErrorState(null);
        }
      } else if (!preserveError) {
        setErrorState(result.error);
      }
      setIsInitialLoading(false);
    },
    []
  );

  const loadStatus = useCallback(async () => {
    setIsInitialLoading(true);
    setErrorState(null);
    const result = await requestAiAnalyticsStatus();
    applyStatusResult(result);
  }, [applyStatusResult]);

  useEffect(() => {
    const controller = new AbortController();
    void requestAiAnalyticsStatus(controller.signal).then((result) => {
      applyStatusResult(result);
    });
    return () => {
      controller.abort();
    };
  }, [applyStatusResult]);

  const handleGenerate = useCallback(async () => {
    if (isGenerating) {
      return;
    }
    setIsGenerating(true);
    setErrorState(null);

    try {
      const response = await fetch("/api/analytics/ai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });

      if (!response.ok) {
        const parsedError = await parseErrorResponse(
          response,
          `Failed to generate AI spending brief (HTTP ${response.status}).`
        );
        setErrorState(parsedError);
        if (parsedError.code === "DAILY_QUOTA_EXCEEDED") {
          void requestAiAnalyticsStatus().then((result) => {
            applyStatusResult(result, true);
          });
        }
        return;
      }

      const payload = (await response.json()) as AiAnalyticsApiResponse;
      setStatusData(payload);
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Network error while generating AI spending brief.";
      setErrorState({ status: 0, message });
    } finally {
      setIsGenerating(false);
    }
  }, [applyStatusResult, isGenerating]);

  const configured = statusData?.configured ?? false;
  const canGenerateToday = statusData?.canGenerateToday ?? false;
  const usedToday = statusData?.usedToday ?? 0;
  const latestReport = statusData?.latestReport ?? null;
  const isButtonDisabled =
    isInitialLoading || !configured || !canGenerateToday || isGenerating;

  const quotaLabel =
    usedToday >= 1 || (statusData !== null && !canGenerateToday && configured)
      ? "Daily Quota: 1/1 Used (Resets 00:00 WIB)"
      : "Daily Quota: 0/1 Used";

  const isDailyQuotaError = errorState?.code === "DAILY_QUOTA_EXCEEDED";
  const errorHeading = isDailyQuotaError
    ? "Daily Brief Quota Reached"
    : errorState?.code === "PROVIDER_RATE_LIMITED"
      ? "Gemini Provider Rate Limit"
      : "Unable to Complete AI Spending Brief";

  return (
    <section
      aria-label="AI Spending and Indonesia Macro Brief"
      className="w-full min-w-0 rounded-2xl border border-borderSubtle bg-surface p-5 sm:p-6"
    >
      {/* Header Bar */}
      <div className="flex flex-col gap-3 border-b border-borderSubtle pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <BarChart3
              className="h-5 w-5 shrink-0 text-accentPrimary"
              aria-hidden="true"
            />
            <h2 className="text-base font-bold text-textPrimary sm:text-lg">
              AI Spending &amp; Indonesia Macro Brief
            </h2>
          </div>
          <p className="mt-1 text-xs text-textSecondary sm:text-sm">
            Monthly spending, MoM/YoY benchmarks, next-month forecast, and BPS/BI context
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {statusData !== null && (
            <span
              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold tabular-nums ${
                usedToday >= 1
                  ? "border-borderSubtle bg-elevated text-textSecondary"
                  : "border-accentPrimary/25 bg-accentPrimary/10 text-accentPrimary"
              }`}
            >
              <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{quotaLabel}</span>
            </span>
          )}

          <button
            type="button"
            onClick={handleGenerate}
            disabled={isButtonDisabled}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-accentPrimary px-4 py-2.5 text-sm font-semibold text-white transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isGenerating ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Generating Brief...</span>
              </>
            ) : !canGenerateToday && usedToday >= 1 ? (
              <span>Daily Limit Reached</span>
            ) : (
              <>
                <TrendingUp className="h-4 w-4" aria-hidden="true" />
                <span>Generate Daily Brief</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Error Banner */}
      {errorState && (
        <div
          role="alert"
          className="mt-4 flex flex-col gap-3 rounded-xl border border-semanticExpense/35 bg-semanticExpense/10 p-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex min-w-0 items-start gap-2.5">
            <AlertCircle
              className="mt-0.5 h-5 w-5 shrink-0 text-semanticExpense"
              aria-hidden="true"
            />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-textPrimary">
                {errorHeading}
              </p>
              <p className="mt-0.5 break-words text-xs text-textSecondary sm:text-sm">
                {errorState.message}
              </p>
            </div>
          </div>

          {!isDailyQuotaError && (
            <button
              type="button"
              onClick={statusData === null ? () => void loadStatus() : handleGenerate}
              className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-xl border border-borderSubtle bg-surface px-4 py-2 text-xs font-semibold text-textPrimary transition hover:bg-elevated"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              <span>Retry</span>
            </button>
          )}
        </div>
      )}

      {/* Initial Loading State */}
      {isInitialLoading && (
        <div
          role="status"
          aria-label="Loading daily AI brief status and spending quota"
          className="mt-5 space-y-4"
        >
          <div className="flex items-center gap-2.5 text-sm font-medium text-textSecondary">
            <Loader2 className="h-4 w-4 animate-spin text-accentPrimary" aria-hidden="true" />
            <span>Loading daily AI brief status, quota, and latest Indonesia macro report...</span>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {Array.from({ length: 4 }).map((_, idx) => (
              <div
                key={idx}
                className="h-24 animate-pulse rounded-xl border border-borderSubtle bg-elevated p-4"
              />
            ))}
          </div>
        </div>
      )}

      {/* Generating Progress State */}
      {!isInitialLoading && isGenerating && (
        <div
          role="status"
          aria-live="polite"
          className="mt-5 rounded-xl border border-accentPrimary/30 bg-elevated p-4 sm:p-5"
        >
          <div className="flex items-start gap-3">
            <Loader2
              className="mt-0.5 h-5 w-5 shrink-0 animate-spin text-accentPrimary"
              aria-hidden="true"
            />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-textPrimary">
                Generating your daily spending and Indonesia macro brief
              </p>
              <p className="mt-1 text-xs text-textSecondary sm:text-sm">
                Step 1: Aggregating verified ledger history (MoM/YoY). Step 2: Grounding latest BPS IHK inflation, food inflation, BI-Rate, and USD/IDR. Step 3: Calculating next-month forecast and prioritized actions.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Not Configured State */}
      {!isInitialLoading && statusData !== null && !configured && (
        <div className="mt-5 rounded-xl border border-borderSubtle bg-elevated p-5">
          <div className="flex items-start gap-3">
            <AlertTriangle
              className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400"
              aria-hidden="true"
            />
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-textPrimary">
                Gemini API Key Required
              </h3>
              <p className="mt-1 text-xs text-textSecondary sm:text-sm">
                Server-side AI brief generation is currently disabled. Add{" "}
                <code className="rounded bg-surface px-1.5 py-0.5 font-mono text-xs font-semibold text-textPrimary">
                  GEMINI_API_KEY
                </code>{" "}
                to your{" "}
                <code className="rounded bg-surface px-1.5 py-0.5 font-mono text-xs font-semibold text-textPrimary">
                  .env
                </code>{" "}
                file and restart the server to enable daily spending and Indonesia macro analysis.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Empty / Ready State */}
      {!isInitialLoading &&
        !isGenerating &&
        statusData !== null &&
        configured &&
        latestReport === null && (
          <div className="mt-5 rounded-xl border border-dashed border-borderSubtle bg-elevated p-5 sm:p-6">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              <div className="min-w-0 max-w-2xl">
                <h3 className="text-sm font-bold text-textPrimary sm:text-base">
                  Ready for today&apos;s financial and Indonesia macro brief
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-textSecondary sm:text-sm">
                  Your 1 daily brief computes exact monthly spending, budget utilization, MoM and YoY benchmarks, a next-month forecast range, and prioritized savings actions grounded against current BPS IHK inflation, food inflation, BI-Rate, and USD/IDR.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={handleGenerate}
                  disabled={!canGenerateToday}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-accentPrimary px-4 py-2.5 text-sm font-semibold text-white transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <TrendingUp className="h-4 w-4" aria-hidden="true" />
                  <span>Generate Daily Brief</span>
                </button>
                <button
                  type="button"
                  onClick={onOpenImportExcel}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-borderSubtle bg-surface px-4 py-2.5 text-sm font-semibold text-textPrimary transition hover:bg-canvas"
                >
                  <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
                  <span>Import Excel Data</span>
                </button>
              </div>
            </div>
          </div>
        )}

      {/* Populated Report State */}
      {!isInitialLoading && latestReport !== null && (
        <div className="mt-5 space-y-5">
          {/* Executive Summary Strip */}
          {(() => {
            const healthMeta =
              HEALTH_BADGE_MAP[latestReport.analysis.spendingHealthStatus] ??
              HEALTH_BADGE_MAP.watch;
            const HealthIcon = healthMeta.icon;
            return (
              <div className="rounded-xl border border-borderSubtle bg-elevated p-4 sm:p-5">
                <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-bold ${healthMeta.className}`}
                    >
                      <HealthIcon className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Health: {healthMeta.label}</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-xs text-textSecondary">
                      <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Ref Month: {latestReport.metrics.referenceMonthLabel}</span>
                    </span>
                    {latestReport.metrics.comparisonMode === "month_to_date" &&
                      latestReport.metrics.elapsedDays != null && (
                        <span className="rounded-md border border-accentPrimary/25 bg-accentPrimary/10 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-accentPrimary">
                          MTD Day {latestReport.metrics.elapsedDays}
                        </span>
                      )}
                  </div>

                  <div className="flex flex-wrap items-center gap-3 text-xs text-textSecondary">
                    <span className="tabular-nums">
                      Generated {formatReportTimestampWib(latestReport.createdAt)}
                    </span>
                    <span className="rounded-md border border-borderSubtle bg-surface px-2 py-0.5 font-mono text-[11px] text-textSecondary">
                      {latestReport.modelUsed}
                    </span>
                  </div>
                </div>

                <p className="mt-3 text-sm font-semibold leading-relaxed text-textPrimary">
                  {isMasked
                    ? "Hidden while privacy mode is active."
                    : latestReport.analysis.executiveSummary}
                </p>
                <p className="mt-1.5 text-xs leading-relaxed text-textSecondary sm:text-sm">
                  {isMasked
                    ? "Personal spending narrative is hidden while privacy mode is active."
                    : latestReport.analysis.monthlySpendingInsight}
                </p>
              </div>
            );
          })()}

          {/* 4-Column Metric Row */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {/* 1. Monthly Spending + Budget % */}
            <article className="flex min-w-0 flex-col justify-between rounded-xl border border-borderSubtle bg-elevated p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-textSecondary">
                  Monthly Spending
                </span>
                <span className="rounded-md bg-surface px-2 py-0.5 text-[11px] font-bold tabular-nums text-textPrimary">
                  {isMasked
                    ? "•••% of budget"
                    : `${latestReport.metrics.budgetUtilizationPct.toFixed(1)}% of budget`}
                </span>
              </div>
              <p className="mt-2.5 text-xl font-extrabold tabular-nums text-textPrimary">
                {formatMaskedIdr(
                  latestReport.metrics.currentMonthExpenseIdr,
                  isMasked
                )}
              </p>
              <p className="mt-2 text-xs text-textSecondary tabular-nums">
                Budget limit:{" "}
                {formatMaskedIdr(
                  latestReport.metrics.monthlyBudgetLimitIdr,
                  isMasked
                )}
              </p>
            </article>

            {/* 2. MoM Trend */}
            <article className="flex min-w-0 flex-col justify-between rounded-xl border border-borderSubtle bg-elevated p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-textSecondary">
                  MoM Trend
                </span>
                {renderTrendIcon(latestReport.analysis.momAnalysis.direction)}
              </div>
              <p className="mt-2.5 text-xl font-extrabold tabular-nums text-textPrimary">
                {isMasked
                  ? "•••%"
                  : latestReport.metrics.momExpenseChangePct !== null
                    ? formatSignedPct(latestReport.metrics.momExpenseChangePct)
                    : "Insufficient data"}
              </p>
              <p className="mt-2 text-xs text-textSecondary">
                {latestReport.metrics.momExpenseDiffIdr !== null ? (
                  <span className="tabular-nums font-semibold text-textPrimary">
                    {formatMaskedSignedIdr(
                      latestReport.metrics.momExpenseDiffIdr,
                      isMasked
                    )}{" "}
                  </span>
                ) : null}
                <span>
                  {isMasked
                    ? "Hidden while privacy mode is active."
                    : latestReport.analysis.momAnalysis.headline}
                </span>
              </p>
            </article>

            {/* 3. YoY Trend */}
            <article className="flex min-w-0 flex-col justify-between rounded-xl border border-borderSubtle bg-elevated p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-textSecondary">
                  YoY Trend
                </span>
                {renderTrendIcon(latestReport.analysis.yoyAnalysis.direction)}
              </div>
              {latestReport.metrics.hasYoYHistory &&
              latestReport.metrics.yoyExpenseChangePct !== null ? (
                <>
                  <p className="mt-2.5 text-xl font-extrabold tabular-nums text-textPrimary">
                    {isMasked
                      ? "•••%"
                      : formatSignedPct(latestReport.metrics.yoyExpenseChangePct)}
                  </p>
                  <p className="mt-2 text-xs text-textSecondary">
                    {latestReport.metrics.yoyExpenseDiffIdr !== null ? (
                      <span className="tabular-nums font-semibold text-textPrimary">
                        {formatMaskedSignedIdr(
                          latestReport.metrics.yoyExpenseDiffIdr,
                          isMasked
                        )}{" "}
                      </span>
                    ) : null}
                    <span>
                      {isMasked
                        ? "Hidden while privacy mode is active."
                        : latestReport.analysis.yoyAnalysis.headline}
                    </span>
                  </p>
                </>
              ) : (
                <>
                  <p className="mt-2.5 text-base font-bold text-textPrimary">
                    Need 12-month history
                  </p>
                  <p className="mt-2 text-xs text-textSecondary">
                    {isMasked
                      ? "Hidden while privacy mode is active."
                      : latestReport.analysis.yoyAnalysis.headline}
                  </p>
                </>
              )}
            </article>

            {/* 4. Next-Month Forecast */}
            <article className="flex min-w-0 flex-col justify-between rounded-xl border border-borderSubtle bg-elevated p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-textSecondary">
                  Next-Month Forecast
                </span>
                {(() => {
                  const confMeta =
                    CONFIDENCE_LABEL_MAP[
                      latestReport.analysis.nextMonthPrediction.confidence
                    ] ?? CONFIDENCE_LABEL_MAP.medium;
                  return (
                    <span
                      className={`rounded-md border px-2 py-0.5 text-[11px] font-bold ${confMeta.className}`}
                    >
                      {confMeta.label}
                    </span>
                  );
                })()}
              </div>
              <p className="mt-2.5 text-xl font-extrabold tabular-nums text-textPrimary">
                {formatMaskedIdr(
                  latestReport.analysis.nextMonthPrediction.projectedExpenseIdr,
                  isMasked
                )}
              </p>
              <p className="mt-2 text-xs text-textSecondary tabular-nums">
                Range:{" "}
                {formatMaskedCompactIdr(
                  latestReport.analysis.nextMonthPrediction.projectedRangeLowIdr,
                  isMasked
                )}{" "}
                to{" "}
                {formatMaskedCompactIdr(
                  latestReport.analysis.nextMonthPrediction.projectedRangeHighIdr,
                  isMasked
                )}
              </p>
            </article>
          </div>

          {/* 2-Column Deep Analysis */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {/* Left (5 cols): Indonesia Inflation & Macro Context */}
            <article className="flex min-w-0 flex-col justify-between rounded-xl border border-borderSubtle bg-elevated p-4 sm:p-5 lg:col-span-5">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Landmark
                      className="h-4 w-4 shrink-0 text-accentPrimary"
                      aria-hidden="true"
                    />
                    <h3 className="text-sm font-bold text-textPrimary">
                      Indonesia Inflation &amp; Macro Context
                    </h3>
                  </div>
                  <span className="text-[11px] font-medium text-textSecondary">
                    As of {latestReport.macroContext.asOfDate}
                  </span>
                </div>

                {(() => {
                  const verdictMeta =
                    INFLATION_VERDICT_MAP[
                      latestReport.analysis.inflationComparison
                        .personalVsIndonesiaVerdict
                    ] ?? INFLATION_VERDICT_MAP.insufficient_data;
                  return (
                    <div className="mt-3">
                      <span
                        className={`inline-flex items-center rounded-lg border px-2.5 py-1 text-xs font-bold ${verdictMeta.className}`}
                      >
                        {verdictMeta.label}
                      </span>
                    </div>
                  );
                })()}

                {/* Macro Indicators Grid */}
                <div className="mt-4 grid grid-cols-2 gap-2.5">
                  <div className="rounded-lg border border-borderSubtle bg-surface p-3">
                    <span className="block text-[11px] font-medium text-textSecondary">
                      BPS IHK (YoY)
                    </span>
                    <span className="mt-1 block text-sm font-extrabold tabular-nums text-textPrimary">
                      {formatMacroPct(
                        latestReport.macroContext.headlineInflationYoYPct
                      )}
                    </span>
                  </div>
                  <div className="rounded-lg border border-borderSubtle bg-surface p-3">
                    <span className="block text-[11px] font-medium text-textSecondary">
                      BPS IHK (MoM)
                    </span>
                    <span className="mt-1 block text-sm font-extrabold tabular-nums text-textPrimary">
                      {formatMacroPct(
                        latestReport.macroContext.headlineInflationMoMPct
                      )}
                    </span>
                  </div>
                  <div className="rounded-lg border border-borderSubtle bg-surface p-3">
                    <span className="block text-[11px] font-medium text-textSecondary">
                      Food Inflation (YoY)
                    </span>
                    <span className="mt-1 block text-sm font-extrabold tabular-nums text-textPrimary">
                      {formatMacroPct(
                        latestReport.macroContext.foodInflationYoYPct
                      )}
                    </span>
                  </div>
                  <div className="rounded-lg border border-borderSubtle bg-surface p-3">
                    <span className="block text-[11px] font-medium text-textSecondary">
                      BI-Rate
                    </span>
                    <span className="mt-1 block text-sm font-extrabold tabular-nums text-textPrimary">
                      {formatMacroPct(latestReport.macroContext.biRatePct)}
                    </span>
                  </div>
                  <div className="col-span-2 rounded-lg border border-borderSubtle bg-surface p-3">
                    <span className="block text-[11px] font-medium text-textSecondary">
                      USD / IDR Reference
                    </span>
                    <span className="mt-1 block text-sm font-extrabold tabular-nums text-textPrimary">
                      {latestReport.macroContext.usdIdrRate !== null
                        ? formatIdr(latestReport.macroContext.usdIdrRate)
                        : "N/A"}
                    </span>
                  </div>
                </div>

                {/* Comparison Summary & Purchasing Power Impact */}
                <div className="mt-4 space-y-2.5 text-xs leading-relaxed text-textSecondary sm:text-sm">
                  <p className="text-textPrimary">
                    {isMasked
                      ? "Personal inflation comparison summary is hidden while privacy mode is active."
                      : latestReport.analysis.inflationComparison.summary}
                  </p>
                  <p>
                    <strong className="font-semibold text-textPrimary">
                      Purchasing power impact:{" "}
                    </strong>
                    {isMasked
                      ? "Hidden while privacy mode is active."
                      : latestReport.analysis.inflationComparison
                          .purchasingPowerImpact}
                  </p>
                  <p>{latestReport.macroContext.economicSummary}</p>
                </div>
              </div>

              {/* Verifiable Grounding Sources */}
              <div className="mt-4 border-t border-borderSubtle pt-3.5">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-textPrimary">
                  <Globe className="h-3.5 w-3.5 text-accentPrimary" aria-hidden="true" />
                  <span>Grounding Sources</span>
                </div>
                {(() => {
                  const safeSources = latestReport.macroContext.sources.filter(
                    (src) => isSafeExternalUrl(src.uri)
                  );
                  if (safeSources.length === 0) {
                    return (
                      <p className="mt-1.5 text-xs text-textSecondary">
                        No external macro sources attached.
                      </p>
                    );
                  }
                  return (
                    <ul className="mt-2 space-y-1">
                      {safeSources.map((src, idx) => (
                        <li key={`${src.uri}-${idx}`} className="min-w-0">
                          <a
                            href={src.uri}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-[44px] w-full items-center justify-between gap-2 rounded-lg border border-borderSubtle bg-surface px-3 py-2 text-xs font-medium text-accentPrimary transition hover:bg-canvas"
                          >
                            <span className="min-w-0 truncate">
                              {src.title || src.uri}
                            </span>
                            <ExternalLink
                              className="h-3.5 w-3.5 shrink-0"
                              aria-hidden="true"
                            />
                          </a>
                        </li>
                      ))}
                    </ul>
                  );
                })()}
              </div>
            </article>

            {/* Right (7 cols): Forecast Rationale + Risk Drivers + Prioritized Suggestions */}
            <div className="flex min-w-0 flex-col gap-5 lg:col-span-7">
              {/* Forecast Rationale & Risk Drivers */}
              <article className="rounded-xl border border-borderSubtle bg-elevated p-4 sm:p-5">
                <h3 className="text-sm font-bold text-textPrimary">
                  Forecast Rationale &amp; Risk Drivers
                </h3>
                <p className="mt-2 text-xs leading-relaxed text-textSecondary sm:text-sm">
                  {isMasked
                    ? "Forecast rationale is hidden while privacy mode is active."
                    : latestReport.analysis.nextMonthPrediction.rationale}
                </p>
                {latestReport.analysis.nextMonthPrediction.riskDrivers.length >
                  0 && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {isMasked ? (
                      <span className="rounded-lg border border-borderSubtle bg-surface px-2.5 py-1 text-xs font-medium text-textSecondary">
                        {latestReport.analysis.nextMonthPrediction.riskDrivers.length}{" "}
                        risk drivers hidden in privacy mode
                      </span>
                    ) : (
                      latestReport.analysis.nextMonthPrediction.riskDrivers.map(
                        (driver, idx) => (
                          <span
                            key={`${driver}-${idx}`}
                            className="rounded-lg border border-borderSubtle bg-surface px-2.5 py-1 text-xs font-medium text-textPrimary"
                          >
                            {driver}
                          </span>
                        )
                      )
                    )}
                  </div>
                )}
              </article>

              {/* Prioritized Suggestions */}
              <article className="flex-1 rounded-xl border border-borderSubtle bg-elevated p-4 sm:p-5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-textPrimary">
                    Prioritized Optimization Actions
                  </h3>
                  <span className="text-xs font-medium tabular-nums text-textSecondary">
                    {latestReport.analysis.suggestions.length} recommendations
                  </span>
                </div>

                {latestReport.analysis.suggestions.length === 0 ? (
                  <p className="mt-3 text-xs text-textSecondary">
                    No category-specific cost adjustments triggered for this cycle.
                  </p>
                ) : (
                  <div className="mt-3 space-y-3">
                    {latestReport.analysis.suggestions.map((suggestion, idx) => {
                      const priorityMeta =
                        PRIORITY_BADGE_MAP[suggestion.priority] ??
                        PRIORITY_BADGE_MAP.medium;
                      return (
                        <div
                          key={`${suggestion.title}-${idx}`}
                          className="rounded-xl border border-borderSubtle bg-surface p-3.5 sm:p-4"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`rounded-md border px-2 py-0.5 text-[11px] font-bold ${priorityMeta.className}`}
                              >
                                {priorityMeta.label}
                              </span>
                              <span className="rounded-md bg-elevated px-2 py-0.5 text-[11px] font-semibold text-textSecondary">
                                {suggestion.category}
                              </span>
                            </div>

                            {suggestion.estimatedMonthlySavingsIdr !== null && (
                              <span className="text-xs font-bold tabular-nums text-semanticIncome">
                                Est. savings:{" "}
                                {formatMaskedIdr(
                                  suggestion.estimatedMonthlySavingsIdr,
                                  isMasked
                                )}
                                /mo
                              </span>
                            )}
                          </div>

                          <h4 className="mt-2 text-sm font-bold text-textPrimary">
                            {isMasked
                              ? "Recommendation hidden in privacy mode"
                              : suggestion.title}
                          </h4>
                          <p className="mt-1 text-xs leading-relaxed text-textSecondary sm:text-sm">
                            {isMasked
                              ? "Action details are hidden while privacy mode is active."
                              : suggestion.action}
                          </p>
                          <p className="mt-1.5 text-xs text-textSecondary">
                            <strong className="font-semibold text-textPrimary">
                              Macro context:{" "}
                            </strong>
                            {isMasked
                              ? "Hidden while privacy mode is active."
                              : suggestion.macroReason}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}
              </article>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
