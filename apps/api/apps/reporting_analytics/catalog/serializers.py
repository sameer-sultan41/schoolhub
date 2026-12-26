"""The catalog's request and response shapes. `engine.parse_config` does the checking."""

from __future__ import annotations

from rest_framework import serializers

from apps.reporting_analytics.catalog.periods import COMPARISONS, PERIOD_NAMES
from apps.reporting_analytics.catalog.schema import ReportColumnKeyField, ReportKeyField
from core.exports import tabular
from core.reports.access import required_keys, source_keys
from core.reports.types import (
    CHART_KINDS,
    COLUMN_KINDS,
    FILTER_KINDS,
    PERIOD_KINDS,
    ReportDefinition,
)

#: The longest text a filter value or an option search can hold.
VALUE_MAX_LENGTH = 100


class ReportColumnSerializer(serializers.Serializer):
    key = ReportColumnKeyField()
    kind = serializers.ChoiceField(choices=COLUMN_KINDS)


def _limit(help_text: str) -> serializers.DecimalField:
    return serializers.DecimalField(
        max_digits=12, decimal_places=4, normalize_output=True, allow_null=True, help_text=help_text
    )


class ReportFilterSerializer(serializers.Serializer):
    """The choices of a ``reference`` filter come from `/reports/{key}/filter-options`."""

    name = serializers.CharField()
    kind = serializers.ChoiceField(choices=FILTER_KINDS)
    required = serializers.BooleanField()
    choices = serializers.ListField(child=serializers.CharField())
    minimum = _limit("The lowest value a `decimal` filter takes; null when it has no limit.")
    maximum = _limit("The highest value a `decimal` filter takes; null when it has no limit.")
    decimal_places = serializers.IntegerField(
        allow_null=True, help_text="The most decimal places the filter takes; null when not set."
    )


class ReportChartSerializer(serializers.Serializer):
    kind = serializers.ChoiceField(choices=CHART_KINDS)
    x = ReportColumnKeyField()
    series = serializers.ListField(child=ReportColumnKeyField())


# Its context needs the caller's permission keys as `held_keys`, for `can_export`.
class ReportDefinitionSerializer(serializers.Serializer):
    """A report's filters, columns, formats and periods."""

    key = ReportKeyField()
    title = serializers.CharField()
    description = serializers.CharField()
    period = serializers.ChoiceField(choices=PERIOD_KINDS)
    max_days = serializers.IntegerField(help_text="The longest date range, in days.")
    filters = ReportFilterSerializer(many=True)
    columns = ReportColumnSerializer(many=True)
    formats = serializers.ListField(child=serializers.ChoiceField(choices=list(tabular.FORMATS)))
    chart = ReportChartSerializer(allow_null=True)
    compare_on = ReportColumnKeyField(
        allow_null=True,
        help_text="Pairs the rows of two compared periods; null when it cannot compare.",
    )
    required_permissions = serializers.SerializerMethodField(
        help_text="The source module's keys that running it needs."
    )
    can_export = serializers.SerializerMethodField()

    def get_required_permissions(self, definition: ReportDefinition) -> list[str]:
        return sorted({*source_keys(definition, "view"), *definition.also_keys})

    def get_can_export(self, definition: ReportDefinition) -> bool:
        return required_keys(definition, "export") <= self.context["held_keys"]


class ReportPeriodSerializer(serializers.Serializer):
    """``custom`` takes ``start_date`` and ``end_date``, or ``date`` for an as-of report."""

    name = serializers.ChoiceField(choices=PERIOD_NAMES)
    start_date = serializers.DateField(required=False)
    end_date = serializers.DateField(required=False)
    date = serializers.DateField(required=False)


class ReportConfigSerializer(serializers.Serializer):
    filters = serializers.DictField(
        child=serializers.CharField(max_length=VALUE_MAX_LENGTH, allow_null=True),
        required=False,
        help_text="Values by filter name; null is the same as not sent.",
    )
    period = ReportPeriodSerializer(required=False, allow_null=True)
    compare = serializers.ChoiceField(choices=COMPARISONS, required=False, allow_null=True)


class ReportComparisonSerializer(serializers.Serializer):
    start_date = serializers.DateField()
    end_date = serializers.DateField()
    rows = serializers.ListField(child=serializers.DictField())
    totals = serializers.DictField(allow_null=True)


class ReportRunSerializer(serializers.Serializer):
    """Each row is keyed by column key. Totals are null when the run was ``truncated``."""

    columns = ReportColumnSerializer(many=True)
    rows = serializers.ListField(child=serializers.DictField())
    totals = serializers.DictField(allow_null=True)
    filters = serializers.DictField(
        help_text="What was applied, with the resolved dates of the period."
    )
    comparison = ReportComparisonSerializer(allow_null=True)
    truncated = serializers.BooleanField()


class FilterOptionsQuerySerializer(serializers.Serializer):
    filter = serializers.CharField(max_length=VALUE_MAX_LENGTH)
    search = serializers.CharField(
        max_length=VALUE_MAX_LENGTH, required=False, allow_blank=True, default=""
    )
    # Text, not a UUID field: a malformed id is answered like an unknown one.
    id = serializers.CharField(
        required=False,
        allow_blank=True,
        help_text="Return only the choice with this id, or an empty list. Not with `search`.",
    )


class ReportOptionSerializer(serializers.Serializer):
    id = serializers.CharField()
    label = serializers.CharField()
