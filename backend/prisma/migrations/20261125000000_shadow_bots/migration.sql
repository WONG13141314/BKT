-- A shadow bot records which group-mate it copied (participant code only).
ALTER TABLE "game_players" ADD COLUMN "shadowOf" TEXT;
