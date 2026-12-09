#!/usr/bin/env bash
# Check that the rules in firebase/database.rules.json hold, by sending real
# requests to a database that has them. The rules are the only thing that keeps a
# stranger from changing someone else's shared match, so this must pass before the
# app ships, and again after any change to the rules.
#
# Usage: tools/check-rules.sh https://<db> [query]
#   query is appended to every request URL, e.g. '?ns=demo-callscore' for a local
#   emulator.
#
# The checks run in order and build on each other: check 2 claims the id, and the
# proof that check 4 stores is the one checks 6 and 7 try to reuse. The rules let
# nobody delete owners/<id> or proof/<id>, so each run leaves about 200 bytes
# behind; the last check deletes the pub data the run made.
#
# One case cannot be checked from outside, because no client can time a request to
# the server's millisecond: a write that lands in the same millisecond as the
# owner's last one, which the rules refuse by requiring that the stored proof is not
# already now.
set -euo pipefail

if [ $# -lt 1 ] || [ $# -gt 2 ]; then
  echo "usage: $0 https://<db> [query]" >&2
  exit 2
fi
DB="${1%/}"
QUERY="${2-}"

# URL-safe random strings, made the way the app makes them. 15 bytes give 20
# characters and 24 give 32, so base64 adds no padding, but strip it anyway.
rand() { head -c "$1" /dev/urandom | base64 | tr '+/' '-_' | tr -d '=\n'; }
ID="$(rand 15)"
KEY="$(rand 24)"
OTHER_KEY="$(rand 24)"

SV='{".sv":"timestamp"}'
# The proof that goes with every change under pub/<id>: the server time, at a path
# named by the secret key.
P="\"proof/$ID/$KEY\":$SV"

# record [field=json...]: the valid live record LIVE, with the named fields
# replaced. Each bad-shape check changes one field only, so a refusal can only come
# from that field. "last" is the closing field (t on live, fin on history), and
# "extra" is added after it.
record() {
  local p='"AB"' fs='"A"' fmt='{"kind":"unlimited"}' n='{"A":"Петя","B":""}'
  local last="\"t\":$SV" extra=''
  # A bare "local", with no fields given, would print the variables instead.
  if [ $# -gt 0 ]; then local "$@"; fi
  printf '{"v":1,"id":"m1","p":%s,"fs":%s,"fmt":%s,"sw":false,"ae":false,"end":false,"n":%s,%s%s}' \
    "$p" "$fs" "$fmt" "$n" "$last" "$extra"
}
LIVE="$(record)"
LONG_P="$(printf '%*s' 4001 '' | tr ' ' A)"
LONG_NAME="$(printf '%*s' 41 '' | tr ' ' x)"
# Names are typed in Cyrillic, two bytes each in UTF-8. The rules allow 40
# characters; if the database counted bytes, a name over 20 letters would fail.
CYRILLIC_NAME="$(printf 'Я%.0s' {1..40})"
LONG_MATCH_ID="$(printf '%*s' 41 '' | tr ' ' m)"

# owner_live RECORD: the body the phone sends, the proof and a live record in one
# PATCH at the root.
owner_live() { printf '{%s,"pub/%s/live":%s}' "$P" "$ID" "$1"; }

passed=0
failed=0

# check NAME EXPECTED METHOD PATH [BODY]: send one request, compare its status code.
check() {
  local name="$1" want="$2" method="$3" path="$4" got
  local args=(-s -o /dev/null -w '%{http_code}' -X "$method")
  if [ $# -ge 5 ]; then
    args+=(--data-raw "$5")
  fi
  # curl prints 000 when it cannot reach the server. Count that as a failed check
  # instead of letting set -e stop the run, so the summary still comes out.
  got="$(curl "${args[@]}" "$DB$path$QUERY")" || true
  if [ "$got" = "$want" ]; then
    echo "ok   $name"
    passed=$((passed + 1))
  else
    echo "FAIL $name: expected $want, got $got"
    failed=$((failed + 1))
  fi
}

check "1 writing to an unclaimed id is refused" 401 PATCH /.json "$(owner_live "$LIVE")"
check "2 claim" 200 PUT "/owners/$ID.json" "\"$KEY\""
check "3 second claim refused" 401 PUT "/owners/$ID.json" "\"$OTHER_KEY\""
check "4 owner writes live (confirms both assumptions)" 200 PATCH /.json "$(owner_live "$LIVE")"
check "5 anyone reads live" 200 GET "/pub/$ID.json"
check "6 no proof after a correct one" 401 PATCH /.json "{\"pub/$ID/live\":$LIVE}"
check "7 only a timestamp it can name" 401 PATCH /.json "{\"proof/$ID/t\":$SV,\"pub/$ID/live\":$LIVE}"
check "8 wrong key in the path" 401 PATCH /.json "{\"proof/$ID/$OTHER_KEY\":$SV,\"pub/$ID/live\":$LIVE}"
check "9 proof branch can't be replaced: proof/<id>" 401 PUT "/proof/$ID.json" '{}'
check "9 proof branch can't be replaced: proof" 401 PUT /proof.json '{}'
check "10 links can't be listed" 401 GET /pub.json
check "11 keys can't be read: owners/<id>" 401 GET "/owners/$ID.json"
check "11 keys can't be read: proof/<id>" 401 GET "/proof/$ID.json"
check "12 empty match and empty names accepted" 200 PATCH /.json \
  "$(owner_live "$(record p='""' n='{"A":"","B":""}')")"
check "12 a name of 40 Cyrillic letters accepted" 200 PATCH /.json \
  "$(owner_live "$(record n="{\"A\":\"$CYRILLIC_NAME\",\"B\":\"\"}")")"
check "13 bad shape refused: p AXB" 401 PATCH /.json "$(owner_live "$(record p='"AXB"')")"
check "13 bad shape refused: fs C" 401 PATCH /.json "$(owner_live "$(record fs='"C"')")"
check "13 bad shape refused: extra x" 401 PATCH /.json "$(owner_live "$(record extra=',"x":1')")"
check "13 bad shape refused: fmt kind chess" 401 PATCH /.json \
  "$(owner_live "$(record fmt='{"kind":"chess"}')")"
check "13 bad shape refused: n a string" 401 PATCH /.json "$(owner_live "$(record n='"x"')")"
check "13 bad shape refused: history entry p AXB" 401 PATCH /.json \
  "{$P,\"pub/$ID/history\":{\"m1\":$(record p='"AXB"' last='"fin":1')}}"
check "14 over the limits refused: p of 4001" 401 PATCH /.json \
  "$(owner_live "$(record p="\"$LONG_P\"")")"
check "14 over the limits refused: 41-character name" 401 PATCH /.json \
  "$(owner_live "$(record n="{\"A\":\"$LONG_NAME\",\"B\":\"\"}")")"
check "14 over the limits refused: 41-character history key" 401 PATCH /.json \
  "{$P,\"pub/$ID/history/$LONG_MATCH_ID\":$(record last='"fin":1')}"
check "15 owner writes history" 200 PATCH /.json \
  "{$P,\"pub/$ID/history\":{\"m1\":$(record last='"fin":1')}}"
check "16 unknown child under the link refused" 401 PATCH /.json "{$P,\"pub/$ID/junk\":1}"
check "16 link replaced by a string refused" 401 PATCH /.json "{$P,\"pub/$ID\":\"x\"}"
check "16 history replaced by a string refused" 401 PATCH /.json "{$P,\"pub/$ID/history\":\"x\"}"
# Deletes skip .validate, so only the write rule stands in the way of this one.
check "17 stranger's delete refused (no proof)" 401 PATCH /.json "{\"pub/$ID\":null}"
check "17 owner deletes (cleanup)" 200 PATCH /.json "{$P,\"pub/$ID\":null}"

total=$((passed + failed))
if [ "$failed" -gt 0 ]; then
  echo "$failed of $total checks failed"
  exit 1
fi
echo "all $total checks passed"
