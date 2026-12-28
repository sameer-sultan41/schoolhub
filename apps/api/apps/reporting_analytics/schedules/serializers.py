from __future__ import annotations

from typing import Any

from django.conf import settings
from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from apps.reporting_analytics.catalog.schema import ReportKeyField
from apps.reporting_analytics.catalog.serializers import VALUE_MAX_LENGTH, ReportOptionSerializer
from apps.reporting_analytics.models import (
    ReportDelivery,
    ReportResultReason,
    ReportSchedule,
    ReportScheduleRun,
    ScheduleFrequency,
    SchedulePausedReason,
    ScheduleRunStatus,
)
from core.exports import tabular

FORMATS = [(name, name) for name in tabular.FORMATS]


class ScheduleRunAtSerializer(serializers.Serializer):
    """The school's local time. `weekly` also needs ``weekday``, and `monthly` ``day``."""

    # The sweep runs every 15 minutes.
    time = serializers.RegexField(
        r"^([01]\d|2[0-3]):(00|15|30|45)$",
        error_messages={"invalid": "Use a quarter-hour time, such as 07:30."},
    )
    weekday = serializers.IntegerField(
        min_value=0, max_value=6, required=False, allow_null=True, help_text="0 is Monday."
    )
    day = serializers.IntegerField(
        min_value=1,
        max_value=31,
        required=False,
        allow_null=True,
        help_text="A month without this day uses its last day.",
    )


class ScheduleRecipientsSerializer(serializers.Serializer):
    user_ids = serializers.ListField(
        child=serializers.UUIDField(), max_length=settings.REPORT_SCHEDULE_RECIPIENTS, default=list
    )
    role_ids = serializers.ListField(
        child=serializers.UUIDField(), max_length=settings.REPORT_SCHEDULE_RECIPIENTS, default=list
    )


class ScheduleRecipientOptionsSerializer(serializers.Serializer):
    users = ReportOptionSerializer(many=True)
    roles = ReportOptionSerializer(many=True)


class RecipientSearchSerializer(serializers.Serializer):
    search = serializers.CharField(
        max_length=VALUE_MAX_LENGTH, required=False, allow_blank=True, default=""
    )


class ScheduleRecipientNameSerializer(serializers.Serializer):
    id = serializers.UUIDField()
    name = serializers.CharField(allow_null=True)


# Its context needs `user`, `user_names`, `role_names` and `usable`.
class ReportScheduleSerializer(serializers.ModelSerializer):
    saved_report_id = serializers.UUIDField()
    saved_report_name = serializers.CharField(source="saved_report.name")
    report_key = ReportKeyField(source="saved_report.report_key")
    run_at = ScheduleRunAtSerializer()
    format = serializers.ChoiceField(choices=FORMATS)
    recipient_users = serializers.SerializerMethodField()
    recipient_roles = serializers.SerializerMethodField()
    paused_reason = serializers.ChoiceField(choices=SchedulePausedReason.choices, allow_null=True)
    last_run_status = serializers.ChoiceField(choices=ScheduleRunStatus.choices, allow_null=True)
    owner_name = serializers.SerializerMethodField()
    is_own = serializers.SerializerMethodField(help_text="Only the owner can change or resume it.")
    owner_can_use = serializers.SerializerMethodField(
        help_text=(
            "False when the owner is not active staff, or may no longer open or stop their "
            "schedules or export the report. Someone who oversees schedules can then delete it."
        )
    )

    class Meta:
        model = ReportSchedule
        fields = (
            "id",
            "saved_report_id",
            "saved_report_name",
            "report_key",
            "frequency",
            "run_at",
            "timezone",
            "format",
            "recipient_users",
            "recipient_roles",
            "is_active",
            "paused_reason",
            "next_run_at",
            "last_run_at",
            "last_run_status",
            "owner_name",
            "is_own",
            "owner_can_use",
            "created_at",
            "updated_at",
        )
        read_only_fields = fields

    def _named(self, schedule: ReportSchedule, ids: str, names: str) -> list[dict[str, Any]]:
        known = {str(pk): name for pk, name in self.context[names].items()}
        return [{"id": pk, "name": known.get(pk)} for pk in schedule.recipients[ids]]

    @extend_schema_field(ScheduleRecipientNameSerializer(many=True))
    def get_recipient_users(self, schedule: ReportSchedule) -> list[dict[str, Any]]:
        return self._named(schedule, "user_ids", "user_names")

    @extend_schema_field(ScheduleRecipientNameSerializer(many=True))
    def get_recipient_roles(self, schedule: ReportSchedule) -> list[dict[str, Any]]:
        return self._named(schedule, "role_ids", "role_names")

    def get_owner_name(self, schedule: ReportSchedule) -> str | None:
        name: str | None = self.context["user_names"].get(schedule.created_by)
        return name

    def get_is_own(self, schedule: ReportSchedule) -> bool:
        return schedule.created_by == self.context["user"].pk

    def get_owner_can_use(self, schedule: ReportSchedule) -> bool:
        return schedule.pk in self.context["usable"]

    def to_representation(self, instance: ReportSchedule) -> dict[str, Any]:
        shown: dict[str, Any] = super().to_representation(instance)
        for name in ("paused_reason", "last_run_status"):
            shown[name] = shown[name] or None
        return shown


class ReportScheduleCreateSerializer(serializers.Serializer):
    saved_report_id = serializers.UUIDField()
    frequency = serializers.ChoiceField(choices=ScheduleFrequency.choices)
    run_at = ScheduleRunAtSerializer()
    format = serializers.ChoiceField(choices=FORMATS)
    recipients = ScheduleRecipientsSerializer()


class ReportScheduleUpdateSerializer(serializers.Serializer):
    """The saved report cannot change: create another schedule instead."""

    frequency = serializers.ChoiceField(choices=ScheduleFrequency.choices, required=False)
    run_at = ScheduleRunAtSerializer(required=False)
    format = serializers.ChoiceField(choices=FORMATS, required=False)
    recipients = ScheduleRecipientsSerializer(required=False, help_text="Replaces every recipient.")


class _ResultReasonField(serializers.ChoiceField):
    """Null, not an empty string, when there is no reason."""

    def __init__(self) -> None:
        super().__init__(choices=ReportResultReason.choices, allow_null=True)

    def to_representation(self, value: Any) -> Any:
        return value or None


# Its context needs `user_names`.
class ReportScheduleDeliverySerializer(serializers.ModelSerializer):
    user_name = serializers.SerializerMethodField()
    reason = _ResultReasonField()

    class Meta:
        model = ReportDelivery
        fields = ("user_id", "user_name", "status", "reason", "delivered_at")
        read_only_fields = fields

    def get_user_name(self, delivery: ReportDelivery) -> str | None:
        name: str | None = self.context["user_names"].get(delivery.user_id)
        return name


class ReportScheduleRunSerializer(serializers.ModelSerializer):
    reason = _ResultReasonField()
    deliveries = ReportScheduleDeliverySerializer(many=True)

    class Meta:
        model = ReportScheduleRun
        fields = ("id", "scheduled_for", "local_date", "status", "reason", "deliveries")
        read_only_fields = fields
