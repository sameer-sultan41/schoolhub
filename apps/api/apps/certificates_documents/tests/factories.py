"""Factories for the certificates_documents tests.

See school_organization/tests/factories.py's module docstring for why every factory writes
through the tenant-scoped default manager inside ``tenant_context(...)``. The factories that
belong to other modules are re-exported here, so a test imports its whole fixture vocabulary
from one place.
"""

from __future__ import annotations

import uuid

import factory
from django.utils import timezone

from apps.attendance.tests.factories import (
    AcademicSessionFactory,
    CampusFactory,
    StaffFactory,
    TenantFactory,
    UserFactory,
    authenticate,
    disable_feature,
    enable_feature,
    grant,
)
from apps.certificates_documents.models import (
    DocumentTemplate,
    GeneratedDocument,
    IssuedCertificate,
    SubjectType,
    TemplateCategory,
    TemplateStatus,
)
from apps.school_organization.tests.factories import ClassFactory, SectionFactory
from apps.student_management.tests.factories import (
    GuardianFactory,
    StudentEnrollmentFactory,
    StudentFactory,
    StudentGuardianFactory,
)
from core.tenancy.context import tenant_context
from core.tenancy.models import TenantSettings

__all__ = [
    "AcademicSessionFactory",
    "CampusFactory",
    "ClassFactory",
    "DocumentTemplateFactory",
    "GeneratedDocumentFactory",
    "GuardianFactory",
    "IssuedCertificateFactory",
    "SectionFactory",
    "StaffFactory",
    "StudentEnrollmentFactory",
    "StudentFactory",
    "StudentGuardianFactory",
    "TenantFactory",
    "UserFactory",
    "authenticate",
    "configure_certificates",
    "disable_feature",
    "enable_feature",
    "grant",
]


def configure_certificates(tenant, **keys) -> None:
    """Merge keys into the tenant's `certificates` settings, leaving the rest alone."""
    with tenant_context(tenant.id):
        row, _ = TenantSettings.objects.get_or_create(tenant=tenant)
        row.certificates = {**(row.certificates or {}), **keys}
        row.save(update_fields=["certificates", "updated_at"])


class DocumentTemplateFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = DocumentTemplate

    name = factory.Sequence(lambda n: f"Template {n}")
    code = factory.Sequence(lambda n: f"template-{n}")
    category = TemplateCategory.BONAFIDE
    subject_type = SubjectType.STUDENT
    body_html = "<p>{{student.full_name}}</p>"
    merge_fields = factory.LazyFunction(
        lambda: [
            {
                "key": "student.full_name",
                "label": "Student name",
                "source": "record",
                "required": True,
                "requester_may_fill": False,
            }
        ]
    )
    status = TemplateStatus.ACTIVE


class GeneratedDocumentFactory(factory.django.DjangoModelFactory):
    """The caller passes `document_template` and the subject, all of one tenant."""

    class Meta:
        model = GeneratedDocument

    subject_type = SubjectType.STUDENT


class IssuedCertificateFactory(factory.django.DjangoModelFactory):
    """The caller passes `generated_document` and the subject, all of one tenant."""

    class Meta:
        model = IssuedCertificate

    certificate_type = TemplateCategory.BONAFIDE
    template_code = "bonafide"
    serial_number = factory.Sequence(lambda n: f"CERT/{n:05d}")
    verification_code = factory.Sequence(lambda n: f"{n:043d}")
    holder_name = "Test Holder"
    issued_at = factory.LazyFunction(timezone.now)
    approved_by = factory.LazyFunction(uuid.uuid4)
