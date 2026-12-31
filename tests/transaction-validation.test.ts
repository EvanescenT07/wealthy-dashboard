import { describe, expect, it } from "vitest";
import {
  buildManualExternalHash,
  computeCreateWalletAdjustments,
  computeDeleteWalletAdjustments,
  computeUpdateWalletAdjustments,
  formatZodValidationErrors,
  manualTransactionInputSchema,
  parseLocalDateTimeInput,
  toLocalDateTimeInputValue,
} from "../src/lib/transaction-validation";

const BASE_VALID_PAYLOAD = {
  type: "EXPENSE" as const,
  date: "2026-12-30T14:30:00.000Z",
  walletId: "wallet-jago",
  category: "Food",
  subcategory: "Daily",
  amountIdr: 63000,
  note: "a&w",
  description: "Lunch order",
};

describe("manualTransactionInputSchema", () => {
  it("accepts valid EXPENSE and INCOME payloads including formatted IDR strings", () => {
    const expenseResult = manualTransactionInputSchema.safeParse(BASE_VALID_PAYLOAD);
    expect(expenseResult.success).toBe(true);
    if (expenseResult.success) {
      expect(expenseResult.data.amountIdr).toBe(63000);
      expect(expenseResult.data.type).toBe("EXPENSE");
    }

    const incomeResult = manualTransactionInputSchema.safeParse({
      ...BASE_VALID_PAYLOAD,
      type: "INCOME",
      amountIdr: "1.852.269",
    });
    expect(incomeResult.success).toBe(true);
    if (incomeResult.success) {
      expect(incomeResult.data.amountIdr).toBe(1852269);
      expect(incomeResult.data.type).toBe("INCOME");
    }
  });

  it("normalizes blank or whitespace optional text fields to null", () => {
    const result = manualTransactionInputSchema.safeParse({
      ...BASE_VALID_PAYLOAD,
      subcategory: "   ",
      note: "",
      description: "\t ",
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.subcategory).toBeNull();
      expect(result.data.note).toBeNull();
      expect(result.data.description).toBeNull();
    }
  });

  it("rejects zero, negative, non-numeric, and fractional amounts", () => {
    for (const invalidAmount of [0, -5000, "-5.000", "abc", 123.45, "123.45", ""]) {
      const result = manualTransactionInputSchema.safeParse({
        ...BASE_VALID_PAYLOAD,
        amountIdr: invalidAmount,
      });
      expect(result.success).toBe(false);
    }
  });

  it("rejects empty category, empty walletId, and invalid date", () => {
    const missingCategory = manualTransactionInputSchema.safeParse({
      ...BASE_VALID_PAYLOAD,
      category: "  ",
    });
    expect(missingCategory.success).toBe(false);
    if (!missingCategory.success) {
      const formatted = formatZodValidationErrors(missingCategory.error);
      expect(formatted.fieldErrors.category?.length).toBeGreaterThan(0);
    }

    const missingWallet = manualTransactionInputSchema.safeParse({
      ...BASE_VALID_PAYLOAD,
      walletId: "",
    });
    expect(missingWallet.success).toBe(false);

    const invalidDate = manualTransactionInputSchema.safeParse({
      ...BASE_VALID_PAYLOAD,
      date: "not-a-date",
    });
    expect(invalidDate.success).toBe(false);
  });
});

describe("buildManualExternalHash", () => {
  it("generates unique manual-prefixed identifiers", () => {
    const first = buildManualExternalHash();
    const second = buildManualExternalHash();
    expect(first.startsWith("manual:")).toBe(true);
    expect(second.startsWith("manual:")).toBe(true);
    expect(first).not.toBe(second);
  });
});

describe("local datetime input helpers", () => {
  it("round-trips local date and time without timezone drift", () => {
    const input = "2026-12-30T09:45";
    const iso = parseLocalDateTimeInput(input);
    expect(iso).not.toBeNull();
    expect(toLocalDateTimeInputValue(iso!)).toBe(input);
  });

  it("rejects rolled-over calendar dates and malformed strings", () => {
    expect(parseLocalDateTimeInput("2026-02-31T10:00")).toBeNull();
    expect(parseLocalDateTimeInput("invalid-value")).toBeNull();
    expect(toLocalDateTimeInputValue("invalid-value")).toBe("");
  });
});

describe("wallet balance delta calculations", () => {
  it("computes create adjustments for INCOME and EXPENSE", () => {
    expect(
      computeCreateWalletAdjustments("w-jago", "INCOME", BigInt(100000))
    ).toEqual([{ walletId: "w-jago", delta: BigInt(100000) }]);

    expect(
      computeCreateWalletAdjustments("w-jago", "EXPENSE", BigInt(63000))
    ).toEqual([{ walletId: "w-jago", delta: BigInt(-63000) }]);
  });

  it("computes update adjustments for same-wallet amount edits", () => {
    expect(
      computeUpdateWalletAdjustments(
        { walletId: "w-jago", type: "EXPENSE", amountIdr: BigInt(50000) },
        { walletId: "w-jago", type: "EXPENSE", amountIdr: BigInt(70000) }
      )
    ).toEqual([{ walletId: "w-jago", delta: BigInt(-20000) }]);

    expect(
      computeUpdateWalletAdjustments(
        { walletId: "w-jago", type: "INCOME", amountIdr: BigInt(50000) },
        { walletId: "w-jago", type: "INCOME", amountIdr: BigInt(80000) }
      )
    ).toEqual([{ walletId: "w-jago", delta: BigInt(30000) }]);
  });

  it("computes update adjustments for type flips", () => {
    expect(
      computeUpdateWalletAdjustments(
        { walletId: "w-jago", type: "EXPENSE", amountIdr: BigInt(25000) },
        { walletId: "w-jago", type: "INCOME", amountIdr: BigInt(25000) }
      )
    ).toEqual([{ walletId: "w-jago", delta: BigInt(50000) }]);

    expect(
      computeUpdateWalletAdjustments(
        { walletId: "w-jago", type: "INCOME", amountIdr: BigInt(25000) },
        { walletId: "w-jago", type: "EXPENSE", amountIdr: BigInt(25000) }
      )
    ).toEqual([{ walletId: "w-jago", delta: BigInt(-50000) }]);
  });

  it("returns empty array for non-financial edits on the same wallet", () => {
    expect(
      computeUpdateWalletAdjustments(
        { walletId: "w-jago", type: "EXPENSE", amountIdr: BigInt(25000) },
        { walletId: "w-jago", type: "EXPENSE", amountIdr: BigInt(25000) }
      )
    ).toEqual([]);
  });

  it("reverses old wallet and applies new delta on cross-wallet move", () => {
    expect(
      computeUpdateWalletAdjustments(
        { walletId: "w-jago", type: "EXPENSE", amountIdr: BigInt(63000) },
        { walletId: "w-gopay", type: "EXPENSE", amountIdr: BigInt(70000) }
      )
    ).toEqual([
      { walletId: "w-jago", delta: BigInt(63000) },
      { walletId: "w-gopay", delta: BigInt(-70000) },
    ]);
  });

  it("computes delete adjustments to reverse original transaction", () => {
    expect(
      computeDeleteWalletAdjustments({
        walletId: "w-jago",
        type: "EXPENSE",
        amountIdr: BigInt(63000),
      })
    ).toEqual([{ walletId: "w-jago", delta: BigInt(63000) }]);

    expect(
      computeDeleteWalletAdjustments({
        walletId: "w-jago",
        type: "INCOME",
        amountIdr: BigInt(100000),
      })
    ).toEqual([{ walletId: "w-jago", delta: BigInt(-100000) }]);
  });
});
