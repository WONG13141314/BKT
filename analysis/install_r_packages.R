# R packages for analysis/rq2_engagement.R (R 4.3 or later).
# Run once:  Rscript analysis/install_r_packages.R
lib <- Sys.getenv("R_LIBS_USER")
dir.create(lib, recursive = TRUE, showWarnings = FALSE)
install.packages(c("lme4", "lmerTest", "ordinal"), lib = lib, repos = "https://cloud.r-project.org")
