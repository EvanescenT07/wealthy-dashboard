-- CreateTable
CREATE TABLE "AiAnalyticsReport" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "reportDateKey" TEXT NOT NULL,
    "modelUsed" TEXT NOT NULL,
    "metricsJson" JSONB NOT NULL,
    "macroContextJson" JSONB NOT NULL,
    "analysisJson" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiAnalyticsReport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AiAnalyticsReport_userId_reportDateKey_key" ON "AiAnalyticsReport"("userId", "reportDateKey");

-- CreateIndex
CREATE INDEX "AiAnalyticsReport_userId_createdAt_idx" ON "AiAnalyticsReport"("userId", "createdAt" DESC);

-- AddForeignKey
ALTER TABLE "AiAnalyticsReport" ADD CONSTRAINT "AiAnalyticsReport_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
