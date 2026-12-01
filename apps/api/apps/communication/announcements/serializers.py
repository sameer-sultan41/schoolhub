"""`AnnouncementSerializer` — the one shape every announcement action shares."""

from __future__ import annotations

from rest_framework import serializers

from apps.communication.audience_serializers import (
    AudienceFilterSerializer,
    validate_audience_targets,
)
from apps.communication.models import Announcement, AnnouncementStatus
from core.api.exceptions import DomainRuleViolation

# A published or archived announcement has reached its audience; its text is the record.
READ_ONLY_STATUSES = (AnnouncementStatus.PUBLISHED, AnnouncementStatus.ARCHIVED)


class AnnouncementSerializer(serializers.ModelSerializer):
    audience_filter = AudienceFilterSerializer(required=False, allow_null=True)

    class Meta:
        model = Announcement
        fields = [
            "id",
            "title",
            "body",
            "audience_type",
            "audience_filter",
            "campus_id",
            "status",
            "is_emergency",
            "publish_at",
            "expires_at",
            "show_on_website",
            "attachments",
            "published_by",
            "published_at",
            "created_at",
            "updated_at",
        ]
        read_only_fields = [
            "id",
            "status",
            "published_by",
            "published_at",
            "created_at",
            "updated_at",
        ]

    def validate(self, attrs: dict) -> dict:
        if self.instance is not None and self.instance.status in READ_ONLY_STATUSES:
            raise DomainRuleViolation(
                {"status": "Only a draft or scheduled announcement can be edited."}
            )
        if "audience_filter" in attrs or "campus_id" in attrs:
            checked = validate_audience_targets(
                attrs.get("audience_filter"),
                tenant_id=self.context["request"].tenant.pk,
                campus_id=attrs.get("campus_id"),
            )
            if attrs.get("audience_filter") is not None:
                attrs["audience_filter"] = checked
        return attrs
