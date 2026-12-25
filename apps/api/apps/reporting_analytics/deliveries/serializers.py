"""What a recipient reads about their own copy of a scheduled report."""

from __future__ import annotations

from typing import Any

from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from apps.reporting_analytics.catalog.schema import ReportKeyField
from apps.reporting_analytics.catalog.serializers import ReportConfigSerializer
from apps.reporting_analytics.models import ReportDelivery
from core.files.services import servable_file

FILE_READY = "ready"
FILE_NONE = "none"
FILE_EXPIRED = "expired"
FILE_STATES = (FILE_READY, FILE_NONE, FILE_EXPIRED)


class ReportDeliverySerializer(serializers.ModelSerializer):
    report_key = ReportKeyField()
    report_name = serializers.CharField(source="run.schedule.saved_report.name")
    local_date = serializers.DateField(source="run.local_date")
    config = serializers.SerializerMethodField(
        help_text="The body to send to `/reports/{key}:run` to see the same report on screen."
    )
    file = serializers.SerializerMethodField(
        help_text=(
            "`ready` to download, `none` when it was sent without one, or `expired` once it is "
            "past its retention."
        )
    )

    class Meta:
        model = ReportDelivery
        fields = (
            "id",
            "report_key",
            "report_name",
            "local_date",
            "config",
            "status",
            "file",
            "delivered_at",
        )
        read_only_fields = fields

    @extend_schema_field(ReportConfigSerializer)
    def get_config(self, delivery: ReportDelivery) -> dict[str, Any]:
        return {name: delivery.config[name] for name in ("filters", "period")}

    @extend_schema_field(serializers.ChoiceField(choices=[(name, name) for name in FILE_STATES]))
    def get_file(self, delivery: ReportDelivery) -> str:
        if delivery.file_id is None:
            return FILE_NONE
        return FILE_READY if servable_file(delivery.file) else FILE_EXPIRED
