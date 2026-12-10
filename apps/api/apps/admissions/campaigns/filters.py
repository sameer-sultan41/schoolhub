"""Filter set for `/admission-campaigns`.

Foreign keys are explicit `UUIDFilter`s, never `Meta.fields` entries: a generated
`ModelChoiceFilter` validates the id against a queryset built without a bound tenant,
which RLS empties (see apps/timetable/rooms/filters.py).
"""

from __future__ import annotations

import django_filters

from apps.admissions.models import AdmissionCampaign


class AdmissionCampaignFilterSet(django_filters.FilterSet):
    academic_session_id = django_filters.UUIDFilter(field_name="academic_session_id")
    campus_id = django_filters.UUIDFilter(field_name="campus_id")

    class Meta:
        model = AdmissionCampaign
        fields = {
            "status": ["exact"],
            "is_published_on_website": ["exact"],
        }
