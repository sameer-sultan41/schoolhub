"""The body of `/reports/{key}:export`."""

from __future__ import annotations

from rest_framework import serializers

from apps.reporting_analytics.catalog.serializers import VALUE_MAX_LENGTH, ReportPeriodSerializer
from core.exports import tabular


class CatalogExportSerializer(serializers.Serializer):
    filters = serializers.DictField(
        child=serializers.CharField(max_length=VALUE_MAX_LENGTH, allow_null=True),
        required=False,
        help_text="Values by filter name; null is the same as not sent.",
    )
    period = ReportPeriodSerializer(required=False, allow_null=True)
    format = serializers.ChoiceField(
        choices=[(name, name) for name in tabular.FORMATS],
        help_text="One of the report's own `formats`.",
    )
