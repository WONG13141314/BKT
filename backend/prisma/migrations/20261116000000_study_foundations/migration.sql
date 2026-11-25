-- Study mode foundations (plan #2-#6).
-- Adds columns and one small table only. Nothing existing is changed or removed,
-- so games and profiles saved before this migration keep working.

-- CreateEnum
CREATE TYPE "GameMode" AS ENUM ('SOLO', 'MULTI');

-- CreateEnum
CREATE TYPE "GameEndReason" AS ENUM ('FINISHED', 'TIME_UP', 'DISCONNECTED', 'ERROR');

-- AlterTable: a study participant is a player row that carries a code
ALTER TABLE "players" ADD COLUMN "participantCode" TEXT,
ADD COLUMN "accessKey" TEXT,
ADD COLUMN "yearGroup" INTEGER;

-- AlterTable: what kind of game this was and how it ended
ALTER TABLE "games" ADD COLUMN "isStudy" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "mode" "GameMode",
ADD COLUMN "groupCode" TEXT,
ADD COLUMN "groupSize" INTEGER,
ADD COLUMN "session" INTEGER,
ADD COLUMN "orderPosition" INTEGER,
ADD COLUMN "endReason" "GameEndReason";

-- AlterTable: a pupil who was away when the game ended
ALTER TABLE "game_players" ADD COLUMN "awayAtEnd" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable: the next number for P001... and G01...
CREATE TABLE "study_counters" (
    "name" TEXT NOT NULL,
    "value" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "study_counters_pkey" PRIMARY KEY ("name")
);

-- CreateIndex
CREATE UNIQUE INDEX "players_participantCode_key" ON "players"("participantCode");

-- CreateIndex
CREATE INDEX "games_groupCode_idx" ON "games"("groupCode");
