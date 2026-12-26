"""Query expressions the insights and the order billing share."""

from __future__ import annotations

from typing import Any

from django.db.models import DecimalField, QuerySet, Subquery, Value

from core.money import ZERO


def per_row(rows: QuerySet[Any], column: str, figure: Any) -> Subquery:
    """The aggregate ``figure`` over ``rows``, which belong to one outer row by ``column``."""
    # `order_by()` drops the default ordering, which would split the group.
    return Subquery(rows.order_by().values(column).annotate(figure=figure).values("figure"))


def decimal_output() -> DecimalField:
    return DecimalField(max_digits=18, decimal_places=2)


def zero() -> Value:
    return Value(ZERO, output_field=decimal_output())
