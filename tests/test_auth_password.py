"""User ID + password accounts: create, sign in, lock-outs, reset. Runs the endpoint functions against a temporary database."""
import asyncio
import json
import time
import tempfile
import unittest
from pathlib import Path

from starlette.requests import Request

from market_update import config, db, mail, server


def req(ip="203.0.113.9", headers=None):
    h = [(b"user-agent", b"test"), (b"x-forwarded-for", ip.encode()), (b"host", b"oneview.example")] + [(k.encode(), v.encode()) for k, v in (headers or {}).items()]
    return Request({"type": "http", "method": "POST", "path": "/", "query_string": b"", "scheme": "https", "headers": h, "client": ("127.0.0.1", 1), "server": ("x", 443)})


def call(fn, payload, **kw):
    """(status, body) of an endpoint, whether it answers or raises."""
    try:
        r = asyncio.run(fn(req(**kw), payload))
        return r.status_code, json.loads(r.body), r
    except server.HTTPException as e:
        return e.status_code, {"detail": e.detail}, None


GOOD = {"email": "pat@example.com", "username": "pat.trader", "password": "river-stone-42", "agreed": True}


class PasswordAccounts(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self._db, db.DB_PATH = db.DB_PATH, Path(self.tmp.name) / "t.db"
        self._admins, config.ADMIN_EMAILS = config.ADMIN_EMAILS, {"owner@example.com"}
        self._status, mail.status = mail.status, lambda: {"configured": False}
        for b in (server._login_fails, server._register_hits, server._instant_hits):
            b.clear()

    def tearDown(self):
        db.DB_PATH, config.ADMIN_EMAILS, mail.status = self._db, self._admins, self._status
        self.tmp.cleanup()

    def test_create_then_sign_in_with_id_or_email(self):
        code, body, resp = call(server.auth_register, GOOD)
        self.assertEqual(code, 200); self.assertEqual(body["status"], "instant"); self.assertTrue(body["token"])
        self.assertIn("mu_session=", resp.headers.get("set-cookie", ""))
        self.assertFalse(db.session_verified(body["token"]))                       # the email was never verified
        cred = db.credential("PAT.TRADER")
        self.assertEqual(cred["email"], "pat@example.com")
        self.assertNotIn("river-stone-42", json.dumps(cred))                        # only the hash is stored
        for login in ("pat.trader", "Pat.Trader", "pat@example.com"):
            self.assertEqual(call(server.auth_login, {"login": login, "password": "river-stone-42"})[0], 200, login)

    def test_wrong_password_and_unknown_id_look_the_same(self):
        call(server.auth_register, GOOD)
        a = call(server.auth_login, {"login": "pat.trader", "password": "nope-nope-nope"})
        b = call(server.auth_login, {"login": "nobody", "password": "nope-nope-nope"})
        self.assertEqual((a[0], a[1]), (401, b[1])); self.assertEqual(b[0], 401)

    def test_validation(self):
        bad = [({"email": "nope"}, 400), ({"username": "1ab"}, 400), ({"username": "ab"}, 400), ({"username": "has space"}, 400), ({"password": "short"}, 400),
               ({"password": "password"}, 400), ({"password": "pat.trader"}, 400), ({"agreed": False}, 400)]
        for change, want in bad:
            self.assertEqual(call(server.auth_register, {**GOOD, **change})[0], want, change)
        self.assertIsNone(db.credential("pat@example.com"))

    def test_duplicates(self):
        call(server.auth_register, GOOD)
        self.assertEqual(call(server.auth_register, {**GOOD, "username": "other"})[0], 409)                       # email already has a password
        self.assertEqual(call(server.auth_register, {**GOOD, "email": "sam@example.com", "username": "PAT.trader"})[0], 409)   # User ID taken, any case

    def test_email_only_sign_in_is_closed_for_members(self):
        code, body, _ = call(server.auth_request, {"email": "sam@example.com", "agreed": True})
        self.assertEqual(code, 409); self.assertIn("Create account", body["detail"])                              # no password yet: told to create one
        call(server.auth_register, GOOD)
        code, body, _ = call(server.auth_request, {"email": "pat@example.com", "agreed": True})
        self.assertEqual(code, 409); self.assertIn("password", body["detail"])

    def test_lockout_after_repeated_failures(self):
        call(server.auth_register, GOOD)
        for _ in range(server.LOGIN_FAILS):
            self.assertEqual(call(server.auth_login, {"login": "pat.trader", "password": "wrong-wrong-1"})[0], 401)
        self.assertEqual(call(server.auth_login, {"login": "pat.trader", "password": "river-stone-42"})[0], 429)  # even the right one waits

    def test_forgot_says_the_same_for_anyone_and_reset_works_once(self):
        call(server.auth_register, GOOD)
        known = call(server.auth_forgot, {"login": "pat.trader"})[1]
        unknown = call(server.auth_forgot, {"login": "nobody"}, ip="203.0.113.10")[1]
        self.assertEqual(known, unknown); self.assertNotIn("dev_link", known)       # a public caller never sees the link
        with db.connect() as con:
            token = con.execute("SELECT token FROM signin_tokens WHERE email = 'pat@example.com'").fetchone()["token"]
        self.assertTrue(token.startswith("pw_"))
        old = call(server.auth_login, {"login": "pat.trader", "password": "river-stone-42"})[1]["token"]
        self.assertEqual(call(server.auth_reset, {"token": token, "password": "short"})[0], 400)                  # weak password: link kept
        code, body, _ = call(server.auth_reset, {"token": token, "password": "new-harbour-77"})
        self.assertEqual(code, 200); self.assertTrue(db.session_verified(body["token"]))
        self.assertIsNone(db.session(old) if (db.session(old) or {}).get("logged_in") else None)                  # other devices signed out
        self.assertEqual(call(server.auth_reset, {"token": token, "password": "again-again-88"})[0], 400)         # single use
        self.assertEqual(call(server.auth_login, {"login": "pat.trader", "password": "river-stone-42"})[0], 401)
        self.assertEqual(call(server.auth_login, {"login": "pat.trader", "password": "new-harbour-77"})[0], 200)

    def test_email_and_password_are_enough(self):
        code, body, _ = call(server.auth_register, {"email": "sam@example.com", "password": "quiet-lantern-51", "agreed": True})
        self.assertEqual(code, 200); self.assertTrue(body["token"])
        self.assertEqual(db.credential("sam@example.com")["username"], "sam@example.com")
        self.assertEqual(call(server.auth_login, {"login": "SAM@example.com", "password": "quiet-lantern-51"})[0], 200)
        self.assertEqual(call(server.auth_register, {"email": "sam@example.com", "password": "quiet-lantern-51", "agreed": True})[0], 409)
        self.assertEqual(call(server.auth_register, {"email": "kim@example.com", "password": "kim@example.com", "agreed": True})[0], 400)   # password = email

    def test_welcome_email_goes_once_and_never_breaks_sign_up(self):
        sent = []
        mail.status = lambda: {"configured": True}
        real_send, mail.send = mail.send, lambda to, subject, text, html=None, **kw: sent.append((to, subject, text, html)) or "test"
        try:
            self.assertTrue(asyncio.run(server._send_welcome("sam@example.com")))
            to, subject, text, html = sent[0]
            self.assertEqual(to, "sam@example.com"); self.assertIn("Welcome to OneView", subject)
            for part in (text, html):
                self.assertIn("sam@example.com", part); self.assertIn("Crypto, live 24/7", part); self.assertIn("not financial advice", part)
            self.assertNotIn("password is", text.lower())                                                           # the password is never mailed
            def boom(*a, **k): raise RuntimeError("smtp down")
            mail.send = boom
            self.assertFalse(asyncio.run(server._send_welcome("sam@example.com")))                                  # swallowed, logged
            async def join():                                                                                       # the endpoint itself triggers it
                r = await server.auth_register(req(), {"email": "lee@example.com", "password": "amber-meadow-63", "agreed": True})
                await asyncio.gather(*list(server._bg_tasks)); return r.status_code
            mail.send = lambda to, *a, **k: sent.append((to,)) or "test"
            self.assertEqual(asyncio.run(join()), 200); self.assertEqual(sent[-1][0], "lee@example.com")
        finally:
            mail.send = real_send

    def test_owner_sets_a_password_only_through_the_emailed_link(self):
        code, body, _ = call(server.auth_register, {"email": "owner@example.com", "password": "river-stone-42", "agreed": True})
        self.assertEqual(code, 200); self.assertEqual(body["status"], "confirm"); self.assertNotIn("token", body); self.assertNotIn("dev_link", body)
        self.assertIsNone(db.credential("owner@example.com"))                                                     # nothing is set by the form itself
        self.assertEqual(call(server.auth_login, {"login": "owner@example.com", "password": "river-stone-42"})[0], 401)
        with db.connect() as con:
            token = con.execute("SELECT token FROM signin_tokens WHERE email = 'owner@example.com'").fetchone()["token"]
        code, body, _ = call(server.auth_reset, {"token": token, "password": "copper-harbour-19"})
        self.assertEqual(code, 200); self.assertTrue(body["created"]); self.assertTrue(db.session_verified(body["token"]))
        code, body, _ = call(server.auth_login, {"login": "owner@example.com", "password": "copper-harbour-19"})
        self.assertEqual(code, 200); self.assertTrue(db.session_verified(body["token"]))                          # the owner keeps the admin tools
        code, body, _ = call(server.auth_login, {"login": "pat@example.com", "password": "x" * 9})
        self.assertEqual(code, 401)

    def test_new_account_must_confirm_its_email_before_the_first_sign_in(self):
        sent = []
        mail.status = lambda: {"configured": True}
        real_send, mail.send = mail.send, lambda to, subject, text, html=None, **kw: sent.append((to, subject, text)) or "test"
        try:
            new = {"email": "kim@example.com", "password": "silver-orchard-84", "agreed": True}
            code, body, _ = call(server.auth_register, new)
            self.assertEqual(code, 200); self.assertEqual(body["status"], "verify"); self.assertNotIn("token", body)      # not signed in
            self.assertEqual(sent[-1][0], "kim@example.com"); self.assertIn("Confirm your email", sent[-1][1])
            link = [w for w in sent[-1][2].split() if "/auth/confirm?t=ev_" in w][0]; token = link.split("t=")[1]
            code, body, _ = call(server.auth_login, {"login": "kim@example.com", "password": "silver-orchard-84"})
            self.assertEqual(code, 403); self.assertIn("Confirm your email", body["detail"])                               # right password, still shut
            self.assertEqual(call(server.auth_login, {"login": "kim@example.com", "password": "wrong-wrong-11"})[0], 401)  # a wrong password learns nothing
            # someone else typed this address first: the real owner can still sign up, and the first password dies
            code, body, _ = call(server.auth_register, {**new, "password": "second-choice-55"})
            self.assertEqual(code, 200); self.assertEqual(body["status"], "verify")
            self.assertEqual(asyncio.run(server.auth_confirm(req(), "ev_nope")).status_code, 400)
            async def confirm(t):
                r = await server.auth_confirm(req(), t); await asyncio.gather(*list(server._bg_tasks)); return r
            self.assertEqual(asyncio.run(confirm(token)).status_code, 400)                                                 # the first link died with the first password
            token = [w for w in sent[-1][2].split() if "/auth/confirm?t=ev_" in w][0].split("t=")[1]
            page = asyncio.run(confirm(token))
            self.assertEqual(page.status_code, 200); self.assertIn(b"Email confirmed", page.body)
            self.assertIn("Welcome to OneView", sent[-1][1])                                                               # the welcome email follows confirmation
            self.assertEqual(call(server.auth_login, {"login": "kim@example.com", "password": "silver-orchard-84"})[0], 401)
            self.assertEqual(call(server.auth_login, {"login": "kim@example.com", "password": "second-choice-55"})[0], 200)
            self.assertEqual(asyncio.run(server.auth_confirm(req(), token)).status_code, 200)                              # opening the link twice is harmless
            self.assertEqual(call(server.auth_register, new)[0], 409)                                                      # a confirmed account cannot be replaced
        finally:
            mail.send = real_send

    def test_admin_sends_a_member_a_password_link(self):
        call(server.auth_register, GOOD)
        member = call(server.auth_login, {"login": "pat@example.com", "password": "river-stone-42"})[1]["token"]
        self.assertFalse(db.session_verified(member))                                                             # a member's session is not an admin one
        def as_user(tok, payload):
            r = req(); r._cookies = {server.SESSION_COOKIE: tok}; r.scope["headers"] = list(r.scope["headers"]) + [(b"authorization", ("Bearer " + tok).encode())]
            try:
                out = asyncio.run(server.api_admin_password_link(r, payload)); return out.status_code, json.loads(out.body)
            except server.HTTPException as e:
                return e.status_code, {"detail": e.detail}
        self.assertEqual(as_user(member, {"email": "pat@example.com"})[0], 403)                                   # members cannot use it
        db.ensure_user("owner@example.com"); db.ensure_user("old@example.com")
        owner = server._sign(f"owner@example.com|{time.time() + 3600}"); db.open_session(owner, "owner@example.com", 3600, "t", verified=True)
        self.assertEqual(as_user(owner, {"email": "nobody@example.com"})[0], 404)
        code, body = as_user(owner, {"email": "old@example.com"})
        self.assertEqual(code, 200); self.assertFalse(body["has_password"]); self.assertNotIn("dev_link", body)
        with db.connect() as con:
            token = con.execute("SELECT token FROM signin_tokens WHERE email = 'old@example.com'").fetchone()["token"]
        self.assertEqual(call(server.auth_reset, {"token": token, "password": "maple-window-27"})[0], 200)        # the member sets it themself
        self.assertEqual(call(server.auth_login, {"login": "old@example.com", "password": "maple-window-27"})[0], 200)
        self.assertTrue(as_user(owner, {"email": "pat@example.com"})[1]["has_password"])

if __name__ == "__main__":
    unittest.main()
