"""Replace the full-access Resend key in .env with a sending-only one, with nothing to copy or paste.

Creates a key that can only send from shayankhursheed.com, saves it, restarts OneView, and only then deletes the old key
in Resend. Stops at the first problem and leaves the old key working. No key is ever printed."""
import os
import subprocess
import time
from pathlib import Path

import requests

API, DOMAIN = "https://api.resend.com", "shayankhursheed.com"
ENV = Path(__file__).resolve().parent.parent / ".env"
lines = ENV.read_text().splitlines()
old = next((ln.split("=", 1)[1].strip() for ln in lines if ln.startswith("MU_ACCOUNT_RESEND_KEY=")), "")
if not old:
    raise SystemExit("Nothing changed: no Resend key is saved yet.")


def call(method: str, path: str, key: str, **kw) -> requests.Response:
    return requests.request(method, API + path, headers={"Authorization": f"Bearer {key}"}, timeout=20, **kw)


r = call("GET", "/domains", old)
if r.status_code == 401 and "restricted" in r.text:
    raise SystemExit("Nothing to do: the saved key is already sending-only.")
if not r.ok:
    raise SystemExit(f"Nothing changed: Resend did not accept the saved key (answer {r.status_code}).")
dom = next((d["id"] for d in r.json().get("data", []) if d["name"] == DOMAIN), None)
keys = call("GET", "/api-keys", old).json().get("data", [])
if not dom or len(keys) != 1:
    raise SystemExit(f"Nothing changed: expected one key and the domain {DOMAIN}, found {len(keys)} keys. Tell Claude this message.")
r = call("POST", "/api-keys", old, json={"name": "OneView sending only", "permission": "sending_access", "domain_id": dom})
new = r.json().get("token") if r.ok else None
if not new:
    raise SystemExit(f"Nothing changed: Resend did not create the new key (answer {r.status_code}).")
time.sleep(2)
chk = call("GET", "/domains", new)
if not (chk.status_code == 401 and "restricted" in chk.text):
    raise SystemExit("The new key did not come back as sending-only, so the old one was kept. Tell Claude this message.")
tmp = ENV.with_name(".env.tmp")
with os.fdopen(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w") as f:
    f.write("\n".join(f"MU_ACCOUNT_RESEND_KEY={new}" if ln.startswith("MU_ACCOUNT_RESEND_KEY=") else ln for ln in lines) + "\n")
os.replace(tmp, ENV)
print("New sending-only key saved. Restarting OneView…")
ok = subprocess.run(["launchctl", "kickstart", "-k", f"gui/{os.getuid()}/com.oneview.server"]).returncode == 0
up = False
for _ in range(45):
    time.sleep(1)
    try:
        up = requests.get("http://127.0.0.1:8000/healthz", timeout=3).ok
    except requests.RequestException:
        up = False
    if up:
        break
if not (ok and up):
    raise SystemExit("The new key is saved, but OneView did not come back in time. The old key was kept. Tell Claude this message.")
d = call("DELETE", f"/api-keys/{keys[0]['id']}", old)
print("Done. OneView is running with the new key" + (", and the old key is deleted." if d.ok else f", but the old key could not be deleted (answer {d.status_code}). Delete it in Resend."))
