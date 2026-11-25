-- Study groups, play order and the shared room of a classmates game (plan #17).
-- Adds one column and three small tables. Nothing existing is changed.

-- AlterTable
ALTER TABLE "players" ADD COLUMN "groupCode" TEXT;

-- CreateTable
CREATE TABLE "study_groups" (
    "code" TEXT NOT NULL,
    "session" INTEGER NOT NULL,
    "firstMode" "GameMode" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "study_groups_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "study_rooms" (
    "groupCode" TEXT NOT NULL,
    "orderPosition" INTEGER NOT NULL,
    "roomCode" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "study_rooms_pkey" PRIMARY KEY ("groupCode", "orderPosition")
);

-- CreateTable
CREATE TABLE "study_group_changes" (
    "id" TEXT NOT NULL,
    "participantCode" TEXT NOT NULL,
    "fromGroup" TEXT,
    "toGroup" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "study_group_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "players_groupCode_idx" ON "players"("groupCode");
