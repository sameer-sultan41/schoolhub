"""Serializers for `/message-threads`."""

from __future__ import annotations

from typing import TYPE_CHECKING

from rest_framework import serializers

from apps.communication.models import Message, MessageThread, ThreadType
from core.api.serializers import UserNamesListSerializer, UserNamesModelSerializer

if TYPE_CHECKING:
    import uuid
    from collections.abc import Iterable

# A message is a conversational reply, not a document (attach a file for that); the
# cap keeps one request from storing, notifying and paging an unbounded body.
MESSAGE_BODY_MAX_LENGTH = 5000


class ThreadBaseSerializer(serializers.ModelSerializer):
    """Every thread field that does not depend on who is reading.

    `MessageThreadSerializer` adds the per-caller `unread_count`; the oversight
    serializer uses this as is, since an overseer is never a participant.
    """

    student_id = serializers.UUIDField(read_only=True, allow_null=True)
    # Typed explicitly: the model column is a bare JSONField, which the contract
    # would otherwise publish as an untyped value.
    participant_user_ids = serializers.ListField(child=serializers.UUIDField(), read_only=True)

    class Meta:
        model = MessageThread
        fields = [
            "id",
            "subject",
            "thread_type",
            "student_id",
            "participant_user_ids",
            "assigned_to_id",
            "status",
            "last_message_at",
            "closed_at",
            "created_by",
            "created_at",
        ]
        read_only_fields = fields


class MessageThreadSerializer(ThreadBaseSerializer):
    """One inbox row. `unread_count` is the viewset's per-caller annotation."""

    unread_count = serializers.IntegerField(read_only=True)

    class Meta(ThreadBaseSerializer.Meta):
        fields = [*ThreadBaseSerializer.Meta.fields, "unread_count"]
        read_only_fields = fields


class MessageThreadCreateSerializer(serializers.Serializer):
    """Shape only. Who may start which thread, with whom, is `services.create`'s rule.

    `student_id` and `participant_user_ids` are plain UUIDs, not related fields:
    a related field answers an unknown id with a 400 naming it, and whether a
    student or user exists outside the caller's reach must stay a 404.
    """

    subject = serializers.CharField(max_length=200)
    thread_type = serializers.ChoiceField(choices=ThreadType.choices)
    student_id = serializers.UUIDField(required=False, allow_null=True, default=None)
    participant_user_ids = serializers.ListField(
        child=serializers.UUIDField(), required=False, default=list
    )
    body = serializers.CharField(max_length=MESSAGE_BODY_MAX_LENGTH)
    attachments = serializers.ListField(
        child=serializers.UUIDField(), required=False, allow_null=True, default=None
    )


class MessageSerializer(UserNamesModelSerializer):
    """One message in a thread, as its participants read it."""

    thread_id = serializers.UUIDField(read_only=True)
    sender_name = serializers.SerializerMethodField()
    # Typed explicitly, for the same reason as `participant_user_ids` above.
    attachments = serializers.ListField(
        child=serializers.UUIDField(), read_only=True, allow_null=True
    )
    read_by = serializers.DictField(
        child=serializers.CharField(),
        read_only=True,
        allow_null=True,
        help_text="User id -> ISO 8601 time that participant read the message.",
    )

    class Meta:
        model = Message
        list_serializer_class = UserNamesListSerializer
        fields = [
            "id",
            "thread_id",
            "sender_id",
            "sender_name",
            "body",
            "attachments",
            "is_internal_note",
            "read_by",
            "sent_at",
        ]
        read_only_fields = fields

    def user_ids(self, instance: Message) -> Iterable[uuid.UUID | None]:
        return (instance.sender_id,)

    def get_sender_name(self, message: Message) -> str | None:
        """First and last name; null for a sender without one, never their email or phone."""
        return self.user_name(message.sender_id)


class MessageCreateSerializer(serializers.Serializer):
    """Shape only. Who may post, and what, is `services.post_message`'s rule."""

    body = serializers.CharField(max_length=MESSAGE_BODY_MAX_LENGTH)
    attachments = serializers.ListField(
        child=serializers.UUIDField(), required=False, allow_null=True, default=None
    )
    is_internal_note = serializers.BooleanField(required=False, default=False)


class MarkReadResultSerializer(serializers.Serializer):
    """`:mark-read`'s result — how many messages it stamped."""

    marked = serializers.IntegerField()


class ThreadRecipientSerializer(serializers.Serializer):
    """A staff member a caller can add to an internal or group thread."""

    user_id = serializers.UUIDField(source="pk")
    name = serializers.CharField(source="get_full_name")
    role = serializers.CharField(source="role_name", allow_null=True)


class ThreadRecipientListResponseSerializer(serializers.Serializer):
    """`GET /message-threads/recipients`'s real response shape — a capped, unpaginated list."""

    data = ThreadRecipientSerializer(many=True)
