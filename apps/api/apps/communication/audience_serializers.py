"""The typed `audience_filter` and its tenant check, shared by every write that targets an audience.

Broadcasts, announcements and notices store the same keys `audience.resolve_audience` reads,
so they validate them the same way: every targeting id must be a live row of the caller's
tenant, else **404** (§11). Plain UUIDs, not related fields, because a related field answers
an unknown id with a 400 naming it.
"""

from __future__ import annotations

import uuid

from django.db.models import QuerySet
from rest_framework import serializers
from rest_framework.exceptions import NotFound

from apps.school_organization.models import Campus, Class, House, Section
from core.rbac.models import User

# The `audience_filter` keys that name tenant rows, each checked against its table.
TARGETING_ID_KEYS = ("class_ids", "section_ids", "house_ids", "campus_ids", "user_ids")


class AudienceFilterSerializer(serializers.Serializer):
    """The `audience_filter` keys `audience.resolve_audience` reads."""

    class_ids = serializers.ListField(child=serializers.UUIDField(), required=False)
    section_ids = serializers.ListField(child=serializers.UUIDField(), required=False)
    house_ids = serializers.ListField(child=serializers.UUIDField(), required=False)
    campus_ids = serializers.ListField(child=serializers.UUIDField(), required=False)
    user_ids = serializers.ListField(child=serializers.UUIDField(), required=False)
    role_slugs = serializers.ListField(child=serializers.CharField(), required=False)


def validate_audience_targets(
    audience_filter: dict | None,
    *,
    tenant_id: uuid.UUID,
    campus_id: uuid.UUID | None = None,
) -> dict:
    """404 unless every targeting id (and ``campus_id``) is a live row of the tenant.

    Returns the filter JSON-ready (ids as strings), as it is stored and audited.
    """
    audience_filter = audience_filter or {}
    targets: dict[str, QuerySet] = {
        "class_ids": Class.objects.filter(tenant_id=tenant_id, deleted_at__isnull=True),
        "section_ids": Section.objects.filter(tenant_id=tenant_id, deleted_at__isnull=True),
        "house_ids": House.objects.filter(tenant_id=tenant_id, deleted_at__isnull=True),
        "campus_ids": Campus.objects.filter(tenant_id=tenant_id, deleted_at__isnull=True),
        "user_ids": User.objects.filter(tenant_id=tenant_id, deleted_at__isnull=True),
    }
    for key in TARGETING_ID_KEYS:
        _assert_all_found(targets[key], audience_filter.get(key) or [])
    if campus_id is not None:
        _assert_all_found(targets["campus_ids"], [campus_id])

    return {key: [str(value) for value in values] for key, values in audience_filter.items()}


def _assert_all_found(queryset: QuerySet, ids: list[uuid.UUID]) -> None:
    """404 unless every id is a row of ``queryset`` — never says which one is missing."""
    wanted = set(ids)
    if not wanted:
        return
    found = set(queryset.filter(pk__in=wanted).values_list("pk", flat=True))
    if found != wanted:
        raise NotFound()
