"""Filters for `/generated-documents`."""

from __future__ import annotations

import django_filters

from apps.certificates_documents.models import GeneratedDocument, TemplateCategory


class GeneratedDocumentFilterSet(django_filters.FilterSet):
    """Foreign keys are plain ids: a `ModelChoiceFilter` would look each one up first."""

    document_template_id = django_filters.UUIDFilter(field_name="document_template_id")
    student_id = django_filters.UUIDFilter(field_name="student_id")
    staff_id = django_filters.UUIDFilter(field_name="staff_id")
    category = django_filters.ChoiceFilter(
        field_name="document_template__category", choices=TemplateCategory.choices
    )

    class Meta:
        model = GeneratedDocument
        fields = {
            "status": ["exact"],
            "subject_type": ["exact"],
            "requested_in_portal": ["exact"],
        }
