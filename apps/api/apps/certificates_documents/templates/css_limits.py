"""How large the CSS sizes in a template body may be, so a short body cannot fill many pages.

It reads the output of `sanitise.clean_body`, which is stored and later handed to the PDF renderer,
so what is checked here is what is drawn (ADR-0049).
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from html.parser import HTMLParser

from apps.certificates_documents.templates.sanitise import VOID_TAGS
from core.api.exceptions import DomainRuleViolation

MAX_FONT_SIZE_PT = 72
MAX_LINE_HEIGHT = 4
MAX_WIDTH_MM = 300
MAX_WIDTH_PERCENT = 100
MAX_PADDING_MM = 20
MAX_PADDING_PERCENT = 10
MAX_LETTER_SPACING_MM = 10
MAX_BORDER_WIDTH_MM = 5
MAX_BORDER_SPACING_MM = 10
MAX_VERTICAL_ALIGN_MM = 10
MAX_VERTICAL_ALIGN_PERCENT = 100

# The page's own font size, which is also CSS's initial one (`rendering.layout`).
BASE_FONT_SIZE_PT = 12.0

_PT_PER_MM = 72 / 25.4
_PT_PER_UNIT = {
    "pt": 1.0,
    "px": 0.75,
    "pc": 12.0,
    "in": 72.0,
    "cm": 10 * _PT_PER_MM,
    "mm": _PT_PER_MM,
    "q": _PT_PER_MM / 4,
    "rem": BASE_FONT_SIZE_PT,
}
# `ex` and `ch` are smaller than `em` in every real font, so this never reads them as too small.
_FONT_RELATIVE_UNITS = frozenset({"em", "ex", "ch"})

# The renderer's default heading sizes, against the parent's. Other tags keep or shrink it.
_HEADING_SCALE = {"h1": 2.0, "h2": 1.5, "h3": 1.17}
_FONT_KEYWORDS_PT = {
    "xx-small": 7.2,
    "x-small": 9.0,
    "small": 10.7,
    "medium": 12.0,
    "large": 14.4,
    "x-large": 18.0,
    "xx-large": 24.0,
    "xxx-large": 36.0,
    "initial": 12.0,
}
_FONT_KEYWORD_SCALES = {"smaller": 1.0, "larger": 1.2, "inherit": 1.0, "unset": 1.0}

_SIZE = re.compile(r"([+-]?)(\d{1,6}(?:\.\d{1,6})?|\.\d{1,6})([a-z]*|%)")
_KEYWORD = re.compile(r"[a-z]+(?:-[a-z]+)*")
_HEX_COLOUR = re.compile(r"#[0-9a-f]{3,8}")
_COLOUR_FUNCTION = re.compile(r"(?:rgb|hsl)a?\([^()]*\)")
_IMPORTANT = re.compile(r"\s*!\s*important\s*$")


@dataclass(frozen=True)
class _Limit:
    millimetres: int
    percent: int | None = None
    may_be_negative: bool = False

    def __str__(self) -> str:
        percent = "" if self.percent is None else f" or {self.percent}%"
        return f"{self.millimetres}mm{percent}"


_BORDER = _Limit(MAX_BORDER_WIDTH_MM)
_PADDING = _Limit(MAX_PADDING_MM, percent=MAX_PADDING_PERCENT)
_SIDES = ("top", "right", "bottom", "left")
_LIMITS = {
    "width": _Limit(MAX_WIDTH_MM, percent=MAX_WIDTH_PERCENT),
    "letter-spacing": _Limit(MAX_LETTER_SPACING_MM, may_be_negative=True),
    # A raised or lowered character makes its whole line taller.
    "vertical-align": _Limit(
        MAX_VERTICAL_ALIGN_MM, percent=MAX_VERTICAL_ALIGN_PERCENT, may_be_negative=True
    ),
    "border-spacing": _Limit(MAX_BORDER_SPACING_MM),
    "padding": _PADDING,
    **{f"padding-{side}": _PADDING for side in _SIDES},
    "border": _BORDER,
    "border-width": _BORDER,
    **{f"border-{side}": _BORDER for side in _SIDES},
    **{f"border-{side}-width": _BORDER for side in _SIDES},
}


def assert_sizes_are_bounded(cleaned_body: str) -> None:
    """Refuse a size over its limit, or one written so that it cannot be read here."""
    parser = _Sizes()
    parser.feed(cleaned_body)
    parser.close()


class _Sizes(HTMLParser):
    """Follows the font size down the tree, because `em` and `%` multiply it at each level."""

    def __init__(self) -> None:
        super().__init__()
        self._font_sizes = [BASE_FONT_SIZE_PT]

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        style = next((value or "" for name, value in attrs if name == "style"), "")
        declarations = _declarations(style)
        font_size = _font_size(tag, declarations, parent=self._font_sizes[-1])
        for name, value in declarations:
            if name == "line-height":
                _check_line_height(value, font_size)
            elif name in _LIMITS:
                _check(name, value, _LIMITS[name], font_size)
        if tag not in VOID_TAGS:
            self._font_sizes.append(font_size)

    def handle_endtag(self, tag: str) -> None:
        if tag not in VOID_TAGS and len(self._font_sizes) > 1:
            self._font_sizes.pop()


def _declarations(style: str) -> list[tuple[str, str]]:
    """Every declaration, and perhaps pieces of a quoted `;` too, which can only refuse more."""
    if "\\" in style or "/*" in style:
        raise _refusal("A style cannot contain a comment or a backslash.")
    parts = (part.partition(":") for part in style.lower().split(";"))
    return [(name.strip(), _IMPORTANT.sub("", value).strip()) for name, _, value in parts]


def _font_size(tag: str, declarations: list[tuple[str, str]], *, parent: float) -> float:
    declared = [
        _declared_font_size(value, parent) for name, value in declarations if name == "font-size"
    ]
    size = max(declared) if declared else parent * _HEADING_SCALE.get(tag, 1.0)
    if size > MAX_FONT_SIZE_PT:
        raise _refusal(f"font-size can be {MAX_FONT_SIZE_PT}pt at most, nested sizes included.")
    return size


def _declared_font_size(value: str, parent: float) -> float:
    if value in _FONT_KEYWORDS_PT:
        return _FONT_KEYWORDS_PT[value]
    if value in _FONT_KEYWORD_SCALES:
        return parent * _FONT_KEYWORD_SCALES[value]
    number, unit = _size("font-size", value)
    return parent * number / 100 if unit == "%" else _points("font-size", number, unit, parent)


def _check_line_height(value: str, font_size: float) -> None:
    if _KEYWORD.fullmatch(value):
        return
    number, unit = _size("line-height", value)
    if unit == "":
        lines = number
    elif unit == "%":
        lines = number / 100
    else:
        points = _points("line-height", number, unit, font_size)
        lines = points / font_size if font_size else points
    if lines > MAX_LINE_HEIGHT:
        raise _refusal(f"line-height can be {MAX_LINE_HEIGHT} times the font size at most.")


def _check(name: str, value: str, limit: _Limit, font_size: float) -> None:
    """Each part of a shorthand is held to the property's one limit."""
    for part in _COLOUR_FUNCTION.sub(" ", value).split():
        if _KEYWORD.fullmatch(part) or _HEX_COLOUR.fullmatch(part):
            continue
        number, unit = _size(name, part, may_be_negative=limit.may_be_negative)
        if unit == "%" and limit.percent is not None:
            too_large = number > limit.percent
        else:
            too_large = _points(name, number, unit, font_size) > limit.millimetres * _PT_PER_MM
        if too_large:
            raise _refusal(f"{name} can be {limit} at most.")


def _size(name: str, text: str, *, may_be_negative: bool = False) -> tuple[float, str]:
    """The number without its sign, and its unit."""
    match = _SIZE.fullmatch(text)
    if match is None or (match[1] and not may_be_negative):
        raise _unreadable(name)
    return float(match[2]), match[3]


def _points(name: str, number: float, unit: str, font_size: float) -> float:
    if unit in _FONT_RELATIVE_UNITS:
        return number * font_size
    if unit in _PT_PER_UNIT:
        return number * _PT_PER_UNIT[unit]
    if number == 0 and unit == "":
        return 0.0
    raise _unreadable(name)


def _unreadable(name: str) -> DomainRuleViolation:
    return _refusal(f"{name} must be a plain size, such as 12pt, 5mm or 1.5em.")


def _refusal(message: str) -> DomainRuleViolation:
    return DomainRuleViolation({"body_html": message})
