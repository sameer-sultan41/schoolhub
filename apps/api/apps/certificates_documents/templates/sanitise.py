"""The HTML a template body may contain. A school user writes it, so it is untrusted (ADR-0049)."""

from __future__ import annotations

from html.parser import HTMLParser

import nh3

from core.api.exceptions import DomainRuleViolation

MAX_CELL_SPAN = 50
MAX_TABLE_COLUMNS = 50
# Formatted text in a list in a table cell is about 10 deep. The PDF renderer is recursive.
MAX_NESTING_DEPTH = 30

# No `col` or `colgroup`: the PDF renderer sizes a table from them too, past any limit on its cells.
_TAGS = {
    *("p", "br", "hr", "div", "span", "strong", "b", "em", "i", "u", "s", "small", "sub", "sup"),
    *("h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "dl", "dt", "dd", "blockquote"),
    *("table", "caption", "thead", "tbody", "tfoot", "tr", "th", "td"),
}
# The allowed tags that have no end tag, so they hold nothing.
_VOID_TAGS = frozenset({"br", "hr"})
_SPANS = {"colspan", "rowspan"}
_CELLS = {"td", "th"}
_ROW_GROUPS = {"thead", "tbody", "tfoot"}
_SIDES = ("top", "right", "bottom", "left")

# nh3 filters by property name, not value. Nothing that can load a URL (`background*`,
# `border-image*`, `content`) or move the body over the footer (`position`, `transform`,
# `margin*`, `z-index`) may be added here.
_STYLE_PROPERTIES = {
    *("text-align", "text-decoration", "vertical-align", "color", "width"),
    *("font-family", "font-size", "font-style", "font-weight", "line-height", "letter-spacing"),
    *("padding", *(f"padding-{side}" for side in _SIDES)),
    *("border", "border-collapse", "border-spacing", "border-radius"),
    *("border-width", "border-style", "border-color"),
    *(f"border-{side}" for side in _SIDES),
    *(f"border-{side}-{part}" for side in _SIDES for part in ("width", "style", "color")),
}


def _keep_attribute(tag: str, attribute: str, value: str) -> str | None:
    """Drop a huge span: a cell across a million columns would exhaust the PDF renderer."""
    if attribute not in _SPANS:
        return value
    is_small = value.isascii() and value.isdigit() and len(value) <= len(str(MAX_CELL_SPAN))
    return value if is_small and 1 <= int(value) <= MAX_CELL_SPAN else None


_CLEANER = nh3.Cleaner(
    tags=_TAGS,
    clean_content_tags={"script", "style"},
    attributes={"*": {"class", "style"}, "td": _SPANS, "th": _SPANS},
    attribute_filter=_keep_attribute,
    link_rel=None,
    url_schemes=set(),
    filter_style_properties=_STYLE_PROPERTIES,
)


def clean_body(html: str) -> str:
    """``html`` with only the allowed tags, attributes and CSS properties left in it."""
    return _CLEANER.clean(html)


class _Nesting(HTMLParser):
    """Counts how deeply tags nest. Give it cleaned HTML, where every other tag is closed."""

    def __init__(self) -> None:
        super().__init__()
        self.depth = 0
        self.deepest = 0

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag not in _VOID_TAGS:
            self.depth += 1
            self.deepest = max(self.deepest, self.depth)

    def handle_endtag(self, tag: str) -> None:
        if tag not in _VOID_TAGS:
            self.depth -= 1


class _TableWidths(HTMLParser):
    """Refuses a table that is too wide. Give it cleaned HTML, where every row is closed.

    The PDF renderer allocates every row at the width of the widest one, so a wide row in a long
    table takes gigabytes.
    """

    def __init__(self) -> None:
        super().__init__()
        # Per open table: (rows left, columns) of each cell that reaches the current row.
        self._tables: list[list[tuple[int, int]]] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag == "table":
            self._tables.append([])
        elif not self._tables:
            return
        elif tag in _ROW_GROUPS:
            self._tables[-1] = []  # a cell cannot span into the next group
        elif tag == "tr":
            self._tables[-1] = [(left - 1, width) for left, width in self._tables[-1] if left > 1]
        elif tag in _CELLS:
            spans = dict(attrs)
            cells = self._tables[-1]
            cells.append((int(spans.get("rowspan") or 1), int(spans.get("colspan") or 1)))
            if sum(width for _, width in cells) > MAX_TABLE_COLUMNS:
                raise DomainRuleViolation(
                    {"body_html": f"A table can have {MAX_TABLE_COLUMNS} columns at most."}
                )

    def handle_endtag(self, tag: str) -> None:
        if tag == "table" and self._tables:
            self._tables.pop()


def assert_tables_are_narrow(cleaned_body: str) -> None:
    parser = _TableWidths()
    parser.feed(cleaned_body)
    parser.close()


def assert_nesting_is_shallow(cleaned_body: str) -> None:
    parser = _Nesting()
    parser.feed(cleaned_body)
    parser.close()
    if parser.deepest > MAX_NESTING_DEPTH:
        raise DomainRuleViolation(
            {"body_html": f"HTML tags can be nested {MAX_NESTING_DEPTH} deep at most."}
        )
