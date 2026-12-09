"""Serializers for `/broadcasts:preview`, `/broadcasts:emergency` and `/broadcasts:scope`."""

from __future__ import annotations

import uuid

from rest_framework import serializers

from apps.communication.audience_serializers import (
    AudienceFilterSerializer,
    validate_audience_targets,
)
from apps.communication.models import AudienceType

# A broadcast reaches SMS; the cap keeps a message a few segments long, not a letter.
BROADCAST_MESSAGE_MAX_LENGTH = 1000


class BroadcastRequestSerializer(serializers.Serializer):
    """Who the broadcast goes to and what it says.

    Every targeting id must be a live row of the caller's tenant, else **404**
    (§11; `audience_serializers.validate_audience_targets`). Needs `tenant_id`
    in the context.

    `validated_data["audience_filter"]` comes back JSON-ready (ids as strings),
    since it is stored on the job and in the audit row as is.
    """

    audience_type = serializers.ChoiceField(choices=AudienceType.choices)
    audience_filter = AudienceFilterSerializer(required=False)
    campus_id = serializers.UUIDField(required=False, allow_null=True, default=None)
    message = serializers.CharField(max_length=BROADCAST_MESSAGE_MAX_LENGTH)

    def validate(self, attrs: dict) -> dict:
        tenant_id: uuid.UUID = self.context["tenant_id"]
        attrs["audience_filter"] = validate_audience_targets(
            attrs.get("audience_filter"), tenant_id=tenant_id, campus_id=attrs["campus_id"]
        )
        return attrs


class BroadcastSendSerializer(BroadcastRequestSerializer):
    """The preview's answer, repeated back: a mismatch on either is a 409."""

    confirm_recipient_count = serializers.IntegerField(min_value=1)
    audience_digest = serializers.CharField()


class BroadcastPreviewSerializer(serializers.Serializer):
    """What a send would do right now."""

    recipient_count = serializers.IntegerField()
    audience_digest = serializers.CharField(
        help_text="sha256 hex of the sorted recipient ids joined by ','; send repeats it back."
    )
    channels = serializers.ListField(child=serializers.CharField())
    unavailable_channels = serializers.ListField(
        child=serializers.CharField(),
        help_text="Channels the trigger declares that have no adapter yet; recorded as skipped.",
    )


class BroadcastPreviewResponseSerializer(serializers.Serializer):
    data = BroadcastPreviewSerializer()


class BroadcastQueuedSerializer(serializers.Serializer):
    job_id = serializers.UUIDField()
    status = serializers.CharField()


class BroadcastQueuedResponseSerializer(serializers.Serializer):
    """`ActionResponse.accepted`'s body; poll `GET /jobs/{job_id}`."""

    data = BroadcastQueuedSerializer()


class BroadcastScopeSerializer(serializers.Serializer):
    """Where the caller may broadcast, read from the same rule the send enforces."""

    campus_ids = serializers.ListField(
        child=serializers.UUIDField(),
        allow_null=True,
        help_text=(
            "null: unrestricted, so `campus_id` is optional and may be any campus. A list: "
            "the only campuses the caller may target, one of which a send must name as "
            "`campus_id`; an empty list means the caller can reach no campus."
        ),
    )


class BroadcastScopeResponseSerializer(serializers.Serializer):
    data = BroadcastScopeSerializer()
