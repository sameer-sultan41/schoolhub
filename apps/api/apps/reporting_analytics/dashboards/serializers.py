from __future__ import annotations

from rest_framework import serializers

from apps.reporting_analytics.catalog.periods import PERIOD_NAMES
from apps.reporting_analytics.catalog.schema import ReportKeyField
from apps.reporting_analytics.dashboards.schema import TileFigureKeyField, TileKeyField
from core.reports.tiles import FIGURE_KINDS


class TileSerializer(serializers.Serializer):
    key = TileKeyField()
    title = serializers.CharField()
    report_key = ReportKeyField(help_text="The report the tile opens.")
    report_period = serializers.ChoiceField(
        choices=PERIOD_NAMES,
        allow_null=True,
        help_text="The period to open it with; null when no period matches the figure.",
    )


class TileFigureSerializer(serializers.Serializer):
    key = TileFigureKeyField()
    kind = serializers.ChoiceField(choices=FIGURE_KINDS)
    value = serializers.CharField(
        allow_null=True, help_text="A decimal number; null when there is nothing to measure yet."
    )


class TileReadingSerializer(serializers.Serializer):
    key = TileKeyField()
    as_of = serializers.DateField(help_text="The school's date when the figures were read.")
    figures = TileFigureSerializer(many=True)
