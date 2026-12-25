"""Serializer fields shared by the transport resources."""

from __future__ import annotations

from django.db import models
from rest_framework import serializers


class AliveRowField(serializers.PrimaryKeyRelatedField):
    """This school's row that is not soft-deleted; any other id "does not exist" (400)."""

    def get_queryset(self):
        return super().get_queryset().alive()


class ReachableRowField(serializers.PrimaryKeyRelatedField):
    """A row the caller may read; any other id "does not exist" (ADR-0031)."""

    model: type[models.Model]

    def get_queryset(self):
        request = self.context.get("request")
        if request is None:
            return self.model._default_manager.none()
        return self.reachable(request.user)

    def reachable(self, user):
        raise NotImplementedError
