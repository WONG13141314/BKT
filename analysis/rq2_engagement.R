# RQ2 - How does engagement differ between playing against the computer and
# playing against classmates? (plan #21)
#
# Follows Chapter 3.6.2:
#   * Engagement score = mean of the four face items (1-5), one per pupil per game.
#   * Linear mixed model: engagement ~ mode + position + (1 | pupil) + (1 | group),
#     REML, Satterthwaite degrees of freedom (lmerTest; Luke, 2017). The group
#     term is dropped if the fit is singular. The mode difference is reported
#     with its 95% CI and as a standardised within-pupil effect (d_z).
#   * No preliminary carry-over test (Senn, 1994): mean scores by order and mode.
#   * All available responses; checks on complete pairs only and without
#     interrupted games (Pareek et al., 2023).
#   * Ordinal mixed model on the individual items (Liddell & Kruschke, 2018).
#   * Play-again as ordinal, preference as proportions; waiting time, hints
#     and win rates by mode, descriptively (not as covariates; Wysocki et al., 2022).
#
# Usage:  Rscript analysis/rq2_engagement.R <export folder> [output folder]
#         (unzip the export first)

suppressPackageStartupMessages({
  library(lme4)
  library(lmerTest)
  library(ordinal)
})

args <- commandArgs(trailingOnly = TRUE)
if (length(args) < 1) stop("Usage: Rscript analysis/rq2_engagement.R <export folder> [output folder]")
data_dir <- args[1]
out_dir <- if (length(args) >= 2) args[2] else "analysis/output/rq2"
dir.create(out_dir, recursive = TRUE, showWarnings = FALSE)

read <- function(name) read.csv(file.path(data_dir, paste0(name, ".csv")), stringsAsFactors = FALSE, na.strings = c("", "NA"))
is_true <- function(x) tolower(as.character(x)) %in% c("true", "t", "1")
fmt <- function(x, d = 3) formatC(x, format = "f", digits = d)
# p-values as journals write them: "< .001" rather than 0.000.
fmt_p <- function(p) ifelse(p < 0.001, "< .001", formatC(p, format = "f", digits = 3))

feedback <- read("feedback")
games <- read("games")
players <- read("game_players")
attempts <- read("attempts")
participants <- read("participants")

# One row per pupil per game, with the game's group and how it ended.
d <- merge(feedback, games[, c("gameId", "groupCode", "endReason")], by = "gameId", all.x = TRUE)
d$groupCode[is.na(d$groupCode)] <- participants$groupCode[match(d$participantCode[is.na(d$groupCode)], participants$participantCode)]
d <- d[!is.na(d$engagementScore), ]
d$mode <- factor(d$mode, levels = c("SOLO", "MULTI"))
d$position <- factor(d$orderPosition, levels = c(1, 2))
d$pupil <- factor(d$participantCode)
d$group <- factor(d$groupCode)
d$finished <- d$endReason %in% c("FINISHED", "TIME_UP")

report <- c("# RQ2: engagement by mode", "", paste0("Data: `", data_dir, "`"), "",
            sprintf("%d feedback screens from %d pupils in %d groups (%d computer, %d classmates).",
                    nrow(d), nlevels(d$pupil), nlevels(d$group), sum(d$mode == "SOLO"), sum(d$mode == "MULTI")), "")

fit_main <- function(data) {
  model <- lmer(engagementScore ~ mode + position + (1 | pupil) + (1 | group), data = data, REML = TRUE)
  dropped <- FALSE
  if (isSingular(model)) {
    model <- lmer(engagementScore ~ mode + position + (1 | pupil), data = data, REML = TRUE)
    dropped <- TRUE
  }
  coefs <- summary(model, ddf = "Satterthwaite")$coefficients
  est <- coefs["modeMULTI", "Estimate"]
  se <- coefs["modeMULTI", "Std. Error"]
  df <- coefs["modeMULTI", "df"]
  list(model = model, dropped = dropped, est = est, se = se, df = df,
       low = est - qt(0.975, df) * se, high = est + qt(0.975, df) * se, p = coefs["modeMULTI", "Pr(>|t|)"],
       position = coefs["position2", "Estimate"], position_p = coefs["position2", "Pr(>|t|)"])
}

describe_fit <- function(f, label) {
  sprintf("| %s | %d | %s | %s to %s | %s | %s | %s |", label, nobs(f$model), fmt(f$est), fmt(f$low), fmt(f$high),
          fmt(f$df, 1), fmt_p(f$p), if (f$dropped) "pupil only (group variance 0)" else "pupil + group")
}

main <- fit_main(d)
pairs <- reshape(d[, c("participantCode", "mode", "engagementScore")], idvar = "participantCode", timevar = "mode", direction = "wide")
pairs <- pairs[complete.cases(pairs), ]
diff <- pairs$engagementScore.MULTI - pairs$engagementScore.SOLO
dz <- mean(diff) / sd(diff)
paired <- t.test(diff)

complete_codes <- pairs$participantCode
fit_complete <- fit_main(d[d$participantCode %in% complete_codes, ])
fit_finished <- fit_main(d[d$finished, ])

report <- c(report,
  "## Main model", "",
  "engagement ~ mode + position + (1 | pupil) + (1 | group); REML; Satterthwaite degrees of freedom.", "",
  sprintf("Classmates minus computer: **%s** points on the 1-5 scale (95%% CI %s to %s; t(%s), p %s).",
          fmt(main$est), fmt(main$low), fmt(main$high), fmt(main$df, 1), sub("^([0-9])", "= \1", fmt_p(main$p))),
  sprintf("Second game minus first: %s (p %s).", fmt(main$position), sub("^([0-9])", "= \1", fmt_p(main$position_p))),
  if (main$dropped) "The group variance was estimated as zero, so the group term was dropped." else "",
  sprintf("Standardised within-pupil effect from %d complete pairs: d_z = %s (paired mean difference %s, 95%% CI %s to %s).",
          length(diff), fmt(dz), fmt(mean(diff)), fmt(paired$conf.int[1]), fmt(paired$conf.int[2])), "",
  "## Checks", "",
  "| Data | Scores | Classmates - computer | 95% CI | df | p | Random intercepts |",
  "|---|---|---|---|---|---|---|",
  describe_fit(main, "All available responses"),
  describe_fit(fit_complete, "Complete pairs only"),
  describe_fit(fit_finished, "Without interrupted games"), "")

# Mean scores by order and mode (carry-over shown, not tested).
cells <- aggregate(engagementScore ~ position + mode, data = d, FUN = function(x) c(mean = mean(x), sd = sd(x), n = length(x)))
report <- c(report, "## Mean engagement by order and mode", "", "| Game | Mode | Mean | SD | n |", "|---|---|---|---|---|")
for (i in seq_len(nrow(cells))) {
  v <- cells$engagementScore[i, ]
  report <- c(report, sprintf("| %s | %s | %s | %s | %d |", cells$position[i], cells$mode[i], fmt(v["mean"]), fmt(v["sd"]), as.integer(v["n"])))
}
report <- c(report, "")

# Ordinal check on the individual face items.
items <- reshape(d[, c("pupil", "mode", "position", "enjoy1", "enjoy2", "enjoy3", "enjoy4")], direction = "long",
                 varying = c("enjoy1", "enjoy2", "enjoy3", "enjoy4"), v.names = "face", timevar = "item", idvar = c("pupil", "mode", "position"))
items$face <- factor(items$face, levels = 1:5, ordered = TRUE)
items$item <- factor(items$item)
ordinal_fit <- clmm(face ~ mode + position + item + (1 | pupil), data = items, Hess = TRUE)
oc <- summary(ordinal_fit)$coefficients
report <- c(report, "## Ordinal check (individual items)", "",
  sprintf("Cumulative link mixed model on all %d item answers: classmates vs computer log-odds %s (SE %s, p %s); odds ratio %s.",
          nrow(items), fmt(oc["modeMULTI", "Estimate"]), fmt(oc["modeMULTI", "Std. Error"]), fmt_p(oc["modeMULTI", "Pr(>|z|)"]),
          fmt(exp(oc["modeMULTI", "Estimate"]), 2)), "")

# Play again (ordinal) and the final preference.
d$again <- factor(d$playAgain, levels = c("NO", "MAYBE", "YES"), ordered = TRUE)
again_fit <- clmm(again ~ mode + position + (1 | pupil), data = d[!is.na(d$again), ], Hess = TRUE)
ac <- summary(again_fit)$coefficients
again_table <- table(d$mode, d$again)
report <- c(report, "## Would you play this again?", "", "| Mode | No | Maybe | Yes |", "|---|---|---|---|",
  sprintf("| %s | %d | %d | %d |", rownames(again_table), again_table[, "NO"], again_table[, "MAYBE"], again_table[, "YES"]), "",
  sprintf("Ordinal mixed model: classmates vs computer log-odds %s (p %s).", fmt(ac["modeMULTI", "Estimate"]), fmt_p(ac["modeMULTI", "Pr(>|z|)"])), "")

pref <- d$preference[!is.na(d$preference)]
report <- c(report, "## Which did you like more? (after the second game)", "", "| Answer | Pupils | Share | 95% CI |", "|---|---|---|---|")
for (choice in c("SOLO", "MULTI", "SAME")) {
  k <- sum(pref == choice)
  if (length(pref) > 0) {
    ci <- prop.test(k, length(pref))$conf.int
    label <- c(SOLO = "With the computer", MULTI = "With classmates", SAME = "Both the same")[[choice]]
    report <- c(report, sprintf("| %s | %d | %s | %s-%s |", label, k, fmt(k / length(pref)), fmt(ci[1]), fmt(ci[2])))
  }
}
report <- c(report, "")

# Waiting, hints and wins by mode: to interpret the result, not as controls.
seats <- players[!is_true(players$isBot) & !is.na(players$participantCode), ]
seats <- merge(seats, games[, c("gameId", "mode")], by = "gameId")
attempts$hinted <- as.numeric(attempts$hintLevel) > 0
game_hints <- aggregate(hinted ~ participantCode + gameId, data = attempts[!is.na(attempts$gameId), ], FUN = sum)
seats <- merge(seats, game_hints, by = c("participantCode", "gameId"), all.x = TRUE)
seats$hinted[is.na(seats$hinted)] <- 0
by_mode <- do.call(rbind, lapply(split(seats, seats$mode), function(s) data.frame(
  mode = s$mode[1], seats = nrow(s),
  wait_total_min = mean(as.numeric(s$waitTotalMs), na.rm = TRUE) / 60000,
  wait_longest_min = mean(as.numeric(s$waitLongestMs), na.rm = TRUE) / 60000,
  hints_per_game = mean(s$hinted), questions_per_game = mean(as.numeric(s$totalQuestions)),
  win_rate = mean(as.numeric(s$rank) == 1, na.rm = TRUE))))
write.csv(by_mode, file.path(out_dir, "behaviour_by_mode.csv"), row.names = FALSE)
report <- c(report, "## Waiting, hints and wins by mode (descriptive)", "",
  "| Mode | Pupil seats | Mean total wait (min) | Mean longest wait (min) | Hints per game | Questions per game | Win rate |",
  "|---|---|---|---|---|---|---|",
  sprintf("| %s | %d | %s | %s | %s | %s | %s |", by_mode$mode, by_mode$seats, fmt(by_mode$wait_total_min, 2), fmt(by_mode$wait_longest_min, 2),
          fmt(by_mode$hints_per_game, 2), fmt(by_mode$questions_per_game, 1), fmt(by_mode$win_rate)), "",
  "With four players the win rate expected by chance is 0.25; similar win rates in both modes suggest the shadow bots matched the classmates.", "")

# Speed Duel check: were duels as winnable against the shadow bots as against classmates?
# Per pupil and mode: the share of their duels they won, and their mean speed coins per duel.
# Equivalence on the within-pupil differences (two one-sided tests, Lakens 2017): bounds of
# 10 percentage points for the share won and RM5 for coins, chosen as the smallest differences
# that would matter for a duel. Equivalent = the bots' speed gave neither mode easier duels.
duels <- attempts[!is.na(attempts$duelResult) & !is.na(attempts$gameId), ]
duels <- merge(duels, games[, c("gameId", "mode")], by = "gameId")
report <- c(report, "## Speed Duel check (shadow bots vs classmates)", "")
if (nrow(duels) > 0) {
  per <- do.call(rbind, lapply(split(duels, list(duels$participantCode, duels$mode), drop = TRUE), function(s) data.frame(
    participantCode = s$participantCode[1], mode = s$mode[1], duels = nrow(s),
    won = mean(s$duelResult == "WON"), coins = mean(as.numeric(s$speedCoins), na.rm = TRUE))))
  wide <- merge(per[per$mode == "SOLO", ], per[per$mode == "MULTI", ], by = "participantCode", suffixes = c("_solo", "_multi"))
  tost <- function(solo, multi, bound) {
    diff <- multi - solo
    if (length(diff) < 3) return(c(solo = mean(solo), multi = mean(multi), diff = NA, low = NA, high = NA, p = NA))
    lower <- t.test(diff, mu = -bound, alternative = "greater")$p.value
    upper <- t.test(diff, mu = bound, alternative = "less")$p.value
    ci <- t.test(diff, conf.level = 0.90)$conf.int
    c(solo = mean(solo), multi = mean(multi), diff = mean(diff), low = ci[1], high = ci[2], p = max(lower, upper))
  }
  checks <- rbind(
    cbind(measure = "Share of duels won", bound = 0.10, as.data.frame(t(tost(wide$won_solo, wide$won_multi, 0.10)))),
    cbind(measure = "Speed coins per duel (RM)", bound = 5, as.data.frame(t(tost(wide$coins_solo, wide$coins_multi, 5)))))
  checks$equivalent <- !is.na(checks$p) & checks$p < 0.05
  write.csv(checks, file.path(out_dir, "speed_duel_check.csv"), row.names = FALSE)
  report <- c(report,
    sprintf("%d pupils had duels in both modes.", nrow(wide)), "",
    "| Measure | Computer | Classmates | Difference (90% CI) | Bound | TOST p | Equivalent? |", "|---|---|---|---|---|---|---|",
    sprintf("| %s | %s | %s | %s [%s, %s] | ±%s | %s | %s |", checks$measure, fmt(checks$solo), fmt(checks$multi),
            fmt(checks$diff), fmt(checks$low), fmt(checks$high), checks$bound, fmt_p(checks$p),
            ifelse(checks$equivalent, "yes", "not shown")), "",
    "Equivalent means duels were as winnable, and paid as many speed coins, against the shadow bots as against",
    "classmates, so the bots' answer speed did not make either mode easier. If not shown, report it as a limitation of RQ2.", "")
} else {
  report <- c(report, "No Speed Duel answers in this data.", "")
}

write.csv(data.frame(
  check = c("all", "complete_pairs", "without_interrupted"),
  estimate = c(main$est, fit_complete$est, fit_finished$est), ci_low = c(main$low, fit_complete$low, fit_finished$low),
  ci_high = c(main$high, fit_complete$high, fit_finished$high), p = c(main$p, fit_complete$p, fit_finished$p),
  n = c(nobs(main$model), nobs(fit_complete$model), nobs(fit_finished$model)), dz = c(dz, NA, NA)),
  file.path(out_dir, "summary.csv"), row.names = FALSE)
writeLines(report, file.path(out_dir, "rq2_report.md"))
cat("RQ2 results written to", file.path(out_dir, "rq2_report.md"), "\n")
