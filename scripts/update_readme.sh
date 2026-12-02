#!/usr/bin/env bash
# Rebuilds the progress block in README.md from data/scorecard.csv.
set -euo pipefail
cd "$(dirname "$0")/.."
CSV=data/scorecard.csv
[[ -f "$CSV" ]] || exit 0

block=$(awk -F, '
  NR==1 {next}
  { n++; c+=$3; mb+=$4; mh+=$5; ap+=$6; al+=$7; ac+=$8; as+=$9; tt+=$10; du+=$11
    if ($13=="done") { done++; run++ } else run=0
    rows[n]=sprintf("| %s | %s | %s | %s | %s | %s | %s | %s |", $2, $1, $3, $5, $6, $7, ($10?"✅":"❌"), ($11?"✅":"❌"))
    sc[n]=($13=="done" ? $12"/5" : "missed")
  }
  END {
    printf "**Days logged:** %d / 30 · **Current check-in streak:** %d 🔥\n\n", done, run
    print  "| Track | Month total | Month target |"
    print  "|---|---|---|"
    printf "| Prospects contacted | %d | 250 |\n", c
    printf "| Meetings booked / held | %d / %d | 30 held |\n", mb, mh
    printf "| Britam applications | %d | 4 |\n", ap
    printf "| AI leads / calls / sales | %d / %d / %d | 60 leads |\n", al, ac, as
    printf "| TikTok days | %d | 30 |\n", tt
    printf "| Duolingo days | %d | 30 |\n\n", du
    print  "| Day | Date | Contacts | Meetings | Apps | AI leads | TikTok | Duolingo | Score |"
    print  "|---|---|---|---|---|---|---|---|---|"
    for (i=n; i>=1; i--) { sub(/ \|$/, "", rows[i]); print rows[i] " | " sc[i] " |" }
  }' "$CSV")

awk -v block="$block" '
  /<!-- PROGRESS:START -->/ { print; print block; skip=1; next }
  /<!-- PROGRESS:END -->/   { skip=0 }
  !skip
' README.md > README.md.tmp && mv README.md.tmp README.md
