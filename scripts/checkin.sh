#!/usr/bin/env bash
# Evening check-in: asks about your day, writes logs/<date>.md, updates the
# public scorecard + README, records money privately, then commits and pushes.
#
# Usage: scripts/checkin.sh            # logs today (before 04:00 EAT logs yesterday)
#        scripts/checkin.sh 2026-12-05 # log a specific date
set -euo pipefail
export TZ=Africa/Nairobi
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

START=2026-12-02
# Daily targets (keep in sync with GOALS.md)
T_CONTACTS=10
T_MEETINGS=1
T_AI_LEADS=3

if [[ -n "${1:-}" ]]; then
  TODAY="$1"
elif (( 10#$(date +%H) < 4 )); then
  TODAY="$(date -d yesterday +%F)"   # late-night check-in counts for the previous day
else
  TODAY="$(date +%F)"
fi
DAY=$(( ( $(date -d "$TODAY" +%s) - $(date -d "$START" +%s) ) / 86400 + 1 ))
LOG="logs/$TODAY.md"

git pull --rebase --quiet 2>/dev/null || echo "(could not pull; continuing offline)"

if [[ -f "$LOG" ]] && ! grep -q "MISSED" "$LOG"; then
  read -rp "A log for $TODAY already exists. Overwrite it? [y/N] " ow
  [[ "$ow" =~ ^[Yy]$ ]] || exit 0
fi

ask() { local v; read -rp "$1 " v; echo "$v"; }
num() {
  local v
  while true; do
    read -rp "$1 " v; v="${v:-0}"; v="${v//,/}"
    [[ "$v" =~ ^[0-9]+$ ]] && { echo "$v"; return; }
    echo "  -> numbers only, please" >&2
  done
}
yn() { local v; read -rp "$1 [y/n] " v; [[ "$v" =~ ^[Yy] ]] && echo 1 || echo 0; }

echo "=== Day $DAY check-in ($TODAY) ==="
echo "--- Britam ---"
contacts=$(num "Prospects contacted (calls/WhatsApp/visits):")
booked=$(num "New meetings booked:")
meetings=$(num "Needs-analysis meetings held:")
apps=$(num "Applications submitted:")
api=$(num "API submitted today in KES (PRIVATE):")
echo "--- AI lessons ---"
ai_leads=$(num "New AI leads / DMs / inquiries:")
ai_calls=$(num "Discovery calls held:")
ai_sales=$(num "Seats / clients sold:")
echo "--- Habits ---"
tiktok=$(yn "TikTok posted?")
tt_topic=$(ask "TikTok topic or link (Enter to skip):")
duo=$(yn "Duolingo Chinese 30 min done?")
echo "--- Money (PRIVATE, never committed) ---"
inc_britam=$(num "Britam commission received today, KES:")
inc_ai=$(num "AI lessons income today, KES:")
ad_spend=$(num "Ad spend today, KES:")
echo "--- Reflection (PUBLIC: no client names!) ---"
win=$(ask "Biggest win:")
blocker=$(ask "Biggest blocker:")
t1=$(ask "Tomorrow priority #1:")
t2=$(ask "Tomorrow priority #2:")
t3=$(ask "Tomorrow priority #3:")

# Score out of 5
score=0
(( contacts >= T_CONTACTS )) && score=$((score+1))
(( meetings >= T_MEETINGS || booked >= 2 )) && score=$((score+1))
(( ai_leads >= T_AI_LEADS )) && score=$((score+1))
(( tiktok )) && score=$((score+1))
(( duo )) && score=$((score+1))

mark() { (( $1 )) && echo "✅" || echo "❌"; }
hit()  { (( $1 >= $2 )) && echo "✅" || echo "❌"; }

mkdir -p logs data private
cat > "$LOG" <<EOF
# Day $DAY: $TODAY

**Score: $score/5**

## Britam
| Metric | Today | Target |
|---|---|---|
| Prospects contacted | $contacts | $T_CONTACTS $(hit "$contacts" $T_CONTACTS) |
| Meetings booked | $booked | 2 |
| Meetings held | $meetings | $T_MEETINGS $(hit "$meetings" $T_MEETINGS) |
| Applications submitted | $apps | 1/week |

## AI lessons
| Metric | Today | Target |
|---|---|---|
| New leads | $ai_leads | $T_AI_LEADS $(hit "$ai_leads" $T_AI_LEADS) |
| Discovery calls | $ai_calls | - |
| Sales | $ai_sales | - |

## Habits
- TikTok: $(mark "$tiktok") ${tt_topic}
- Duolingo Chinese (30 min): $(mark "$duo")

## Reflection
- **Win:** ${win:--}
- **Blocker:** ${blocker:--}

## Tomorrow
1. ${t1:--}
2. ${t2:--}
3. ${t3:--}
EOF

upsert() { # file header row date
  local f="$1" header="$2" row="$3" d="$4"
  [[ -f "$f" ]] || echo "$header" > "$f"
  grep -v "^$d," "$f" > "$f.tmp" || true
  echo "$row" >> "$f.tmp"
  { head -1 "$f.tmp"; tail -n +2 "$f.tmp" | sort; } > "$f"
  rm -f "$f.tmp"
}

upsert data/scorecard.csv \
  "date,day,contacts,meetings_booked,meetings_held,applications,ai_leads,ai_calls,ai_sales,tiktok,duolingo,score,status" \
  "$TODAY,$DAY,$contacts,$booked,$meetings,$apps,$ai_leads,$ai_calls,$ai_sales,$tiktok,$duo,$score,done" "$TODAY"

upsert private/money.csv \
  "date,api_kes,britam_income_kes,ai_income_kes,ad_spend_kes" \
  "$TODAY,$api,$inc_britam,$inc_ai,$ad_spend" "$TODAY"

bash scripts/update_readme.sh

# Private progress (terminal only)
awk -F, 'NR>1 {api+=$2; b+=$3; a+=$4; ad+=$5}
  END {
    printf "\n--- PRIVATE month-to-date ---\n"
    printf "API submitted:   KES %\047d / 300,000 (%d%%)\n", api, api*100/300000
    printf "Britam income:   KES %\047d\n", b
    printf "AI income:       KES %\047d\n", a
    printf "Total income:    KES %\047d / 100,000 (%d%%)\n", b+a, (b+a)*100/100000
    printf "Ad spend:        KES %\047d\n", ad
  }' private/money.csv

git add logs data README.md
git commit --quiet -m "Day $DAY ($TODAY): score $score/5" && echo "Committed Day $DAY."
git push --quiet && echo "Pushed. Streak alive. 🔥"
