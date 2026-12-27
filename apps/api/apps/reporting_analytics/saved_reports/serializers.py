from __future__ import annotations

from rest_framework import serializers

from apps.reporting_analytics.catalog.schema import ReportKeyField
from apps.reporting_analytics.catalog.serializers import ReportConfigSerializer
from apps.reporting_analytics.models import (
    NAME_MAX_LENGTH,
    REPORT_KEY_MAX_LENGTH,
    ReportVisibility,
    SavedReport,
)


class ReportNameField(serializers.CharField):
    """A name with its runs of spaces made one."""

    def __init__(self, **kwargs) -> None:
        super().__init__(max_length=NAME_MAX_LENGTH, **kwargs)

    def to_internal_value(self, data: object) -> str:
        return " ".join(super().to_internal_value(data).split())


# Its context needs `user`, `user_names` and `role_names`.
class SavedReportSerializer(serializers.ModelSerializer):
    report_key = ReportKeyField()
    config = ReportConfigSerializer()
    shared_role_id = serializers.UUIDField(allow_null=True)
    shared_role_name = serializers.SerializerMethodField()
    owner_name = serializers.SerializerMethodField()
    is_own = serializers.SerializerMethodField(
        help_text="Only the owner can change, delete or schedule it."
    )

    class Meta:
        model = SavedReport
        fields = (
            "id",
            "name",
            "report_key",
            "config",
            "visibility",
            "shared_role_id",
            "shared_role_name",
            "owner_name",
            "is_own",
            "created_at",
            "updated_at",
        )
        read_only_fields = fields

    def get_shared_role_name(self, report: SavedReport) -> str | None:
        name: str | None = self.context["role_names"].get(report.shared_role_id)
        return name

    def get_owner_name(self, report: SavedReport) -> str | None:
        name: str | None = self.context["user_names"].get(report.created_by)
        return name

    def get_is_own(self, report: SavedReport) -> bool:
        return report.created_by == self.context["user"].pk


class SavedReportCreateSerializer(serializers.Serializer):
    name = ReportNameField()
    report_key = ReportKeyField(max_length=REPORT_KEY_MAX_LENGTH)
    config = ReportConfigSerializer()
    visibility = serializers.ChoiceField(
        choices=ReportVisibility.choices, default=ReportVisibility.PRIVATE
    )
    shared_role_id = serializers.UUIDField(required=False, allow_null=True)


class SavedReportUpdateSerializer(serializers.Serializer):
    """The report itself cannot change: save another one instead."""

    name = ReportNameField(required=False)
    config = ReportConfigSerializer(required=False, help_text="Replaces the whole configuration.")
    visibility = serializers.ChoiceField(choices=ReportVisibility.choices, required=False)
    shared_role_id = serializers.UUIDField(required=False, allow_null=True)


class SavedReportCopySerializer(serializers.Serializer):
    name = ReportNameField(
        required=False, help_text="Default: the same name, numbered when you already have it."
    )
