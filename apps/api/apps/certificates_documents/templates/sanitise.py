"""The HTML a template body may contain. A school user writes it, so it is untrusted (ADR-0049)."""

from __future__ import annotations

import nh3

MAX_CELL_SPAN = 50

_TAGS = {
    *("p", "br", "hr", "div", "span", "strong", "b", "em", "i", "u", "s", "small", "sub", "sup"),
    *("h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "dl", "dt", "dd", "blockquote"),
    *("table", "caption", "colgroup", "col", "thead", "tbody", "tfoot", "tr", "th", "td"),
}
_SPANS = {"colspan", "rowspan"}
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
