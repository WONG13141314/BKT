-- Feedback screen answers after a study game (plan #13, #14).
-- Adds one table. Nothing existing is changed.

-- CreateTable
CREATE TABLE "study_feedback" (
    "id" TEXT NOT NULL,
    "gameId" TEXT NOT NULL,
    "playerId" TEXT NOT NULL,
    "itemsVersion" TEXT NOT NULL,
    "enjoy1" INTEGER NOT NULL,
    "enjoy2" INTEGER NOT NULL,
    "enjoy3" INTEGER NOT NULL,
    "enjoy4" INTEGER NOT NULL,
    "playAgain" TEXT NOT NULL,
    "ratings" JSONB NOT NULL,
    "preference" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "study_feedback_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "study_feedback_gameId_playerId_key" ON "study_feedback"("gameId", "playerId");

-- AddForeignKey
ALTER TABLE "study_feedback" ADD CONSTRAINT "study_feedback_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "players"("id") ON DELETE CASCADE ON UPDATE CASCADE;
