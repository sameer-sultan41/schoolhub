"""Serializer fields shared by the transport resources."""

from __future__ import annotations

from rest_framework import serializers


class AliveRowField(serializers.PrimaryKeyRelatedField):
    """This school's row that is not soft-deleted; any other id "does not exist" (400)."""

    def get_queryset(self):
        return super().get_queryset().alive()
