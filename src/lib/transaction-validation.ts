import { z } from "zod";

export type TransactionTypeValue = "INCOME" | "EXPENSE";

export interface EditableTransaction {
  id: string;
  date: string;
  walletId: string;
  walletName: string;
  walletColor: string;
  category: string;
  subcategory: string | null;
  note: string | null;
  description: string | null;
  amountIdr: number;
  type: TransactionTypeValue;
}

export interface TransactionWalletOption {
  id: string;
  name: string;
  color: string;
  manualBalance: number;
  isVisible: boolean;
}

export interface WalletBalanceAdjustment {
  walletId: string;
  delta: bigint;
}

export function parseAmountIdrInput(raw: unknown): number | undefined {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : undefined;
  }
  if (typeof raw !== "string") {
    return undefined;
  }

  const trimmed = raw.trim();
  if (!trimmed) {
    return undefined;
  }

  const negativePrefixMatch = trimmed.match(/^(?:rp\.?\s*)?(-)\s*(?:rp\.?\s*)?/i);
  const isNegative = Boolean(negativePrefixMatch);
  const unsigned = (
    negativePrefixMatch ? trimmed.slice(negativePrefixMatch[0].length) : trimmed
  )
    .replace(/^rp\.?\s*/i, "")
    .trim();

  if (!unsigned) {
    return Number.NaN;
  }

  const sign = isNegative ? -1 : 1;

  if (/^\d+$/.test(unsigned)) {
    return Number.parseInt(unsigned, 10) * sign;
  }
  if (/^\d{1,3}(?:\.\d{3})+$/.test(unsigned)) {
    return Number.parseInt(unsigned.replace(/\./g, ""), 10) * sign;
  }
  if (/^\d{1,3}(?:,\d{3})+$/.test(unsigned)) {
    return Number.parseInt(unsigned.replace(/,/g, ""), 10) * sign;
  }
  if (/^\d{1,3}(?: \d{3})+$/.test(unsigned)) {
    return Number.parseInt(unsigned.replace(/ /g, ""), 10) * sign;
  }
  if (/^\d+\.\d+$/.test(unsigned) || /^\d+,\d+$/.test(unsigned)) {
    return Number.parseFloat(unsigned.replace(",", ".")) * sign;
  }

  return Number.NaN;
}

const optionalTrimmedText = (maxLength: number, label: string) =>
  z
    .string()
    .trim()
    .max(maxLength, `${label} must be ${maxLength} characters or fewer.`)
    .optional()
    .nullable()
    .transform((val) => (val && val.length > 0 ? val : null));

export const manualTransactionInputSchema = z.object({
  type: z.enum(["INCOME", "EXPENSE"], {
    error: "Select Income or Expense.",
  }),
  date: z
    .string()
    .trim()
    .min(1, "Date and time is required.")
    .refine(
      (val) => !Number.isNaN(new Date(val).getTime()),
      "Enter a valid date and time."
    ),
  walletId: z.string().trim().min(1, "Select a wallet."),
  category: z
    .string()
    .trim()
    .min(1, "Category is required.")
    .max(80, "Category must be 80 characters or fewer."),
  subcategory: optionalTrimmedText(80, "Subcategory"),
  amountIdr: z.preprocess(
    parseAmountIdrInput,
    z
      .number({ error: "Enter a valid IDR amount." })
      .int("Amount must be a whole number in IDR.")
      .min(1, "Amount must be at least Rp 1.")
      .max(Number.MAX_SAFE_INTEGER, "Amount exceeds supported IDR limit.")
  ),
  note: optionalTrimmedText(240, "Note"),
  description: optionalTrimmedText(500, "Description"),
});

export type ValidatedManualTransactionInput = z.infer<
  typeof manualTransactionInputSchema
>;

export type TransactionFieldErrors = Partial<
  Record<keyof ValidatedManualTransactionInput, string[]>
>;

export function formatZodValidationErrors(error: z.ZodError): {
  error: string;
  fieldErrors: TransactionFieldErrors;
} {
  const flattened = z.flattenError(error);
  const fieldErrors = flattened.fieldErrors as TransactionFieldErrors;

  const firstFormError = flattened.formErrors.find(
    (msg) => msg.trim().length > 0
  );
  const firstFieldError = Object.values(fieldErrors)
    .flat()
    .find((msg): msg is string => typeof msg === "string" && msg.trim().length > 0);

  return {
    error: firstFormError ?? firstFieldError ?? "Invalid transaction input.",
    fieldErrors,
  };
}

export function buildManualExternalHash(): string {
  return `manual:${globalThis.crypto.randomUUID()}`;
}

function padTwoDigits(value: number): string {
  return String(value).padStart(2, "0");
}

export function toLocalDateTimeInputValue(source: Date | string): string {
  const date = typeof source === "string" ? new Date(source) : source;
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = padTwoDigits(date.getMonth() + 1);
  const day = padTwoDigits(date.getDate());
  const hours = padTwoDigits(date.getHours());
  const minutes = padTwoDigits(date.getMinutes());
  return `${year}-${month}-${day}T${hours}:${minutes}`;
}

export function parseLocalDateTimeInput(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }

  const localMatch = trimmed.match(
    /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?$/
  );

  if (localMatch) {
    const year = Number.parseInt(localMatch[1], 10);
    const month = Number.parseInt(localMatch[2], 10);
    const day = Number.parseInt(localMatch[3], 10);
    const hour = localMatch[4] ? Number.parseInt(localMatch[4], 10) : 0;
    const minute = localMatch[5] ? Number.parseInt(localMatch[5], 10) : 0;
    const second = localMatch[6] ? Number.parseInt(localMatch[6], 10) : 0;

    const constructed = new Date(year, month - 1, day, hour, minute, second, 0);
    // Reject calendar rollovers such as 2026-02-31.
    if (
      constructed.getFullYear() !== year ||
      constructed.getMonth() !== month - 1 ||
      constructed.getDate() !== day ||
      constructed.getHours() !== hour ||
      constructed.getMinutes() !== minute ||
      constructed.getSeconds() !== second
    ) {
      return null;
    }
    return constructed.toISOString();
  }

  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)) {
    const parsed = new Date(trimmed);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }

  return null;
}

export function getSignedTransactionDelta(
  type: TransactionTypeValue,
  amountIdr: bigint
): bigint {
  return type === "INCOME" ? amountIdr : -amountIdr;
}

export function computeCreateWalletAdjustments(
  walletId: string,
  type: TransactionTypeValue,
  amountIdr: bigint
): WalletBalanceAdjustment[] {
  return [{ walletId, delta: getSignedTransactionDelta(type, amountIdr) }];
}

export function computeUpdateWalletAdjustments(
  previous: { walletId: string; type: TransactionTypeValue; amountIdr: bigint },
  next: { walletId: string; type: TransactionTypeValue; amountIdr: bigint }
): WalletBalanceAdjustment[] {
  const previousDelta = getSignedTransactionDelta(previous.type, previous.amountIdr);
  const nextDelta = getSignedTransactionDelta(next.type, next.amountIdr);

  if (previous.walletId === next.walletId) {
    const netDelta = nextDelta - previousDelta;
    return netDelta === BigInt(0) ? [] : [{ walletId: next.walletId, delta: netDelta }];
  }

  return [
    { walletId: previous.walletId, delta: -previousDelta },
    { walletId: next.walletId, delta: nextDelta },
  ];
}

export function computeDeleteWalletAdjustments(existing: {
  walletId: string;
  type: TransactionTypeValue;
  amountIdr: bigint;
}): WalletBalanceAdjustment[] {
  return [
    {
      walletId: existing.walletId,
      delta: -getSignedTransactionDelta(existing.type, existing.amountIdr),
    },
  ];
}
