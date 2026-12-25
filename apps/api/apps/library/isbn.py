"""ISBN normalisation and check digits (module doc §11)."""

from __future__ import annotations

import re

# Whitespace and every dash a pasted ISBN carries: hyphen-minus, U+2010 to U+2015, minus sign.
_SEPARATORS = re.compile(r"[\s\-\u2010-\u2015\u2212]+")
_ISBN_10 = re.compile(r"[0-9]{9}[0-9X]")
_ISBN_13 = re.compile(r"97[89][0-9]{10}")


def normalise_isbn(value: str) -> str:
    return _SEPARATORS.sub("", value).upper()


def is_valid_isbn(isbn: str) -> bool:
    """Whether a normalised ISBN has the right shape and check digit."""
    if _ISBN_10.fullmatch(isbn):
        digits = [10 if char == "X" else int(char) for char in isbn]
        return sum(weight * d for weight, d in zip(range(10, 0, -1), digits, strict=True)) % 11 == 0
    if _ISBN_13.fullmatch(isbn):
        return sum(int(char) * (3 if i % 2 else 1) for i, char in enumerate(isbn)) % 10 == 0
    return False
