"use client";

import React, {
  useCallback,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { Download, Share, X } from "lucide-react";
import { BrandLogoSvg } from "@/components/ui/BrandAssets";

const DISMISS_STORAGE_KEY = "wealthy_pwa_install_dismissed_v1";
const DISMISS_DURATION_MS = 14 * 24 * 60 * 60 * 1000;

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

const emptySubscribe = () => () => {};
const getClientMounted = () => true;
const getServerMounted = () => false;

function isStandaloneMode(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  const displayStandalone = window.matchMedia(
    "(display-mode: standalone)"
  ).matches;
  const iosStandalone =
    (window.navigator as Navigator & { standalone?: boolean }).standalone ===
    true;
  return displayStandalone || iosStandalone;
}

function isDismissedRecently(): boolean {
  try {
    const raw = window.localStorage.getItem(DISMISS_STORAGE_KEY);
    if (!raw) {
      return false;
    }
    const timestamp = Number(raw);
    if (!Number.isFinite(timestamp)) {
      return false;
    }
    return Date.now() - timestamp < DISMISS_DURATION_MS;
  } catch {
    return false;
  }
}

function detectIosSafari(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  const ua = window.navigator.userAgent;
  const isIosDevice =
    /iPhone|iPad|iPod/i.test(ua) ||
    (window.navigator.platform === "MacIntel" &&
      window.navigator.maxTouchPoints > 1);
  if (!isIosDevice) {
    return false;
  }
  const isThirdPartyIosBrowser = /CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua);
  const isSafari = /Safari/i.test(ua);
  return isSafari && !isThirdPartyIosBrowser;
}

export function PwaInstallBanner() {
  const isMounted = useSyncExternalStore(
    emptySubscribe,
    getClientMounted,
    getServerMounted
  );
  const [isDismissed, setIsDismissed] = useState(false);
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isPrompting, setIsPrompting] = useState(false);

  const dismissBanner = useCallback(() => {
    try {
      window.localStorage.setItem(DISMISS_STORAGE_KEY, String(Date.now()));
    } catch {
      // Ignore storage quota or private browsing errors.
    }
    setDeferredPrompt(null);
    setIsDismissed(true);
  }, []);

  useEffect(() => {
    if (!isMounted || isStandaloneMode() || isDismissedRecently()) {
      return;
    }

    const handleBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      if (isStandaloneMode() || isDismissedRecently()) {
        return;
      }
      setDeferredPrompt(event as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setDeferredPrompt(null);
      setIsDismissed(true);
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    window.addEventListener("appinstalled", handleAppInstalled);

    return () => {
      window.removeEventListener(
        "beforeinstallprompt",
        handleBeforeInstallPrompt
      );
      window.removeEventListener("appinstalled", handleAppInstalled);
    };
  }, [isMounted]);

  const mode =
    isMounted &&
    !isDismissed &&
    !isStandaloneMode() &&
    !isDismissedRecently()
      ? deferredPrompt
        ? "chromium"
        : detectIosSafari()
          ? "ios"
          : null
      : null;

  useEffect(() => {
    if (!mode) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        dismissBanner();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [mode, dismissBanner]);

  const handleInstallClick = async () => {
    if (!deferredPrompt || isPrompting) {
      return;
    }
    setIsPrompting(true);
    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === "accepted") {
        setDeferredPrompt(null);
        setIsDismissed(true);
      } else {
        dismissBanner();
      }
    } finally {
      setIsPrompting(false);
    }
  };

  if (!mode) {
    return null;
  }

  return (
    <aside
      aria-label="Install WealthyDashboard app"
      className="safe-bottom fixed inset-x-0 bottom-0 z-40 px-3 pb-3 sm:px-4 sm:pb-4"
    >
      <div className="mx-auto flex max-w-xl items-center justify-between gap-3 rounded-2xl border border-borderSubtle bg-surface/95 p-3.5 shadow-lg backdrop-blur-md">
        <div className="flex min-w-0 items-center gap-3">
          <BrandLogoSvg className="h-10 w-10 shrink-0" />
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-textPrimary">
              Install WealthyDashboard
            </p>
            {mode === "chromium" ? (
              <p className="text-xs text-textSecondary">
                Launch fast from your home screen in standalone view.
              </p>
            ) : (
              <p className="flex flex-wrap items-center gap-1 text-xs text-textSecondary">
                <span>Tap</span>
                <Share
                  className="inline h-3.5 w-3.5 text-accentPrimary"
                  aria-hidden="true"
                />
                <span>
                  Share in Safari, then choose &quot;Add to Home Screen&quot;
                </span>
              </p>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {mode === "chromium" && (
            <button
              type="button"
              onClick={handleInstallClick}
              disabled={isPrompting}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-accentPrimary px-4 py-2 text-xs font-semibold text-white transition hover:opacity-95 disabled:opacity-60 sm:text-sm"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>Install App</span>
            </button>
          )}
          <button
            type="button"
            onClick={dismissBanner}
            aria-label="Dismiss install prompt"
            className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-borderSubtle bg-elevated text-textSecondary transition hover:text-textPrimary"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </aside>
  );
}
