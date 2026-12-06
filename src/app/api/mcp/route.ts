import { NextRequest, NextResponse } from "next/server";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { verifyMcpBearerToken } from "@/lib/mcp-auth";
import {
  queryCategoryBreakdown,
  queryMomYoyComparison,
  queryMonthlySpending,
  querySpendingAnomalies,
  queryWalletBalances,
} from "@/lib/financial-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

async function runReadOnlyTool(
  toolName: string,
  executor: () => Promise<unknown>
) {
  try {
    const data = await executor();
    return {
      content: [
        {
          type: "text" as const,
          text: JSON.stringify(data, null, 2),
        },
      ],
    };
  } catch (error: unknown) {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      console.error(`[MCP Tool ${toolName}] Prisma error:`, {
        code: error.code,
        message: error.message,
      });
    } else {
      console.error(`[MCP Tool ${toolName}] Execution error:`, error);
    }
    return {
      isError: true,
      content: [
        {
          type: "text" as const,
          text: `Failed to execute read-only tool "${toolName}".`,
        },
      ],
    };
  }
}

function createWealthyMcpServer(): McpServer {
  const server = new McpServer({
    name: "wealthy-dashboard-mcp",
    version: "1.0.0",
  });

  server.registerTool(
    "get_monthly_spending",
    {
      title: "Get Monthly Spending Series",
      description:
        "Returns chronological monthly income, expense, net cashflow, and transaction counts in IDR (Asia/Jakarta WIB).",
      inputSchema: {
        months: z
          .number()
          .int()
          .min(1)
          .max(36)
          .optional()
          .describe("Number of most recent months to return (default 12, max 36)."),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ months }) =>
      runReadOnlyTool("get_monthly_spending", () =>
        queryMonthlySpending(months ?? 12)
      )
  );

  server.registerTool(
    "get_mom_yoy_comparison",
    {
      title: "Get MoM and YoY Comparison",
      description:
        "Returns Month-over-Month and Year-over-Year spending deltas, budget utilization, savings rate, 3-month average, and top category shifts.",
      inputSchema: {
        referenceMonth: z
          .string()
          .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Expected YYYY-MM format (01-12)")
          .optional()
          .describe("Optional reference month in YYYY-MM format (WIB). Defaults to latest month with transactions."),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ referenceMonth }) =>
      runReadOnlyTool("get_mom_yoy_comparison", () =>
        queryMomYoyComparison(referenceMonth)
      )
  );

  server.registerTool(
    "get_category_breakdown",
    {
      title: "Get Category Breakdown",
      description:
        "Returns ranked transaction categories and shares in IDR for a specific WIB month and transaction type.",
      inputSchema: {
        month: z
          .string()
          .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Expected YYYY-MM format (01-12)")
          .optional()
          .describe("Optional target month in YYYY-MM format (WIB). Defaults to latest month with transactions."),
        type: z
          .enum(["INCOME", "EXPENSE"])
          .optional()
          .describe("Transaction type filter (default EXPENSE)."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(25)
          .optional()
          .describe("Maximum number of categories to return (default 10, max 25)."),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ month, type, limit }) =>
      runReadOnlyTool("get_category_breakdown", () =>
        queryCategoryBreakdown({ month, type, limit })
      )
  );

  server.registerTool(
    "get_wallet_balances",
    {
      title: "Get Wallet Balances",
      description:
        "Returns current manual balances in IDR across all configured wallets along with visible liquid totals.",
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async () =>
      runReadOnlyTool("get_wallet_balances", () => queryWalletBalances())
  );

  server.registerTool(
    "get_spending_anomalies",
    {
      title: "Get Spending Anomalies",
      description:
        "Returns unusually high expense transactions in a target month compared against historical category averages.",
      inputSchema: {
        month: z
          .string()
          .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Expected YYYY-MM format (01-12)")
          .optional()
          .describe("Optional target month in YYYY-MM format (WIB). Defaults to latest month with expenses."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(20)
          .optional()
          .describe("Maximum number of expense items to return (default 8, max 20)."),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ month, limit }) =>
      runReadOnlyTool("get_spending_anomalies", () =>
        querySpendingAnomalies({ month, limit })
      )
  );

  return server;
}

async function handleMcpRequest(request: NextRequest): Promise<Response> {
  const authResult = verifyMcpBearerToken(
    request.headers.get("authorization"),
    process.env.MCP_API_KEY
  );
  if (!authResult.ok) {
    return NextResponse.json(
      { error: authResult.error },
      { status: authResult.status }
    );
  }

  const server = createWealthyMcpServer();
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });

  request.signal.addEventListener("abort", () => {
    void server.close();
  });

  try {
    await server.connect(transport);
    return await transport.handleRequest(request);
  } catch (error: unknown) {
    console.error("[API /api/mcp] MCP transport handling error:", error);
    await server.close().catch((closeErr: unknown) => {
      console.error("[API /api/mcp] Failed to close MCP server cleanly:", closeErr);
    });
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        error: {
          code: -32603,
          message: "Internal MCP server error.",
        },
        id: null,
      },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  return handleMcpRequest(request);
}

export async function GET(request: NextRequest) {
  return handleMcpRequest(request);
}

export async function DELETE(request: NextRequest) {
  return handleMcpRequest(request);
}
