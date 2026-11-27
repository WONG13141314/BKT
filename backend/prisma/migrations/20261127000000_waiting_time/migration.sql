-- Waiting time per pupil per game (study plan #12): the total and the longest
-- single wait while others played, in milliseconds. Null for bots.
ALTER TABLE "game_players" ADD COLUMN "waitTotalMs" INTEGER;
ALTER TABLE "game_players" ADD COLUMN "waitLongestMs" INTEGER;
