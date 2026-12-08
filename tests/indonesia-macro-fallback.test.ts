import { afterEach, describe, expect, it, vi } from "vitest";
import { indonesiaMacroContextSchema } from "../src/lib/ai-analytics-types";
import {
  FRANKFURTER_USD_IDR_URL,
  INDONESIA_INVESTMENTS_MACRO_URL,
  WORLD_BANK_ID_INFLATION_PAGE_URL,
  WORLD_BANK_ID_INFLATION_URL,
  fetchPublicIndonesiaMacroContext,
  parseFrankfurterUsdIdr,
  parseIndonesiaInvestmentsHtml,
  parseWorldBankIndonesiaInflation,
} from "../src/lib/indonesia-macro-fallback";

const SAMPLE_II_HTML = `
<html>
  <body>
    <table>
      <tr>
        <th>Macroeconomic Indicator</th>
        <th>2023</th>
        <th>2024</th>
        <th>2025</th>
        <th>2026*</th>
      </tr>
      <tr>
        <td>Inflation / CPI (annual % change)</td>
        <td>2.61</td>
        <td>1.57</td>
        <td>2.92</td>
        <td>3.5*</td>
      </tr>
      <tr>
        <td>Benchmark Interest Rate (%, at year-end)</td>
        <td>6.00</td>
        <td>6.00</td>
        <td>4.75</td>
        <td>6.25*</td>
      </tr>
      <tr>
        <td>Indonesian Rupiah (IDR/USD)</td>
        <td>15,416</td>
        <td>16,162</td>
        <td>16,720</td>
        <td>16,900*</td>
      </tr>
    </table>
  </body>
</html>
`;

afterEach(() => {
  vi.restoreAllMocks();
});

describe("parseFrankfurterUsdIdr", () => {
  it("extracts rounded IDR rate and ISO date from valid payload", () => {
    expect(
      parseFrankfurterUsdIdr({
        amount: 1,
        base: "USD",
        date: "2026-12-08",
        rates: { IDR: 16245.6 },
      })
    ).toEqual({
      usdIdrRate: 16246,
      date: "2026-12-08",
    });
  });

  it("returns null for malformed or out-of-range payloads", () => {
    expect(parseFrankfurterUsdIdr(null)).toBeNull();
    expect(
      parseFrankfurterUsdIdr({ date: "invalid", rates: { IDR: 16000 } })
    ).toBeNull();
    expect(
      parseFrankfurterUsdIdr({ date: "2026-12-08", rates: { IDR: 50 } })
    ).toBeNull();
  });
});

describe("parseWorldBankIndonesiaInflation", () => {
  it("skips null values and returns the newest realized annual CPI", () => {
    const payload = [
      { page: 1, pages: 1, per_page: 10, total: 3 },
      [
        { date: "2026", value: null },
        { date: "2024", value: 2.31 },
        { date: "2025", value: 2.754 },
      ],
    ];

    expect(parseWorldBankIndonesiaInflation(payload)).toEqual({
      headlineInflationYoYPct: 2.75,
      year: "2025",
    });
  });
});

describe("parseIndonesiaInvestmentsHtml", () => {
  it("extracts realized 2025 metrics and ignores 2026* forecast column", () => {
    expect(parseIndonesiaInvestmentsHtml(SAMPLE_II_HTML)).toEqual({
      headlineInflationYoYPct: 2.92,
      headlineInflationYear: "2025",
      biRatePct: 4.75,
      biRateYear: "2025",
      usdIdrRate: 16720,
      usdIdrYear: "2025",
    });
  });

  it("returns null fields for empty or non-table HTML", () => {
    expect(parseIndonesiaInvestmentsHtml("<div>No tables here</div>")).toEqual({
      headlineInflationYoYPct: null,
      headlineInflationYear: null,
      biRatePct: null,
      biRateYear: null,
      usdIdrRate: null,
      usdIdrYear: null,
    });
  });
});

describe("fetchPublicIndonesiaMacroContext", () => {
  it("merges Frankfurter JSON, World Bank JSON, and Indonesia Investments HTML", async () => {
    const mockFetch: typeof fetch = vi.fn(async (input) => {
      const url = String(input);
      if (url === FRANKFURTER_USD_IDR_URL) {
        return new Response(
          JSON.stringify({
            amount: 1,
            base: "USD",
            date: "2026-12-08",
            rates: { IDR: 16310.4 },
          }),
          { status: 200 }
        );
      }
      if (url === WORLD_BANK_ID_INFLATION_URL) {
        return new Response(
          JSON.stringify([
            { page: 1 },
            [
              { date: "2026", value: null },
              { date: "2025", value: 2.84 },
            ],
          ]),
          { status: 200 }
        );
      }
      if (url === INDONESIA_INVESTMENTS_MACRO_URL) {
        return new Response(SAMPLE_II_HTML, { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    });

    const macro = await fetchPublicIndonesiaMacroContext(
      "2026-12-08",
      "Unavailable",
      mockFetch
    );

    expect(indonesiaMacroContextSchema.parse(macro)).toEqual({
      asOfDate: "2026-12-08",
      headlineInflationYoYPct: 2.84,
      headlineInflationMoMPct: null,
      foodInflationYoYPct: null,
      biRatePct: 4.75,
      usdIdrRate: 16310,
      economicSummary:
        "Indonesia annual CPI inflation (2025) is 2.84%; Bank Indonesia policy rate (2025) is 4.75%; USD/IDR reference rate as of 2026-12-08 is Rp 16,310. Monthly BPS MoM and volatile food inflation require paid Gemini search grounding, so spending analysis relies on these public reference figures and your recorded ledger metrics.",
      sources: [
        {
          title: "Frankfurter Exchange Rate API (USD/IDR)",
          uri: FRANKFURTER_USD_IDR_URL,
        },
        {
          title: "World Bank Indonesia Consumer Price Inflation (FP.CPI.TOTL.ZG)",
          uri: WORLD_BANK_ID_INFLATION_PAGE_URL,
        },
        {
          title: "Indonesia Investments: Macroeconomic Indicators",
          uri: INDONESIA_INVESTMENTS_MACRO_URL,
        },
      ],
    });
  });

  it("omits blocked HTML source and still returns Frankfurter and World Bank JSON", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});

    const mockFetch: typeof fetch = vi.fn(async (input) => {
      const url = String(input);
      if (url === FRANKFURTER_USD_IDR_URL) {
        return new Response(
          JSON.stringify({
            amount: 1,
            base: "USD",
            date: "2026-12-08",
            rates: { IDR: 16200 },
          }),
          { status: 200 }
        );
      }
      if (url === WORLD_BANK_ID_INFLATION_URL) {
        return new Response(
          JSON.stringify([{ page: 1 }, [{ date: "2025", value: 2.9 }]]),
          { status: 200 }
        );
      }
      return new Response("Forbidden", { status: 403 });
    });

    const macro = await fetchPublicIndonesiaMacroContext(
      "2026-12-08",
      "Unavailable",
      mockFetch
    );

    expect(macro.usdIdrRate).toBe(16200);
    expect(macro.headlineInflationYoYPct).toBe(2.9);
    expect(macro.biRatePct).toBeNull();
    expect(macro.sources.map((s) => s.uri)).toEqual([
      FRANKFURTER_USD_IDR_URL,
      WORLD_BANK_ID_INFLATION_PAGE_URL,
    ]);
  });

  it("falls back to all-null macro context with empty sources when all fetches fail", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});

    const mockFetch: typeof fetch = vi.fn(async () => {
      throw new TypeError("Network error");
    });

    const macro = await fetchPublicIndonesiaMacroContext(
      "2026-12-08",
      "Macro fallback unavailable.",
      mockFetch
    );

    expect(indonesiaMacroContextSchema.parse(macro)).toEqual({
      asOfDate: "2026-12-08",
      headlineInflationYoYPct: null,
      headlineInflationMoMPct: null,
      foodInflationYoYPct: null,
      biRatePct: null,
      usdIdrRate: null,
      economicSummary: "Macro fallback unavailable.",
      sources: [],
    });
  });
});
