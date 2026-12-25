"""Filters for `/issued-certificates`."""

from __future__ import annotations

import django_filters

from apps.certificates_documents.models import IssuedCertificate


class IssuedCertificateFilterSet(django_filters.FilterSet):
    """Foreign keys are plain ids: a `ModelChoiceFilter` would look each one up first."""

    student_id = django_filters.UUIDFilter(field_name="student_id")
    staff_id = django_filters.UUIDFilter(field_name="staff_id")
    academic_session_id = django_filters.UUIDFilter(field_name="academic_session_id")

    class Meta:
        model = IssuedCertificate
        fields = {
            "certificate_type": ["exact"],
            "status": ["exact"],
            "issued_at": ["gte", "lte"],
        }
