"use client";

import React, { useEffect, useId, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Pencil,
  Plus,
  Save,
  Trash2,
  X,
} from "lucide-react";
import {
  type EditableTransaction,
  type TransactionFieldErrors,
  type TransactionTypeValue,
  type TransactionWalletOption,
  computeCreateWalletAdjustments,
  computeUpdateWalletAdjustments,
  formatZodValidationErrors,
  manualTransactionInputSchema,
  parseAmountIdrInput,
  parseLocalDateTimeInput,
  toLocalDateTimeInputValue,
} from "@/lib/transaction-validation";
import { formatIdr } from "@/lib/utils";

interface TransactionFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  wallets: TransactionWalletOption[];
  availableCategories: string[];
  availableSubcategoriesByCategory: Record<string, string[]>;
  initialTransaction?: EditableTransaction | null;
  isMasked?: boolean;
  onSaved: () => void;
}

interface TransactionFormBodyProps {
  onClose: () => void;
  wallets: TransactionWalletOption[];
  availableCategories: string[];
  availableSubcategoriesByCategory: Record<string, string[]>;
  initialTransaction: EditableTransaction | null;
  isMasked: boolean;
  onSaved: () => void;
}

function TransactionFormBody({
  onClose,
  wallets,
  availableCategories,
  availableSubcategoriesByCategory,
  initialTransaction,
  isMasked,
  onSaved,
}: TransactionFormBodyProps) {
  const isEditMode = Boolean(initialTransaction);
  const titleId = useId();
  const categoryListId = useId();
  const subcategoryListId = useId();
  const amountInputId = useId();
  const walletSelectId = useId();
  const dateInputId = useId();
  const categoryInputId = useId();
  const subcategoryInputId = useId();
  const noteInputId = useId();
  const descriptionInputId = useId();

  const defaultWalletId = useMemo(() => {
    if (initialTransaction) {
      return initialTransaction.walletId;
    }
    const firstVisible = wallets.find((w) => w.isVisible);
    return firstVisible?.id ?? wallets[0]?.id ?? "";
  }, [initialTransaction, wallets]);

  const [type, setType] = useState<TransactionTypeValue>(
    initialTransaction?.type ?? "EXPENSE"
  );
  const [amountRaw, setAmountRaw] = useState<string>(
    initialTransaction ? String(initialTransaction.amountIdr) : ""
  );
  const [walletId, setWalletId] = useState<string>(defaultWalletId);
  const [dateTimeLocal, setDateTimeLocal] = useState<string>(() =>
    initialTransaction
      ? toLocalDateTimeInputValue(initialTransaction.date)
      : toLocalDateTimeInputValue(new Date())
  );
  const [category, setCategory] = useState<string>(
    initialTransaction?.category ?? ""
  );
  const [subcategory, setSubcategory] = useState<string>(
    initialTransaction?.subcategory ?? ""
  );
  const [note, setNote] = useState<string>(initialTransaction?.note ?? "");
  const [description, setDescription] = useState<string>(
    initialTransaction?.description ?? ""
  );

  const [fieldErrors, setFieldErrors] = useState<TransactionFieldErrors>({});
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [isConfirmingDelete, setIsConfirmingDelete] = useState<boolean>(false);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);

  const isBusy = isSaving || isDeleting;

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !isBusy) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isBusy, onClose]);

  const clearFieldError = (field: keyof TransactionFieldErrors) => {
    setFieldErrors((prev) => {
      if (!prev[field]) {
        return prev;
      }
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  const parsedAmount = parseAmountIdrInput(amountRaw);
  const hasValidPreviewAmount =
    parsedAmount !== undefined &&
    Number.isInteger(parsedAmount) &&
    parsedAmount > 0 &&
    parsedAmount <= Number.MAX_SAFE_INTEGER;

  const subcategorySuggestions = useMemo(() => {
    const trimmedCategory = category.trim().toLowerCase();
    if (trimmedCategory) {
      for (const [key, subs] of Object.entries(
        availableSubcategoriesByCategory
      )) {
        if (key.trim().toLowerCase() === trimmedCategory && subs.length > 0) {
          return subs;
        }
      }
    }
    const allSubs = new Set<string>();
    for (const subs of Object.values(availableSubcategoriesByCategory)) {
      for (const sub of subs) {
        allSubs.add(sub);
      }
    }
    return Array.from(allSubs).sort((a, b) => a.localeCompare(b));
  }, [category, availableSubcategoriesByCategory]);

  const balancePreviewItems = useMemo(() => {
    if (!hasValidPreviewAmount || !walletId) {
      return [];
    }
    const amountBigInt = BigInt(parsedAmount);
    const adjustments = initialTransaction
      ? computeUpdateWalletAdjustments(
          {
            walletId: initialTransaction.walletId,
            type: initialTransaction.type,
            amountIdr: BigInt(initialTransaction.amountIdr),
          },
          {
            walletId,
            type,
            amountIdr: amountBigInt,
          }
        )
      : computeCreateWalletAdjustments(walletId, type, amountBigInt);

    return adjustments
      .map((adj) => {
        const wallet = wallets.find((w) => w.id === adj.walletId);
        if (!wallet) {
          return null;
        }
        const currentBalance = wallet.manualBalance;
        const projectedBalance = currentBalance + Number(adj.delta);
        return {
          walletId: wallet.id,
          walletName: wallet.name,
          walletColor: wallet.color,
          delta: Number(adj.delta),
          currentBalance,
          projectedBalance,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
  }, [hasValidPreviewAmount, parsedAmount, walletId, type, initialTransaction, wallets]);

  const selectedWallet = wallets.find((w) => w.id === walletId);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setErrorMessage(null);
    setFieldErrors({});

    const isoDate = parseLocalDateTimeInput(dateTimeLocal);
    if (!isoDate) {
      const msg = "Enter a valid date and time.";
      setFieldErrors({ date: [msg] });
      setErrorMessage(msg);
      return;
    }

    const candidatePayload = {
      type,
      date: isoDate,
      walletId,
      category,
      subcategory,
      amountIdr: amountRaw,
      note,
      description,
    };

    const parsed = manualTransactionInputSchema.safeParse(candidatePayload);
    if (!parsed.success) {
      const formatted = formatZodValidationErrors(parsed.error);
      setFieldErrors(formatted.fieldErrors);
      setErrorMessage(formatted.error);
      return;
    }

    setIsSaving(true);
    try {
      const endpoint = initialTransaction
        ? `/api/transactions/${encodeURIComponent(initialTransaction.id)}`
        : "/api/transactions";
      const method = initialTransaction ? "PATCH" : "POST";

      const response = await fetch(endpoint, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data),
      });

      let responseData: {
        error?: string;
        fieldErrors?: TransactionFieldErrors;
      } = {};
      try {
        responseData = (await response.json()) as {
          error?: string;
          fieldErrors?: TransactionFieldErrors;
        };
      } catch (parseError: unknown) {
        console.error(
          "[TransactionFormModal] Failed to parse server JSON:",
          parseError
        );
      }

      if (!response.ok) {
        if (responseData.fieldErrors) {
          setFieldErrors(responseData.fieldErrors);
        }
        setErrorMessage(
          responseData.error ??
            (initialTransaction
              ? "Failed to update transaction."
              : "Failed to save transaction.")
        );
        return;
      }

      onSaved();
      onClose();
    } catch (error: unknown) {
      console.error("[TransactionFormModal] Request failed:", error);
      setErrorMessage("Network error while saving transaction.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!initialTransaction) {
      return;
    }
    setIsDeleting(true);
    setErrorMessage(null);

    try {
      const response = await fetch(
        `/api/transactions/${encodeURIComponent(initialTransaction.id)}`,
        { method: "DELETE" }
      );

      let responseData: { error?: string } = {};
      try {
        responseData = (await response.json()) as { error?: string };
      } catch (parseError: unknown) {
        console.error(
          "[TransactionFormModal] Failed to parse delete response JSON:",
          parseError
        );
      }

      if (!response.ok) {
        setErrorMessage(
          responseData.error ?? "Failed to delete transaction."
        );
        return;
      }

      onSaved();
      onClose();
    } catch (error: unknown) {
      console.error("[TransactionFormModal] Delete request failed:", error);
      setErrorMessage("Network error while deleting transaction.");
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={(event) => {
        if (event.target === event.currentTarget && !isBusy) {
          onClose();
        }
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 10 }}
        transition={{ duration: 0.2 }}
        className="flex max-h-[90dvh] w-full max-w-lg flex-col rounded-2xl border border-borderSubtle bg-surface text-textPrimary shadow-xl"
      >
      <div className="flex items-start justify-between gap-3 border-b border-borderSubtle px-6 py-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accentPrimary/10 text-accentPrimary">
            {isEditMode ? (
              <Pencil className="h-5 w-5" aria-hidden="true" />
            ) : (
              <Plus className="h-5 w-5" aria-hidden="true" />
            )}
          </div>
          <div>
            <h2
              id={titleId}
              className="text-base font-bold text-textPrimary sm:text-lg"
            >
              {isEditMode ? "Edit Transaction" : "Add Transaction"}
            </h2>
            <p className="text-xs text-textSecondary">
              {isEditMode
                ? "Update details or remove this entry; wallet balance adjusts automatically."
                : "Record a single entry and update the selected wallet balance."}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          disabled={isBusy}
          aria-label="Close transaction dialog"
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-borderSubtle bg-elevated text-textSecondary transition hover:text-textPrimary disabled:opacity-50"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <form
        onSubmit={handleSubmit}
        className="flex flex-1 flex-col overflow-hidden"
        noValidate
      >
        <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4 pb-6">
          {/* Type Toggle */}
          <div className="space-y-1.5">
            <span className="block text-xs font-semibold text-textSecondary">
              Transaction Type
            </span>
            <div
              role="radiogroup"
              aria-label="Transaction type"
              className="grid grid-cols-2 gap-1.5 rounded-xl border border-borderSubtle bg-elevated p-1"
            >
              <button
                type="button"
                role="radio"
                aria-checked={type === "EXPENSE"}
                onClick={() => {
                  setType("EXPENSE");
                  clearFieldError("type");
                }}
                className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg text-sm font-semibold transition ${
                  type === "EXPENSE"
                    ? "bg-semanticExpense text-white shadow-sm dark:text-slate-950"
                    : "text-textSecondary hover:text-textPrimary"
                }`}
              >
                <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                <span>Expense</span>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={type === "INCOME"}
                onClick={() => {
                  setType("INCOME");
                  clearFieldError("type");
                }}
                className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg text-sm font-semibold transition ${
                  type === "INCOME"
                    ? "bg-semanticIncome text-white shadow-sm dark:text-slate-950"
                    : "text-textSecondary hover:text-textPrimary"
                }`}
              >
                <ArrowDownLeft className="h-4 w-4" aria-hidden="true" />
                <span>Income</span>
              </button>
            </div>
            {fieldErrors.type?.[0] && (
              <p className="text-xs font-medium text-semanticExpense">
                {fieldErrors.type[0]}
              </p>
            )}
          </div>

          {/* Amount (IDR) */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor={amountInputId}
                className="text-xs font-semibold text-textSecondary"
              >
                Amount (IDR)
              </label>
              {hasValidPreviewAmount && (
                <span
                  className={`text-xs font-bold tabular-nums ${
                    type === "INCOME"
                      ? "text-semanticIncome"
                      : "text-semanticExpense"
                  }`}
                >
                  {type === "INCOME" ? "+" : "-"}
                  {formatIdr(parsedAmount)}
                </span>
              )}
            </div>
            <div className="relative">
              <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-xs font-bold text-textSecondary">
                Rp
              </span>
              <input
                id={amountInputId}
                type="text"
                inputMode="numeric"
                value={amountRaw}
                onChange={(e) => {
                  setAmountRaw(e.target.value);
                  clearFieldError("amountIdr");
                }}
                placeholder="0"
                aria-invalid={Boolean(fieldErrors.amountIdr?.length)}
                className="min-h-[44px] w-full rounded-xl border border-borderSubtle bg-elevated pl-10 pr-3.5 py-2 text-base font-bold tabular-nums text-textPrimary placeholder:text-textSecondary/60"
              />
            </div>
            {fieldErrors.amountIdr?.[0] && (
              <p className="text-xs font-medium text-semanticExpense">
                {fieldErrors.amountIdr[0]}
              </p>
            )}
          </div>

          {/* Wallet + Date & Time */}
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                htmlFor={walletSelectId}
                className="flex items-center gap-2 text-xs font-semibold text-textSecondary"
              >
                <span>Wallet</span>
                {selectedWallet && (
                  <span
                    className="inline-block h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: selectedWallet.color }}
                    aria-hidden="true"
                  />
                )}
              </label>
              <select
                id={walletSelectId}
                value={walletId}
                onChange={(e) => {
                  setWalletId(e.target.value);
                  clearFieldError("walletId");
                }}
                disabled={wallets.length === 0}
                aria-invalid={Boolean(fieldErrors.walletId?.length)}
                className="min-h-[44px] w-full rounded-xl border border-borderSubtle bg-elevated px-3 py-2 text-sm font-medium text-textPrimary disabled:opacity-60"
              >
                {wallets.length === 0 ? (
                  <option value="">No wallets available</option>
                ) : (
                  wallets.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))
                )}
              </select>
              {wallets.length === 0 && (
                <p className="text-xs text-textSecondary">
                  Import an Excel sheet or reload wallets before saving.
                </p>
              )}
              {fieldErrors.walletId?.[0] && (
                <p className="text-xs font-medium text-semanticExpense">
                  {fieldErrors.walletId[0]}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor={dateInputId}
                className="block text-xs font-semibold text-textSecondary"
              >
                Date &amp; Time
              </label>
              <input
                id={dateInputId}
                type="datetime-local"
                value={dateTimeLocal}
                onChange={(e) => {
                  setDateTimeLocal(e.target.value);
                  clearFieldError("date");
                }}
                aria-invalid={Boolean(fieldErrors.date?.length)}
                className="min-h-[44px] w-full rounded-xl border border-borderSubtle bg-elevated px-3 py-2 text-sm tabular-nums text-textPrimary"
              />
              {fieldErrors.date?.[0] && (
                <p className="text-xs font-medium text-semanticExpense">
                  {fieldErrors.date[0]}
                </p>
              )}
            </div>
          </div>

          {/* Projected Wallet Balance Update Preview */}
          {hasValidPreviewAmount && walletId && (
            <div className="rounded-xl border border-borderSubtle bg-elevated/70 px-3.5 py-2.5 text-xs">
              {balancePreviewItems.length === 0 ? (
                <p className="text-textSecondary">
                  No wallet balance change for this edit.
                </p>
              ) : (
                <div className="space-y-1.5">
                  <span className="block text-[11px] font-semibold uppercase tracking-wider text-textSecondary">
                    Projected Wallet Balance
                  </span>
                  {balancePreviewItems.map((item) => (
                    <div
                      key={item.walletId}
                      className="flex flex-wrap items-center justify-between gap-2 tabular-nums"
                    >
                      <span className="inline-flex items-center gap-1.5 font-semibold text-textPrimary">
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: item.walletColor }}
                          aria-hidden="true"
                        />
                        {item.walletName}
                      </span>
                      {isMasked ? (
                        <span className="text-textSecondary">
                          Balance updates on save
                        </span>
                      ) : (
                        <span className="font-semibold text-textSecondary">
                          {formatIdr(item.currentBalance)}
                          <span className="mx-1.5 text-textSecondary/70">
                            &rarr;
                          </span>
                          <span
                            className={
                              item.delta >= 0
                                ? "text-semanticIncome"
                                : "text-semanticExpense"
                            }
                          >
                            {formatIdr(item.projectedBalance)}
                          </span>
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Category + Subcategory */}
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                htmlFor={categoryInputId}
                className="block text-xs font-semibold text-textSecondary"
              >
                Category
              </label>
              <input
                id={categoryInputId}
                type="text"
                list={categoryListId}
                value={category}
                onChange={(e) => {
                  setCategory(e.target.value);
                  clearFieldError("category");
                }}
                placeholder="Category name"
                maxLength={80}
                aria-invalid={Boolean(fieldErrors.category?.length)}
                className="min-h-[44px] w-full rounded-xl border border-borderSubtle bg-elevated px-3 py-2 text-sm text-textPrimary placeholder:text-textSecondary/60"
              />
              <datalist id={categoryListId}>
                {availableCategories.map((cat) => (
                  <option key={cat} value={cat} />
                ))}
              </datalist>
              {fieldErrors.category?.[0] && (
                <p className="text-xs font-medium text-semanticExpense">
                  {fieldErrors.category[0]}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor={subcategoryInputId}
                className="block text-xs font-semibold text-textSecondary"
              >
                Subcategory (optional)
              </label>
              <input
                id={subcategoryInputId}
                type="text"
                list={subcategoryListId}
                value={subcategory}
                onChange={(e) => {
                  setSubcategory(e.target.value);
                  clearFieldError("subcategory");
                }}
                placeholder="Optional subcategory"
                maxLength={80}
                aria-invalid={Boolean(fieldErrors.subcategory?.length)}
                className="min-h-[44px] w-full rounded-xl border border-borderSubtle bg-elevated px-3 py-2 text-sm text-textPrimary placeholder:text-textSecondary/60"
              />
              <datalist id={subcategoryListId}>
                {subcategorySuggestions.map((sub) => (
                  <option key={sub} value={sub} />
                ))}
              </datalist>
              {fieldErrors.subcategory?.[0] && (
                <p className="text-xs font-medium text-semanticExpense">
                  {fieldErrors.subcategory[0]}
                </p>
              )}
            </div>
          </div>

          {/* Note */}
          <div className="space-y-1.5">
            <label
              htmlFor={noteInputId}
              className="block text-xs font-semibold text-textSecondary"
            >
              Note (optional)
            </label>
            <input
              id={noteInputId}
              type="text"
              value={note}
              onChange={(e) => {
                setNote(e.target.value);
                clearFieldError("note");
              }}
              placeholder="Merchant or short note"
              maxLength={240}
              aria-invalid={Boolean(fieldErrors.note?.length)}
              className="min-h-[44px] w-full rounded-xl border border-borderSubtle bg-elevated px-3 py-2 text-sm text-textPrimary placeholder:text-textSecondary/60"
            />
            {fieldErrors.note?.[0] && (
              <p className="text-xs font-medium text-semanticExpense">
                {fieldErrors.note[0]}
              </p>
            )}
          </div>

          {/* Description */}
          <div className="space-y-1.5">
            <label
              htmlFor={descriptionInputId}
              className="block text-xs font-semibold text-textSecondary"
            >
              Description (optional)
            </label>
            <textarea
              id={descriptionInputId}
              rows={2}
              value={description}
              onChange={(e) => {
                setDescription(e.target.value);
                clearFieldError("description");
              }}
              placeholder="Optional details"
              maxLength={500}
              aria-invalid={Boolean(fieldErrors.description?.length)}
              className="w-full resize-y rounded-xl border border-borderSubtle bg-elevated px-3 py-2.5 text-sm text-textPrimary placeholder:text-textSecondary/60"
            />
            {fieldErrors.description?.[0] && (
              <p className="text-xs font-medium text-semanticExpense">
                {fieldErrors.description[0]}
              </p>
            )}
          </div>

          {errorMessage && (
            <div
              role="alert"
              className="rounded-xl border border-semanticExpense/30 bg-semanticExpense/10 px-3.5 py-2.5 text-xs font-medium text-semanticExpense"
            >
              {errorMessage}
            </div>
          )}
        </div>

        {/* Footer with Inline Delete Confirmation in Edit Mode */}
        <div className="space-y-3 border-t border-borderSubtle bg-elevated/40 px-6 py-4">
          {isEditMode && isConfirmingDelete && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-semanticExpense/40 bg-semanticExpense/10 px-3.5 py-2.5"
            >
              <span className="text-xs font-semibold text-semanticExpense">
                Delete this entry and reverse its wallet balance?
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsConfirmingDelete(false)}
                  disabled={isDeleting}
                  className="min-h-[44px] rounded-xl border border-borderSubtle bg-surface px-3.5 py-2 text-xs font-semibold text-textPrimary transition hover:bg-elevated disabled:opacity-50"
                >
                  Keep
                </button>
                <button
                  type="button"
                  onClick={handleConfirmDelete}
                  disabled={isDeleting}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#B91C1C] px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-[#991B1B] disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{isDeleting ? "Deleting..." : "Confirm Delete"}</span>
                </button>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div>
              {isEditMode && !isConfirmingDelete && (
                <button
                  type="button"
                  onClick={() => setIsConfirmingDelete(true)}
                  disabled={isBusy}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-semanticExpense/40 bg-semanticExpense/10 px-3.5 py-2 text-xs font-semibold text-semanticExpense transition hover:bg-semanticExpense/20 disabled:opacity-50 sm:text-sm"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  <span>Delete</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                disabled={isBusy}
                className="min-h-[44px] rounded-xl border border-borderSubtle bg-surface px-4 py-2 text-xs font-semibold text-textPrimary transition hover:bg-elevated disabled:opacity-50 sm:text-sm"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isBusy || wallets.length === 0}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#1D4ED8] px-5 py-2 text-xs font-semibold text-white transition hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm"
              >
                <Save className="h-4 w-4" aria-hidden="true" />
                <span>
                  {isSaving
                    ? "Saving..."
                    : isEditMode
                    ? "Save Changes"
                    : "Save Transaction"}
                </span>
              </button>
            </div>
          </div>
        </div>
      </form>
      </motion.div>
    </div>
  );
}

export function TransactionFormModal({
  isOpen,
  onClose,
  wallets,
  availableCategories,
  availableSubcategoriesByCategory,
  initialTransaction = null,
  isMasked = false,
  onSaved,
}: TransactionFormModalProps) {
  return (
    <AnimatePresence>
      {isOpen && (
        <TransactionFormBody
          key={initialTransaction?.id ?? "create"}
          onClose={onClose}
          wallets={wallets}
          availableCategories={availableCategories}
          availableSubcategoriesByCategory={availableSubcategoriesByCategory}
          initialTransaction={initialTransaction}
          isMasked={isMasked}
          onSaved={onSaved}
        />
      )}
    </AnimatePresence>
  );
}
