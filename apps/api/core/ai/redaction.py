"""Pseudonymization: a name leaves the backend only as a stable alias.

A feature's context builder swaps each identity for an alias (``Cashier-1``)
before the prompt is built, and the gateway swaps the aliases back in the
output once it has been validated (ai-governance.md §1.2). The map lives in
this object, for one request, and never leaves the backend.
"""

from __future__ import annotations

import re

_KIND = re.compile(r"^[A-Z][A-Za-z]*$")

#: What may stand between the digits of one number, Unicode's dashes and minus sign included.
_SEPARATOR = r"[ ()./_\u2010-\u2015\u2212-]"

#: A character that, touching an alias, makes it part of a longer word.
_JOINING = r"[\w-]"

#: Each named group is an alias kind. The unnamed branch, a range of years, is left as typed.
_CONTACT = re.compile(
    r"(?P<Email>[\w.+-]+@[\w-]+(?:\.[\w-]+)+)"
    rf"|(?:19|20)\d{{2}}{_SEPARATOR}{{1,3}}(?:19|20)\d{{2}}(?!{_SEPARATOR}{{0,3}}\d)"
    # Seven digits or more, however they are spaced: phone numbers, ID card numbers, ISBNs.
    rf"|(?P<Number>\+?\d(?:{_SEPARATOR}{{0,3}}\d){{6,}})"
)


class Pseudonymizer:
    def __init__(self) -> None:
        self._alias_by_value: dict[tuple[str, str], str] = {}
        self._value_by_alias: dict[str, str] = {}
        self._counts: dict[str, int] = {}

    def alias(self, kind: str, value: str) -> str:
        """The alias for ``value``: the same value of the same kind always gets the same one."""
        if not _KIND.match(kind):
            raise ValueError(f"Alias kind {kind!r} must be a capitalised word, e.g. 'Cashier'")
        existing = self._alias_by_value.get((kind, value))
        if existing is not None:
            return existing
        self._counts[kind] = self._counts.get(kind, 0) + 1
        alias = f"{kind}-{self._counts[kind]}"
        self._alias_by_value[(kind, value)] = alias
        self._value_by_alias[alias] = value
        return alias

    def alias_contacts(self, text: str) -> str:
        """Free text a person typed, with email addresses and long numbers as aliases.

        A name cannot be recognised in free text, so it stays; the feature's docs say so.
        An alias that would touch a word gets a space, or ``restore`` could not find it.
        """

        def swap(match: re.Match[str]) -> str:
            kind = match.lastgroup
            if kind is None:
                return match.group(0)
            start, end = match.span()
            before = " " if re.match(_JOINING, text[max(start - 1, 0) : start]) else ""
            after = " " if re.match(_JOINING, text[end : end + 1]) else ""
            return f"{before}{self.alias(kind, match.group(0))}{after}"

        # One pass, so an alias is never itself read as part of a number.
        return _CONTACT.sub(swap, text)

    @property
    def aliases(self) -> frozenset[str]:
        """Every alias issued, for a grounding check's allowed labels."""
        return frozenset(self._value_by_alias)

    def restore(self, text: str) -> str:
        """Put the real values back. ``Cashier-1`` never matches inside ``Cashier-12``."""
        if not self._value_by_alias:
            return text
        alternatives = "|".join(
            re.escape(alias) for alias in sorted(self._value_by_alias, key=len, reverse=True)
        )
        pattern = re.compile(rf"(?<!{_JOINING})(?:{alternatives})(?!{_JOINING})")
        return pattern.sub(lambda match: self._value_by_alias[match.group(0)], text)
