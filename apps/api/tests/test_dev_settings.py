"""`config.settings.dev` never sends email to a real server."""

from __future__ import annotations

import importlib
import sys
from types import ModuleType
from unittest import mock

from django.core.exceptions import ImproperlyConfigured
from django.test import SimpleTestCase


def _load_dev_settings(email_host: str) -> ModuleType:
    """A fresh import of `config.settings.dev`, sending over SMTP to `email_host`."""
    from config.settings import base

    with (
        mock.patch.object(base.env, "ENVIRON", {"EMAIL_HOST": email_host}),
        mock.patch.multiple(
            base,
            EMAIL_BACKEND="django.core.mail.backends.smtp.EmailBackend",
            # dev.py extends these two in place, and the running tests share them.
            INSTALLED_APPS=[*base.INSTALLED_APPS],
            SPECTACULAR_SETTINGS={**base.SPECTACULAR_SETTINGS},
        ),
    ):
        sys.modules.pop("config.settings.dev", None)
        try:
            return importlib.import_module("config.settings.dev")
        finally:
            sys.modules.pop("config.settings.dev", None)


class DevelopmentEmailTests(SimpleTestCase):
    def test_mailpit_is_accepted(self) -> None:
        self.assertEqual(_load_dev_settings("mailpit").EMAIL_HOST, "mailpit")

    def test_a_real_mail_server_is_refused(self) -> None:
        with self.assertRaisesMessage(ImproperlyConfigured, "local Mailpit"):
            _load_dev_settings("smtp.example.com")
