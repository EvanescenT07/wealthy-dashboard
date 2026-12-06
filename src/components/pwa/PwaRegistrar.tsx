"use client";

import { useEffect } from "react";

export function PwaRegistrar() {
  useEffect(() => {
    if (
      typeof window === "undefined" ||
      !("serviceWorker" in navigator) ||
      !window.isSecureContext
    ) {
      return;
    }

    let isMounted = true;

    navigator.serviceWorker
      .register("/sw.js", {
        scope: "/",
        updateViaCache: "none",
      })
      .catch((error: unknown) => {
        if (isMounted && process.env.NODE_ENV === "development") {
          console.warn("Service worker registration skipped:", error);
        }
      });

    return () => {
      isMounted = false;
    };
  }, []);

  return null;
}
