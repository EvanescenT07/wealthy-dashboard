"use client";

import React from "react";
import { RefreshCw, WifiOff } from "lucide-react";
import { BrandLogoSvg } from "@/components/ui/BrandAssets";

export default function OfflinePage() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-canvas px-4 py-10 text-textPrimary">
      <section className="w-full max-w-md rounded-3xl border border-borderSubtle bg-surface p-8 text-center shadow-sm">
        <div className="mx-auto mb-5 flex items-center justify-center gap-3">
          <BrandLogoSvg className="h-11 w-11 shrink-0" />
        </div>

        <div className="mx-auto mb-4 inline-flex h-12 w-12 items-center justify-center rounded-2xl border border-borderSubtle bg-elevated text-textSecondary">
          <WifiOff className="h-5 w-5" aria-hidden="true" />
        </div>

        <h1 className="text-xl font-bold tracking-tight text-textPrimary">
          You are currently offline
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-textSecondary">
          For your privacy and security, live financial balances, ledgers, and
          analytics are not cached offline. Connect to the internet to sync your
          latest records.
        </p>

        <button
          type="button"
          onClick={() => window.location.reload()}
          className="mt-6 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full bg-accentPrimary px-5 py-2.5 text-sm font-semibold text-white transition hover:opacity-95"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          <span>Retry Connection</span>
        </button>
      </section>
    </main>
  );
}
