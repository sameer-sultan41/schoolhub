"""Filters for `/asset-assignments`."""

from __future__ import annotations

import django_filters
from django.db.models import Q

from apps.inventory_assets.models import AssetAssignment, AssignmentStatus


class AssetAssignmentFilterSet(django_filters.FilterSet):
    asset_id = django_filters.UUIDFilter(field_name="asset_id")
    staff_id = django_filters.UUIDFilter(field_name="staff_id")
    room_id = django_filters.UUIDFilter(field_name="room_id")
    overdue = django_filters.BooleanFilter(
        method="filter_overdue", help_text="Not returned, and due back before today."
    )

    class Meta:
        model = AssetAssignment
        fields = {"status": ["exact"], "assignee_type": ["exact"]}

    def filter_overdue(self, queryset, name, value):
        today = self.request.tenant.local_date()
        overdue = Q(status=AssignmentStatus.ACTIVE, due_back_on__lt=today)
        return queryset.filter(overdue if value else ~overdue)
