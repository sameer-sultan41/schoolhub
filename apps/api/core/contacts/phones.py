"""Phone numbers in one comparable form (E.164), for dedupe and matching.

"0300 1234567", "92300-1234567" and "+923001234567" are one number to a school and
must compare equal. `phonenumbers` (a port of Google's phone number library) parses
them: a national number takes the default region's country code and drops its
trunk prefix.
"""

from __future__ import annotations

import re

import phonenumbers
from django.conf import settings

# What people type between digits; stripped from a number the library cannot read.
_PUNCTUATION = re.compile(r"[\s.()\-]")


def normalize_phone(raw: str, *, region: str | None = None) -> str:
    """``raw`` as E.164, or with only its punctuation removed when it is not a possible number.

    ``region`` defaults to ``settings.PHONE_DEFAULT_REGION``.
    """
    stripped = _PUNCTUATION.sub("", raw.strip())
    if not stripped:
        return stripped
    try:
        number = phonenumbers.parse(stripped, region or settings.PHONE_DEFAULT_REGION)
    except phonenumbers.NumberParseException:
        return stripped
    if not phonenumbers.is_possible_number(number):
        return stripped
    return phonenumbers.format_number(number, phonenumbers.PhoneNumberFormat.E164)
