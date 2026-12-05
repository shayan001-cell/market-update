#!/usr/bin/env bash
# OneView watchdog (launchd, every 2 minutes). It never spawns long-running processes itself, because launchd
# kills a periodic job's children when the job ends. It only (1) starts the KeepAlive agents when the server or
# the tunnel is not running, and (2) publishes the tunnel's current address when it has changed.
set -uo pipefail
cd "$(dirname "$0")/.."
source ~/.zshrc >/dev/null 2>&1 || true
LOG=/tmp/mu-watchdog.log
log() { echo "$(date '+%Y-%m-%d %H:%M:%S') $*" >> "$LOG"; }
UIDN=$(id -u)
if ! curl -sf -m 5 http://127.0.0.1:8000/healthz >/dev/null; then
  launchctl load ~/Library/LaunchAgents/com.oneview.server.plist 2>/dev/null; launchctl kickstart -k "gui/$UIDN/com.oneview.server" 2>/dev/null
  log "server not answering: launchd agent started"; sleep 10
fi
# One-shot requests dropped into output/ (gitignored) by an admin or an assistant working on the folder:
#   output/.restart-server        restart the server (e.g. after a new key in .env); the file is removed
#   output/.gh-secret-NAME        set repository secret NAME to the file's contents, then delete the file
RESTARTED=""
if [ -f output/.restart-server ]; then
  rm -f output/.restart-server
  launchctl kickstart -k "gui/$UIDN/com.oneview.server" 2>/dev/null && log "restart requested: server restarted" && RESTARTED=1
fi
for f in output/.gh-secret-*; do
  [ -f "$f" ] || continue
  name="${f##*/.gh-secret-}"
  if gh secret set "$name" --repo "${MU_REPO:-shayan001-cell/market-update}" < "$f" >/dev/null 2>&1; then log "secret $name set on GitHub"; else log "secret $name: gh secret set failed"; fi
  rm -f "$f"
done
[ -n "${MU_PUBLIC_API:-}" ] && exit 0
# The permanent address (Tailscale Funnel) wins whenever it answers; the Cloudflare quick tunnel is the fallback.
REPO="${MU_REPO:-shayan001-cell/market-update}"
FUNNEL=$(cat output/tv_webhook_base.txt 2>/dev/null || true)
# This Mac's own DNS can fail on the Funnel name while the rest of the world reaches it fine (2026-10-26): when the
# normal check fails, ask public DNS for the address and test it directly before declaring the Funnel down.
funnel_ok() {
  curl -sf -m 10 "$FUNNEL/healthz" >/dev/null && return 0
  local host ip
  host=${FUNNEL#https://}; host=${host%%/*}
  for ip in $(dig +short "$host" @1.1.1.1 2>/dev/null | grep -E '^[0-9.]+$' | head -2); do
    if curl -sf -m 10 --resolve "$host:443:$ip" "$FUNNEL/healthz" >/dev/null; then log "permanent address answers via $ip but this Mac cannot resolve it: local DNS fault, address left as is"; return 0; fi
  done
  return 1
}
REC=/tmp/mu-tunnel-url.txt            # the address this script believes GitHub has
FAILS=/tmp/mu-funnel-fails            # checks the permanent address has missed in a row
PAGE="${MU_PAGE_URL:-https://shayan001-cell.github.io/market-update}"
# gh has no time limit of its own: on a flapping network one call hung for 20 minutes (2026-11-16).
t() { perl -e 'alarm shift; exec @ARGV' "$@"; }
publish() {   # all three steps or nothing counts: a half-finished publish must never be recorded as done
  t 60 gh variable set MU_API_URL --body "$1" --repo "$REPO" >/dev/null 2>&1 && t 60 gh variable set MU_APP_URL --body "$1" --repo "$REPO" >/dev/null 2>&1 && t 60 gh workflow run build.yml --repo "$REPO" >/dev/null 2>&1
}
if [ -n "$FUNNEL" ] && funnel_ok; then
  rm -f "$FAILS"
  # The record can be wrong (a publish that GitHub took but reported as failed, 2026-11-16). Every 15 minutes read
  # the address the public page really hands to browsers and publish again when it is not the permanent one.
  if [ "$FUNNEL" = "$(cat "$REC" 2>/dev/null || true)" ] && [ -n "$(find "$REC" -mmin +15 2>/dev/null)" ]; then
    LIVE=$(curl -sf -m 8 "$PAGE/api.json?t=$(date +%s)" | grep -a -o '"api": *"[^"]*"' | grep -a -o 'https://[^"]*' || true)
    if [ -n "$LIVE" ] && [ "$LIVE" != "$FUNNEL" ]; then log "public page points at $LIVE, not the permanent address: publishing again"; rm -f "$REC"; else touch "$REC"; fi
  fi
  if [ "$FUNNEL" != "$(cat "$REC" 2>/dev/null || true)" ]; then
    if publish "$FUNNEL"; then
      echo "$FUNNEL" > "$REC"
      log "permanent address $FUNNEL answering: published, page rebuild started"
    else
      rm -f "$REC"
      log "permanent address $FUNNEL answering but NOT published: gh cannot reach GitHub (run: gh auth login)"
    fi
  fi
  exit 0
fi
# The permanent address only fails here because the server behind it is down (just restarted, still starting):
# then there is nothing to switch to. Fall back to the Cloudflare tunnel only when the server itself answers.
if [ -n "$RESTARTED" ] || ! curl -sf -m 5 http://127.0.0.1:8000/healthz >/dev/null; then
  [ -n "$FUNNEL" ] && log "permanent address not answering while the server starts: address left as is"
  exit 0
fi
# One missed check is usually this Mac's network blinking, and switching address costs every user a page rebuild.
# Only fall back once the permanent address has missed three checks in a row (about six minutes).
if [ -n "$FUNNEL" ]; then
  N=$(( $(cat "$FAILS" 2>/dev/null || echo 0) + 1 )); echo "$N" > "$FAILS"
  if [ "$N" -lt 3 ]; then log "permanent address missed check $N of 3: address left as is"; exit 0; fi
fi
[ -n "$FUNNEL" ] && log "permanent address $FUNNEL not answering: falling back to the Cloudflare tunnel"
if ! pgrep -f "cloudflared tunnel" >/dev/null; then
  : > /tmp/mu-tunnel.log
  launchctl load ~/Library/LaunchAgents/com.oneview.tunnel.plist 2>/dev/null; launchctl kickstart -k "gui/$UIDN/com.oneview.tunnel" 2>/dev/null
  log "tunnel not running: launchd agent started"; sleep 15
elif tail -30 /tmp/mu-tunnel.log 2>/dev/null | grep -q "Tunnel not found"; then
  : > /tmp/mu-tunnel.log
  launchctl kickstart -k "gui/$UIDN/com.oneview.tunnel" 2>/dev/null || { pkill -f "cloudflared tunnel"; launchctl load ~/Library/LaunchAgents/com.oneview.tunnel.plist 2>/dev/null; }
  log "tunnel forgotten by Cloudflare: restarted"; sleep 15
fi
CUR=$(grep -a -o "https://[a-z0-9-]*\.trycloudflare\.com" /tmp/mu-tunnel.log | tail -1 || true)
PUB=$(cat "$REC" 2>/dev/null || true)
case "$CUR" in https://*.trycloudflare.com) ;; *) CUR="" ;; esac     # only ever publish a real tunnel address
if [ -n "$CUR" ] && [ "$CUR" != "$PUB" ]; then
  if publish "$CUR"; then
    echo "$CUR" > "$REC"                               # recorded only once GitHub really has it, so a failed publish is retried
    log "tunnel address changed to $CUR: published, page rebuild started"
  else
    rm -f "$REC"                                       # GitHub may hold either address now: whichever is right gets published next run
    log "tunnel address $CUR NOT published: gh cannot reach GitHub (run: gh auth login)"
  fi
fi
