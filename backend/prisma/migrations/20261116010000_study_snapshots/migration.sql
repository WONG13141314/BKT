-- Mastery snapshot taken at the end of the training round (plan #9).
-- Adds one table. Nothing existing is changed.

-- CreateTable
CREATE TABLE "study_snapshots" (
    "id" TEXT NOT NULL,
    "playerId" TEXT NOT NULL,
    "mastery" JSONB NOT NULL,
    "attempts" JSONB NOT NULL,
    "responseTimesMs" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "study_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "study_snapshots_playerId_key" ON "study_snapshots"("playerId");

-- AddForeignKey
ALTER TABLE "study_snapshots" ADD CONSTRAINT "study_snapshots_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "players"("id") ON DELETE CASCADE ON UPDATE CASCADE;
