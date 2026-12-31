import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { requireAuthSession } from "@/lib/auth";
import { prisma, serializeBigInt } from "@/lib/prisma";
import {
  buildManualExternalHash,
  computeCreateWalletAdjustments,
  formatZodValidationErrors,
  manualTransactionInputSchema,
} from "@/lib/transaction-validation";

class WalletNotFoundError extends Error {
  constructor(walletId: string) {
    super(`Wallet not found: ${walletId}`);
    this.name = "WalletNotFoundError";
  }
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const page = Math.max(1, Number.parseInt(searchParams.get("page") ?? "1", 10) || 1);
    const limit = Math.min(
      200,
      Math.max(1, Number.parseInt(searchParams.get("limit") ?? "25", 10) || 25)
    );
    const search = (searchParams.get("search") ?? "").trim();
    const typeParam = searchParams.get("type");
    const walletIdParam = searchParams.get("walletId");
    const walletsParam = searchParams.get("wallets");
    const categoriesParam = searchParams.get("categories");
    const fromParam = searchParams.get("from");
    const toParam = searchParams.get("to");

    const baseWhere: Prisma.TransactionWhereInput = {};

    if (fromParam || toParam) {
      baseWhere.date = {};
      if (fromParam) {
        const fromStr =
          fromParam.length === 10 ? `${fromParam}T00:00:00.000Z` : fromParam;
        const d = new Date(fromStr);
        if (!Number.isNaN(d.getTime())) {
          baseWhere.date.gte = d;
        }
      }
      if (toParam) {
        const toStr =
          toParam.length === 10 ? `${toParam}T23:59:59.999Z` : toParam;
        const d = new Date(toStr);
        if (!Number.isNaN(d.getTime())) {
          baseWhere.date.lte = d;
        }
      }
    }

    if (walletIdParam) {
      baseWhere.walletId = walletIdParam;
    } else if (walletsParam) {
      const ids = walletsParam
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (ids.length > 0) {
        baseWhere.walletId = { in: ids };
      }
    }

    if (categoriesParam) {
      const cats = categoriesParam
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (cats.length > 0) {
        baseWhere.category = { in: cats };
      }
    }

    if (search) {
      baseWhere.OR = [
        { note: { contains: search, mode: "insensitive" } },
        { description: { contains: search, mode: "insensitive" } },
        { category: { contains: search, mode: "insensitive" } },
        { subcategory: { contains: search, mode: "insensitive" } },
        { wallet: { name: { contains: search, mode: "insensitive" } } },
      ];
    }

    const whereWithType: Prisma.TransactionWhereInput = {
      ...baseWhere,
      ...(typeParam === "INCOME" || typeParam === "EXPENSE"
        ? { type: typeParam }
        : {}),
    };

    const skip = (page - 1) * limit;

    const [
      transactions,
      totalFilteredCount,
      countsByType,
      expenseRecordsForKpi,
      highestExpenseRecord,
    ] = await Promise.all([
      prisma.transaction.findMany({
        where: whereWithType,
        include: { wallet: true },
        orderBy: { date: "desc" },
        skip,
        take: limit,
      }),
      prisma.transaction.count({ where: whereWithType }),
      prisma.transaction.groupBy({
        by: ["type"],
        where: baseWhere,
        _count: { _all: true },
      }),
      prisma.transaction.findMany({
        where: { ...baseWhere, type: "EXPENSE" },
        select: { date: true, amountIdr: true },
      }),
      prisma.transaction.findFirst({
        where: { ...baseWhere, type: "EXPENSE" },
        include: { wallet: true },
        orderBy: { amountIdr: "desc" },
      }),
    ]);

    let incomeCount = 0;
    let expenseCount = 0;
    for (const c of countsByType) {
      if (c.type === "INCOME") {
        incomeCount = c._count._all;
      } else if (c.type === "EXPENSE") {
        expenseCount = c._count._all;
      }
    }

    const uniqueExpenseDays = new Set<string>();
    let totalExpenseSum = 0;
    for (const rec of expenseRecordsForKpi) {
      uniqueExpenseDays.add(rec.date.toISOString().slice(0, 10));
      totalExpenseSum += Number(rec.amountIdr);
    }

    const activeSpendingDays = uniqueExpenseDays.size;
    const avgDailyExpense =
      activeSpendingDays > 0 ? Math.round(totalExpenseSum / activeSpendingDays) : 0;

    return NextResponse.json(
      serializeBigInt({
        transactions: transactions.map((t) => ({
          id: t.id,
          externalHash: t.externalHash,
          date: t.date,
          walletId: t.walletId,
          walletName: t.wallet.name,
          walletColor: t.wallet.color,
          walletIcon: t.wallet.icon,
          category: t.category,
          subcategory: t.subcategory,
          note: t.note,
          description: t.description,
          amountIdr: Number(t.amountIdr),
          type: t.type,
          currency: t.currency,
        })),
        pagination: {
          page,
          limit,
          totalCount: totalFilteredCount,
          totalPages: Math.max(1, Math.ceil(totalFilteredCount / limit)),
        },
        counts: {
          all: incomeCount + expenseCount,
          income: incomeCount,
          expense: expenseCount,
        },
        kpi: {
          totalTransactions: totalFilteredCount,
          activeSpendingDays,
          highestSingleExpense: highestExpenseRecord
            ? {
                amountIdr: Number(highestExpenseRecord.amountIdr),
                category: highestExpenseRecord.category,
                subcategory: highestExpenseRecord.subcategory,
                note: highestExpenseRecord.note,
                walletName: highestExpenseRecord.wallet.name,
                date: highestExpenseRecord.date,
              }
            : null,
          avgDailyExpense,
        },
      })
    );
  } catch (error: unknown) {
    console.error("[API GET /api/transactions] Error fetching transactions:", error);
    return NextResponse.json(
      { error: "Failed to load transactions." },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await requireAuthSession(request);
    if (!session) {
      return NextResponse.json(
        { error: "Unauthorized access." },
        { status: 401 }
      );
    }

    const rawBody = await request.json();
    const parsed = manualTransactionInputSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(formatZodValidationErrors(parsed.error), {
        status: 400,
      });
    }

    const data = parsed.data;
    const txDate = new Date(data.date);
    const amountBigInt = BigInt(data.amountIdr);

    const { created, updatedWallet } = await prisma.$transaction(async (tx) => {
      const targetWallet = await tx.wallet.findUnique({
        where: { id: data.walletId },
        select: { id: true },
      });
      if (!targetWallet) {
        throw new WalletNotFoundError(data.walletId);
      }

      const createdTx = await tx.transaction.create({
        data: {
          externalHash: buildManualExternalHash(),
          date: txDate,
          walletId: data.walletId,
          category: data.category,
          subcategory: data.subcategory,
          note: data.note,
          description: data.description,
          amountIdr: amountBigInt,
          type: data.type,
          currency: "IDR",
        },
        include: { wallet: true },
      });

      const [adjustment] = computeCreateWalletAdjustments(
        data.walletId,
        data.type,
        amountBigInt
      );

      const nextWallet = await tx.wallet.update({
        where: { id: adjustment.walletId },
        data: {
          manualBalance:
            adjustment.delta >= BigInt(0)
              ? { increment: adjustment.delta }
              : { decrement: -adjustment.delta },
        },
        select: { manualBalance: true },
      });

      return { created: createdTx, updatedWallet: nextWallet };
    });

    return NextResponse.json(
      serializeBigInt({
        transaction: {
          id: created.id,
          externalHash: created.externalHash,
          date: created.date,
          walletId: created.walletId,
          walletName: created.wallet.name,
          walletColor: created.wallet.color,
          walletIcon: created.wallet.icon,
          category: created.category,
          subcategory: created.subcategory,
          note: created.note,
          description: created.description,
          amountIdr: Number(created.amountIdr),
          type: created.type,
          currency: created.currency,
        },
        updatedWalletBalance: Number(updatedWallet.manualBalance),
      }),
      { status: 201 }
    );
  } catch (error: unknown) {
    if (error instanceof SyntaxError) {
      console.error(
        "[API POST /api/transactions] Malformed JSON payload:",
        error.message
      );
      return NextResponse.json(
        { error: "Invalid JSON payload." },
        { status: 400 }
      );
    }
    if (error instanceof WalletNotFoundError) {
      return NextResponse.json(
        { error: "Selected wallet does not exist." },
        { status: 400 }
      );
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === "P2003") {
        return NextResponse.json(
          { error: "Selected wallet does not exist." },
          { status: 400 }
        );
      }
      if (error.code === "P2002") {
        return NextResponse.json(
          { error: "Duplicate transaction identifier generated. Retry save." },
          { status: 409 }
        );
      }
      console.error(
        "[API POST /api/transactions] Prisma error:",
        error.code,
        error.message
      );
      return NextResponse.json(
        { error: `Database error creating transaction (${error.code}).` },
        { status: 500 }
      );
    }
    console.error("[API POST /api/transactions] Unexpected error:", error);
    return NextResponse.json(
      { error: "Failed to create transaction." },
      { status: 500 }
    );
  }
}

