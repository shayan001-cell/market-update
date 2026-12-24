"""Is the own-domain sender ready? Prints the settings (never the key) and the domain records. Sends nothing unless --to is given."""
import argparse
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from market_update import mail  # noqa: E402

ap = argparse.ArgumentParser(); ap.add_argument("--to", help="send one test email to this address"); a = ap.parse_args()
s = mail.account_sender()
print("sender:", s[1] if s else "not set up (add MU_ACCOUNT_RESEND_KEY and MU_ACCOUNT_MAIL_FROM to .env)")
dom = s[1].split("@")[-1] if s else "shayankhursheed.com"
for kind, host in (("MX", "send"), ("TXT", "send"), ("TXT", "resend._domainkey"), ("TXT", "_dmarc")):
    out = subprocess.run(["dig", "+short", kind, f"{host}.{dom}"], capture_output=True, text=True).stdout.strip()
    print(f"{kind:4}{host}.{dom}:", "found" if out else "missing")
if a.to:
    if not s:
        sys.exit("not sent: the sender is not set up")
    mail._send_own_domain(a.to, "OneView test email", "This is a test from OneView's own domain. Nothing to do.", None)
    print("sent")
