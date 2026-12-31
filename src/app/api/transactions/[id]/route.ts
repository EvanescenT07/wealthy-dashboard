import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { requireAuthSession } from "@/lib/auth";
import { prisma, serializeBigInt } from "@/lib/prisma";
import {
  computeDeleteWalletAdjustments,
  computeUpdateWalletAdjustments,
  formatZodValidationErrors,
  manualTransactionInputSchema,
  type WalletBalanceAdjustment,
} from "@/lib/transaction-validation";

class TransactionNotFoundError extends Error {
  constructor(transactionId: string) {
    super(`Transaction not found: ${transactionId}`);
    this.name = "TransactionNotFoundError";
  }
}

class WalletNotFoundError extends Error {
  constructor(walletId: string) {
    super(`Wallet not found: ${walletId}`);
    this.name = "WalletNotFoundError";
  }
}

async function applyWalletAdjustments(
  tx: Prisma.TransactionClient,
  adjustments: WalletBalanceAdjustment[]
): Promise<void> {
  for (const adjustment of adjustments) {
    if (adjustment.delta === BigInt(0)) {
      continue;
    }
    await tx.wallet.update({
      where: { id: adjustment.walletId },
      data: {
        manualBalance:
          adjustment.delta > BigInt(0)
            ? { increment: adjustment.delta }
            : { decrement: -adjustment.delta },
      },
    });
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireAuthSession(request);
    if (!session) {
      return NextResponse.json(
        { error: "Unauthorized access." },
        { status: 401 }
      );
    }

    const { id: rawId } = await context.params;
    const id = rawId.trim();
    if (!id) {
      return NextResponse.json(
        { error: "Transaction ID is required." },
        { status: 400 }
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

    const updated = await prisma.$transaction(async (tx) => {
      const existing = await tx.transaction.findUnique({
        where: { id },
        select: {
          id: true,
          walletId: true,
          type: true,
          amountIdr: true,
        },
      });
      if (!existing) {
        throw new TransactionNotFoundError(id);
      }

      if (data.walletId !== existing.walletId) {
        const targetWallet = await tx.wallet.findUnique({
          where: { id: data.walletId },
          select: { id: true },
        });
        if (!targetWallet) {
          throw new WalletNotFoundError(data.walletId);
        }
      }

      const adjustments = computeUpdateWalletAdjustments(
        {
          walletId: existing.walletId,
          type: existing.type,
          amountIdr: existing.amountIdr,
        },
        {
          walletId: data.walletId,
          type: data.type,
          amountIdr: amountBigInt,
        }
      );

      // Keep externalHash untouched so Excel re-imports stay idempotent.
      const savedTx = await tx.transaction.update({
        where: { id },
        data: {
          date: txDate,
          walletId: data.walletId,
          category: data.category,
          subcategory: data.subcategory,
          note: data.note,
          description: data.description,
          amountIdr: amountBigInt,
          type: data.type,
        },
        include: { wallet: true },
      });

      await applyWalletAdjustments(tx, adjustments);

      return savedTx;
    });

    return NextResponse.json(
      serializeBigInt({
        transaction: {
          id: updated.id,
          externalHash: updated.externalHash,
          date: updated.date,
          walletId: updated.walletId,
          walletName: updated.wallet.name,
          walletColor: updated.wallet.color,
          walletIcon: updated.wallet.icon,
          category: updated.category,
          subcategory: updated.subcategory,
          note: updated.note,
          description: updated.description,
          amountIdr: Number(updated.amountIdr),
          type: updated.type,
          currency: updated.currency,
        },
      })
    );
  } catch (error: unknown) {
    if (error instanceof SyntaxError) {
      console.error(
        "[API PATCH /api/transactions/[id]] Malformed JSON payload:",
        error.message
      );
      return NextResponse.json(
        { error: "Invalid JSON payload." },
        { status: 400 }
      );
    }
    if (error instanceof TransactionNotFoundError) {
      return NextResponse.json(
        { error: "Transaction not found." },
        { status: 404 }
      );
    }
    if (error instanceof WalletNotFoundError) {
      return NextResponse.json(
        { error: "Selected wallet does not exist." },
        { status: 400 }
      );
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === "P2025") {
        return NextResponse.json(
          { error: "Transaction not found." },
          { status: 404 }
        );
      }
      if (error.code === "P2003") {
        return NextResponse.json(
          { error: "Selected wallet does not exist." },
          { status: 400 }
        );
      }
      console.error(
        "[API PATCH /api/transactions/[id]] Prisma error:",
        error.code,
        error.message
      );
      return NextResponse.json(
        { error: `Database error updating transaction (${error.code}).` },
        { status: 500 }
      );
    }
    console.error("[API PATCH /api/transactions/[id]] Unexpected error:", error);
    return NextResponse.json(
      { error: "Failed to update transaction." },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireAuthSession(request);
    if (!session) {
      return NextResponse.json(
        { error: "Unauthorized access." },
        { status: 401 }
      );
    }

    const { id: rawId } = await context.params;
    const id = rawId.trim();
    if (!id) {
      return NextResponse.json(
        { error: "Transaction ID is required." },
        { status: 400 }
      );
    }

    await prisma.$transaction(async (tx) => {
      const existing = await tx.transaction.findUnique({
        where: { id },
        select: {
          id: true,
          walletId: true,
          type: true,
          amountIdr: true,
        },
      });
      if (!existing) {
        throw new TransactionNotFoundError(id);
      }

      await tx.transaction.delete({ where: { id } });

      const adjustments = computeDeleteWalletAdjustments({
        walletId: existing.walletId,
        type: existing.type,
        amountIdr: existing.amountIdr,
      });

      await applyWalletAdjustments(tx, adjustments);
    });

    return NextResponse.json({ deletedId: id });
  } catch (error: unknown) {
    if (error instanceof TransactionNotFoundError) {
      return NextResponse.json(
        { error: "Transaction not found." },
        { status: 404 }
      );
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === "P2025") {
        return NextResponse.json(
          { error: "Transaction not found." },
          { status: 404 }
        );
      }
      console.error(
        "[API DELETE /api/transactions/[id]] Prisma error:",
        error.code,
        error.message
      );
      return NextResponse.json(
        { error: `Database error deleting transaction (${error.code}).` },
        { status: 500 }
      );
    }
    console.error("[API DELETE /api/transactions/[id]] Unexpected error:", error);
    return NextResponse.json(
      { error: "Failed to delete transaction." },
      { status: 500 }
    );
  }
}
