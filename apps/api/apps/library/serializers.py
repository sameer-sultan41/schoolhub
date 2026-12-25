"""Serializer helpers every library resource package shares."""

from __future__ import annotations

from rest_framework import serializers

READ_ONLY_FIELDS = ("id", "created_at", "updated_at")


def _fk(model, **kwargs) -> serializers.PrimaryKeyRelatedField:
    """A foreign key over the tenant-scoped manager. It still finds soft-deleted rows, so the
    caller refuses those."""
    return serializers.PrimaryKeyRelatedField(queryset=model.objects, **kwargs)


def collapse_whitespace(value: str) -> str:
    return " ".join(value.split())
