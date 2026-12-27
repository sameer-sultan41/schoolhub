"""`DesignationFilterSet` — `/designations` query filters (module doc §16)."""

from __future__ import annotations

import django_filters

from apps.staff_management.models import Designation


class DesignationFilterSet(django_filters.FilterSet):
    class Meta:
        model = Designation
        fields = ["is_active"]
