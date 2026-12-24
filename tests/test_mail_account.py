"""Account emails use the site's own domain when it is set up, and fall back to the normal sender when it fails."""
import os
import unittest
from unittest import mock

from market_update import mail

ON = {"MU_ACCOUNT_RESEND_KEY": "re_test", "MU_ACCOUNT_MAIL_FROM": "OneView <oneview@example.com>", "MU_MAIL_FROM": "Desk <desk@example.org>"}


class AccountMail(unittest.TestCase):
    def test_not_set_up_uses_the_normal_sender(self):
        with mock.patch.dict(os.environ, {"MU_ACCOUNT_RESEND_KEY": "", "MU_ACCOUNT_MAIL_FROM": ""}), mock.patch.object(mail, "send", return_value="smtp") as s, mock.patch.object(mail.requests, "post") as post:
            self.assertEqual(mail.send_account("a@example.com", "s", "t", "h"), "smtp")
        s.assert_called_once(); post.assert_not_called()

    def test_own_domain(self):
        with mock.patch.dict(os.environ, ON), mock.patch.object(mail, "send") as s, mock.patch.object(mail.requests, "post", return_value=mock.Mock(status_code=200, text="")) as post:
            self.assertEqual(mail.send_account("a@example.com", "s", "t", f'<img src="cid:{mail.LOGO_CID}">'), "own-domain")
        s.assert_not_called(); body = post.call_args.kwargs["json"]
        self.assertEqual((body["from"], body["to"], body["reply_to"]), ("OneView <oneview@example.com>", ["a@example.com"], "desk@example.org"))
        self.assertNotIn("cid:", body["html"])

    def test_refusal_or_outage_falls_back(self):
        for kw in ({"return_value": mock.Mock(status_code=429, text="daily limit")}, {"side_effect": OSError("down")}):
            with mock.patch.dict(os.environ, ON), mock.patch.object(mail, "send", return_value="smtp") as s, mock.patch.object(mail.requests, "post", **kw):
                self.assertEqual(mail.send_account("a@example.com", "s", "t"), "smtp"); s.assert_called_once()


if __name__ == "__main__":
    unittest.main()
