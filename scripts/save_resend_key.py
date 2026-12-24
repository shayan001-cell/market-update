"""Save the Resend key you just copied (from the clipboard) into .env. The key is never printed. Running it again replaces the old one."""
import os
import re
import subprocess
from pathlib import Path

import requests

key = subprocess.run(["pbpaste"], capture_output=True, text=True).stdout.strip()
if not re.fullmatch(r"re_[A-Za-z0-9_]{20,}", key):
    raise SystemExit("Not saved: the clipboard does not hold a Resend key. Press Copy key in Resend, then run this again.")
r = requests.get("https://api.resend.com/domains", headers={"Authorization": f"Bearer {key}"}, timeout=20)
restricted = r.status_code == 401 and "restricted" in r.text
if r.status_code != 200 and not restricted:
    raise SystemExit(f"Not saved: Resend did not accept this key (answer {r.status_code}). Create a new key and copy it again.")
env = Path(__file__).resolve().parent.parent / ".env"
keep = [ln for ln in env.read_text().splitlines() if not ln.startswith(("MU_ACCOUNT_RESEND_KEY=", "MU_ACCOUNT_MAIL_FROM="))]
tmp = env.with_name(".env.tmp")
fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
with os.fdopen(fd, "w") as f:
    f.write("\n".join([*keep, f"MU_ACCOUNT_RESEND_KEY={key}", "MU_ACCOUNT_MAIL_FROM=OneView <oneview@shayankhursheed.com>"]) + "\n")
os.replace(tmp, env)
subprocess.run(["pbcopy"], input="", text=True)
print("Saved. Access:", "sending only (good)" if restricted else "FULL ACCESS: a sending-only key would be safer")
