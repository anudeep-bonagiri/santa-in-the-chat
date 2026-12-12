#!/usr/bin/env bash
# One step to put Santa in the Chat on a real Linq number.
# Needs LINQ_API_KEY in .env.local. Finds the number, subscribes the webhook,
# stores LINQ_API_KEY / LINQ_NUMBER / LINQ_WEBHOOK_SECRET on Vercel, redeploys.
# Secrets are never printed.
set -euo pipefail
cd "$(dirname "$0")/.."
SITE="${SITE_URL:-https://santa-in-the-chat.vercel.app}"
KEY=$(grep -E '^LINQ_API_KEY=' .env.local | head -1 | cut -d= -f2- | tr -d '[:space:]')
[ -n "$KEY" ] || { echo "LINQ_API_KEY is empty in .env.local"; exit 1; }
API=https://api.linqapp.com/api/partner/v3
AUTH="Authorization: Bearer $KEY"

echo "Phone numbers on the account:"
NUMS=$(curl -s -H "$AUTH" "$API/phone_numbers")
echo "$NUMS" | python3 -c 'import sys,json; d=json.load(sys.stdin); [print(" ", p.get("phone_number"), p.get("line_type"), (p.get("reputation") or {}).get("state")) for p in d.get("phone_numbers",[])]' || { echo "$NUMS" | head -c 300; exit 1; }
NUMBER=$(grep -E '^LINQ_NUMBER=' .env.local | cut -d= -f2- | tr -d '[:space:]' || true)
if [ -z "$NUMBER" ]; then
  NUMBER=$(echo "$NUMS" | python3 -c 'import sys,json; d=json.load(sys.stdin); print(d["phone_numbers"][0]["phone_number"])')
fi
echo "Using number: $NUMBER"

echo "Existing webhook subscriptions:"
curl -s -H "$AUTH" "$API/webhook-subscriptions" | python3 -c 'import sys,json; d=json.load(sys.stdin); subs=d.get("subscriptions", d.get("webhook_subscriptions", d if isinstance(d,list) else [])); [print(" ", s.get("id"), s.get("target_url"), s.get("is_active")) for s in subs]' || true

TARGET="$SITE/api/webhook?version=2026-02-03"
RESP=$(curl -s -X POST "$API/webhook-subscriptions" -H "$AUTH" -H "Content-Type: application/json" \
  -d "{\"target_url\":\"$TARGET\",\"subscribed_events\":[\"message.received\"]}")
SECRET=$(echo "$RESP" | python3 -c 'import sys,json; d=json.load(sys.stdin); print(d.get("signing_secret") or (d.get("data") or {}).get("signing_secret") or "")')
[ -n "$SECRET" ] || { echo "Webhook create failed:"; echo "$RESP" | head -c 400; exit 1; }
echo "Webhook subscribed: $TARGET"

for pair in "LINQ_API_KEY:$KEY" "LINQ_NUMBER:$NUMBER" "LINQ_WEBHOOK_SECRET:$SECRET"; do
  name=${pair%%:*}; val=${pair#*:}
  vercel env rm "$name" production --yes >/dev/null 2>&1 || true
  printf '%s' "$val" | vercel env add "$name" production >/dev/null 2>&1 && echo "Set $name on Vercel"
done
grep -q '^LINQ_WEBHOOK_SECRET=' .env.local || printf 'LINQ_WEBHOOK_SECRET=%s\n' "$SECRET" >> .env.local
sed -i '' "s#^LINQ_NUMBER=.*#LINQ_NUMBER=$NUMBER#" .env.local
vercel deploy --prod --yes 2>&1 | grep -E '^  Production' || true
sleep 3
curl -s "$SITE/api/health"
