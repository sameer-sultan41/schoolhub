"""Filter set for `/application-documents` (module doc §16: `application`)."""

from __future__ import annotations

import django_filters

from apps.admissions.models import ApplicationDocument


class ApplicationDocumentFilterSet(django_filters.FilterSet):
    application = django_filters.UUIDFilter(field_name="application_id")

    class Meta:
        model = ApplicationDocument
        fields = {"document_type": ["exact"], "verification_status": ["exact"]}
