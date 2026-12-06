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
  AiFinancialAnalysis,
  DeterministicFinancialMetrics,
  IndonesiaMacroContext,
} from "@/lib/ai-analytics-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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

export async function GET(request: NextRequest) {
  const session = await requireAuthSession(request);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const reportDateKeyWib = getWibDateKey();
  const nextAvailableAtIso = getNextWibMidnightIso();
  const configured = isGeminiConfigured();

  try {
    const [todayReport, latestReport] = await Promise.all([
      prisma.aiAnalyticsReport.findUnique({
        where: {
          userId_reportDateKey: {
            userId: session.userId,
            reportDateKey: reportDateKeyWib,
          },
        },
        select: { id: true },
      }),
      prisma.aiAnalyticsReport.findFirst({
        where: { userId: session.userId },
        orderBy: { createdAt: "desc" },
      }),
    ]);

    const usedToday = todayReport ? 1 : 0;
    const payload: AiAnalyticsApiResponse = {
      configured,
      canGenerateToday: configured && usedToday === 0,
      dailyLimit: 1,
      usedToday,
      reportDateKeyWib,
      nextAvailableAtIso,
      latestReport: latestReport ? mapReportRecord(latestReport) : null,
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
        return NextResponse.json(
          {
            error:
              "AiAnalyticsReport table does not exist yet. Run `bunx prisma db push` to sync the database schema.",
          },
          { status: 503 }
        );
      }
    }

    console.error("[API GET /api/analytics/ai] Unexpected error:", {
      userId: session.userId,
      error,
    });
    return NextResponse.json(
      { error: "Failed to load AI analytics status." },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  const session = await requireAuthSession(request);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!isGeminiConfigured()) {
    return NextResponse.json(
      {
        error:
          "GEMINI_API_KEY is not configured on the server. Add it to .env and restart.",
      },
      { status: 503 }
    );
  }

  const reportDateKeyWib = getWibDateKey();
  const nextAvailableAtIso = getNextWibMidnightIso();

  try {
    const existingToday = await prisma.aiAnalyticsReport.findUnique({
      where: {
        userId_reportDateKey: {
          userId: session.userId,
          reportDateKey: reportDateKeyWib,
        },
      },
      select: { id: true },
    });

    if (existingToday) {
      return NextResponse.json(
        {
          error:
            "Daily AI brief limit (1/day) already used today. Next brief unlocks at 00:00 WIB.",
          reportDateKeyWib,
          nextAvailableAtIso,
        },
        { status: 429 }
      );
    }

    const metrics = await buildDeterministicFinancialMetrics();
    if (metrics.monthlySeries.length === 0) {
      return NextResponse.json(
        {
          error:
            "No ledger transactions found. Import an Excel statement before generating an AI financial brief.",
        },
        { status: 400 }
      );
    }

    const { modelUsed, macroContext, analysis } =
      await generateFinancialInsights(metrics);

    const created = await prisma.aiAnalyticsReport.create({
      data: {
        userId: session.userId,
        reportDateKey: reportDateKeyWib,
        modelUsed,
        metricsJson: metrics as unknown as Prisma.InputJsonValue,
        macroContextJson: macroContext as unknown as Prisma.InputJsonValue,
        analysisJson: analysis as unknown as Prisma.InputJsonValue,
      },
    });

    const payload: AiAnalyticsApiResponse = {
      configured: true,
      canGenerateToday: false,
      dailyLimit: 1,
      usedToday: 1,
      reportDateKeyWib,
      nextAvailableAtIso,
      latestReport: mapReportRecord(created),
    };

    return NextResponse.json(payload, { status: 201 });
  } catch (error: unknown) {
    if (error instanceof GeminiAnalyticsError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status }
      );
    }

    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      console.error("[API POST /api/analytics/ai] Prisma error:", {
        code: error.code,
        userId: session.userId,
        reportDateKeyWib,
        message: error.message,
      });
      if (error.code === "P2002") {
        return NextResponse.json(
          {
            error:
              "Daily AI brief limit (1/day) already used today. Next brief unlocks at 00:00 WIB.",
            reportDateKeyWib,
            nextAvailableAtIso,
          },
          { status: 429 }
        );
      }
      if (error.code === "P2021") {
        return NextResponse.json(
          {
            error:
              "AiAnalyticsReport table does not exist yet. Run `bunx prisma db push` to sync the database schema.",
          },
          { status: 503 }
        );
      }
    }

    console.error("[API POST /api/analytics/ai] Unexpected error:", {
      userId: session.userId,
      reportDateKeyWib,
      error,
    });
    return NextResponse.json(
      { error: "Failed to generate AI financial brief." },
      { status: 500 }
    );
  }
}
