import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { requireAuthSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { buildDeterministicFinancialMetrics } from "@/lib/financial-context";
import {
  GeminiAnalyticsError,
  generateFinancialInsights,
  isGeminiConfigured,
} from "@/lib/gemini-analytics";
import { getNextWibMidnightIso, getWibDateKey } from "@/lib/mcp-auth";
import type {
  AiAnalyticsApiResponse,
  AiAnalyticsErrorCode,
  AiFinancialAnalysis,
  DeterministicFinancialMetrics,
  IndonesiaMacroContext,
} from "@/lib/ai-analytics-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PENDING_MODEL_MARKER = "__PENDING__";
const PENDING_STALE_MS = 5 * 60 * 1000;

function mapReportRecord(record: {
  id: string;
  reportDateKey: string;
  modelUsed: string;
  createdAt: Date;
  metricsJson: Prisma.JsonValue;
  macroContextJson: Prisma.JsonValue;
  analysisJson: Prisma.JsonValue;
}): AiAnalyticsApiResponse["latestReport"] {
  return {
    id: record.id,
    reportDateKey: record.reportDateKey,
    modelUsed: record.modelUsed,
    createdAt: record.createdAt.toISOString(),
    metrics: record.metricsJson as unknown as DeterministicFinancialMetrics,
    macroContext: record.macroContextJson as unknown as IndonesiaMacroContext,
    analysis: record.analysisJson as unknown as AiFinancialAnalysis,
  };
}

function errorResponse(
  status: number,
  error: string,
  code: AiAnalyticsErrorCode,
  extra?: Record<string, unknown>
) {
  return NextResponse.json({ error, code, ...extra }, { status });
}

export async function GET(request: NextRequest) {
  const session = await requireAuthSession(request);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const reportDateKeyWib = getWibDateKey();
  const nextAvailableAtIso = getNextWibMidnightIso();
  const configured = isGeminiConfigured();

  try {
    const [todayReport, latestCompletedReport] = await prisma.$transaction(
      async (tx) => {
        return Promise.all([
          tx.aiAnalyticsReport.findUnique({
            where: {
              userId_reportDateKey: {
                userId: session.userId,
                reportDateKey: reportDateKeyWib,
              },
            },
            select: { id: true, modelUsed: true, createdAt: true },
          }),
          tx.aiAnalyticsReport.findFirst({
            where: {
              userId: session.userId,
              modelUsed: { not: PENDING_MODEL_MARKER },
            },
            orderBy: { createdAt: "desc" },
          }),
        ]);
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead }
    );

    const isActiveTodayRecord =
      todayReport !== null &&
      (todayReport.modelUsed !== PENDING_MODEL_MARKER ||
        Date.now() - todayReport.createdAt.getTime() < PENDING_STALE_MS);

    const usedToday = isActiveTodayRecord ? 1 : 0;
    const payload: AiAnalyticsApiResponse = {
      configured,
      canGenerateToday: configured && usedToday === 0,
      dailyLimit: 1,
      usedToday,
      reportDateKeyWib,
      nextAvailableAtIso,
      latestReport: latestCompletedReport
        ? mapReportRecord(latestCompletedReport)
        : null,
    };

    return NextResponse.json(payload, { status: 200 });
  } catch (error: unknown) {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      console.error("[API GET /api/analytics/ai] Prisma error:", {
        code: error.code,
        userId: session.userId,
        message: error.message,
      });
      if (error.code === "P2021") {
        return errorResponse(
          503,
          "AiAnalyticsReport table does not exist yet. Run `bunx prisma migrate deploy` (or `bunx prisma db push`) to sync the database schema.",
          "SCHEMA_NOT_MIGRATED"
        );
      }
    }

    console.error("[API GET /api/analytics/ai] Unexpected error:", {
      userId: session.userId,
      error,
    });
    return errorResponse(
      500,
      "Failed to load AI analytics status.",
      "INTERNAL_ERROR"
    );
  }
}

export async function POST(request: NextRequest) {
  const session = await requireAuthSession(request);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!isGeminiConfigured()) {
    return errorResponse(
      503,
      "GEMINI_API_KEY is not configured on the server. Add it to .env and restart.",
      "UNCONFIGURED"
    );
  }

  const reportDateKeyWib = getWibDateKey();
  const nextAvailableAtIso = getNextWibMidnightIso();

  try {
    await prisma.aiAnalyticsReport.deleteMany({
      where: {
        userId: session.userId,
        reportDateKey: reportDateKeyWib,
        modelUsed: PENDING_MODEL_MARKER,
        createdAt: { lt: new Date(Date.now() - PENDING_STALE_MS) },
      },
    });

    const metrics = await buildDeterministicFinancialMetrics();
    if (metrics.monthlySeries.length === 0) {
      return errorResponse(
        400,
        "No ledger transactions found. Import an Excel statement before generating an AI financial brief.",
        "EMPTY_LEDGER"
      );
    }

    const reserved = await prisma.aiAnalyticsReport.create({
      data: {
        userId: session.userId,
        reportDateKey: reportDateKeyWib,
        modelUsed: PENDING_MODEL_MARKER,
        metricsJson: {},
        macroContextJson: {},
        analysisJson: {},
      },
      select: { id: true },
    });

    let updated;
    try {
      const { modelUsed, macroContext, analysis } =
        await generateFinancialInsights(metrics);

      updated = await prisma.aiAnalyticsReport.update({
        where: { id: reserved.id },
        data: {
          modelUsed,
          metricsJson: metrics as unknown as Prisma.InputJsonValue,
          macroContextJson: macroContext as unknown as Prisma.InputJsonValue,
          analysisJson: analysis as unknown as Prisma.InputJsonValue,
        },
      });
    } catch (innerError: unknown) {
      await prisma.aiAnalyticsReport
        .deleteMany({
          where: {
            id: reserved.id,
            modelUsed: PENDING_MODEL_MARKER,
          },
        })
        .catch((cleanupError: unknown) => {
          console.error(
            "[API POST /api/analytics/ai] Failed to release pending slot:",
            {
              reservedId: reserved.id,
              userId: session.userId,
              cleanupError,
            }
          );
        });
      throw innerError;
    }

    const payload: AiAnalyticsApiResponse = {
      configured: true,
      canGenerateToday: false,
      dailyLimit: 1,
      usedToday: 1,
      reportDateKeyWib,
      nextAvailableAtIso,
      latestReport: mapReportRecord(updated),
    };

    return NextResponse.json(payload, { status: 201 });
  } catch (error: unknown) {
    if (error instanceof GeminiAnalyticsError) {
      const responseCode: AiAnalyticsErrorCode =
        error.code === "PROVIDER_RATE_LIMITED"
          ? "PROVIDER_RATE_LIMITED"
          : error.code === "UNCONFIGURED"
            ? "UNCONFIGURED"
            : "INTERNAL_ERROR";
      return errorResponse(error.status, error.message, responseCode);
    }

    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      console.error("[API POST /api/analytics/ai] Prisma error:", {
        code: error.code,
        userId: session.userId,
        reportDateKeyWib,
        message: error.message,
      });
      if (error.code === "P2002") {
        return errorResponse(
          429,
          "Daily AI brief limit (1/day) already used today. Next brief unlocks at 00:00 WIB.",
          "DAILY_QUOTA_EXCEEDED",
          { reportDateKeyWib, nextAvailableAtIso }
        );
      }
      if (error.code === "P2021") {
        return errorResponse(
          503,
          "AiAnalyticsReport table does not exist yet. Run `bunx prisma migrate deploy` (or `bunx prisma db push`) to sync the database schema.",
          "SCHEMA_NOT_MIGRATED"
        );
      }
    }

    console.error("[API POST /api/analytics/ai] Unexpected error:", {
      userId: session.userId,
      reportDateKeyWib,
      error,
    });
    return errorResponse(
      500,
      "Failed to generate AI financial brief.",
      "INTERNAL_ERROR"
    );
  }
}
