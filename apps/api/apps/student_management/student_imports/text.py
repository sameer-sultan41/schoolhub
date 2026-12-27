"""Comparing what two people typed: names, phones and ID numbers."""

from __future__ import annotations

import re
import unicodedata

# Marks an editor or a web page leaves in text. They show as nothing and make equal names differ.
_DIRECTION_MARKS = dict.fromkeys(
    [0x200B, 0x200E, 0x200F, *range(0x202A, 0x202F), *range(0x2066, 0x206A), 0xFEFF]
)
# An Arabic keyboard's letter for the Urdu one, and the joiner that only changes how letters meet.
_SAME_LETTER = str.maketrans({"ي": "ی", "ى": "ی", "ك": "ک", "ه": "ہ", "\u200c": None})

#: Drops the country code or the leading zero, which people write either way.
_PHONE_DIGITS = 9
_MIN_ID_DIGITS = 5

_SCIENTIFIC = re.compile(r"\d(\.\d+)?[eE]\+\d+")
_WHOLE_FLOAT = re.compile(r"(\d+)\.0")


def tidy(text: str) -> str:
    """The text without invisible direction marks or repeated spaces."""
    return " ".join(text.translate(_DIRECTION_MARKS).split())


def name_key(*parts: str) -> str:
    """One key for a name however it is spaced, capitalised or typed in Urdu or Arabic letters."""
    joined = unicodedata.normalize("NFKC", " ".join(parts))
    return tidy(joined.translate(_SAME_LETTER)).casefold()


def phone_key(phone: str) -> str:
    digits = "".join(
        str(unicodedata.digit(character)) for character in phone if character.isdigit()
    )
    return digits[-_PHONE_DIGITS:]


def id_key(number: str) -> str:
    """`35202-1234567-1` and `3520212345671` are one ID. Blank for a filler such as `N/A` or `0`,
    which would make everybody who has it one person."""
    normal = unicodedata.normalize("NFKC", number)
    digits = [character for character in normal if character.isdigit()]
    if len(digits) < _MIN_ID_DIGITS or len(set(digits)) == 1:
        return ""
    return "".join(character for character in normal if character.isalnum()).casefold()


def has_number(text: str) -> bool:
    """False for a filler such as `N/A`, `-` or `0`."""
    return any(character.isdigit() and unicodedata.digit(character) for character in text)


def whole_number(text: str) -> str:
    """Excel may hand a long number over as `3520212345671.0`."""
    match = _WHOLE_FLOAT.fullmatch(text)
    return match[1] if match else text


def lost_digits(text: str) -> bool:
    """Excel shortened a long number to `3.52E+12`, so its last digits are gone."""
    return _SCIENTIFIC.fullmatch(text) is not None
