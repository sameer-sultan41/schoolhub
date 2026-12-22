"""Factories for the admissions tests.

See school_organization/tests/factories.py's module docstring for why every factory
writes through the tenant-scoped default manager inside ``tenant_context(...)``.
No SubFactory defaults for related rows: a campaign, class, campus, application or
interviewer must belong to the same tenant as the row, so callers pass them.
"""

from __future__ import annotations

import datetime

import factory
from django.utils import timezone

from apps.academics.tests.factories import enable_feature
from apps.admissions.models import (
    AdmissionCampaign,
    AdmissionDecision,
    Application,
    ApplicationDocument,
    CampaignStatus,
    DecisionOutcome,
    DecisionStatus,
    DocumentType,
    Enquiry,
    EnquirySource,
    Interview,
    Lead,
)
from apps.fees_finance.tests.factories import disable_feature
from apps.school_organization.tests.factories import (
    SESSION_END,
    SESSION_START,
    AcademicSessionFactory,
    CampusFactory,
    ClassFactory,
    TenantFactory,
    UserFactory,
    authenticate,
    grant,
)
from apps.staff_management.tests.factories import StaffFactory
from core.files.tests.factories import FileFactory


class AdmissionCampaignFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = AdmissionCampaign

    name = factory.Sequence(lambda n: f"Intake {n}")
    start_date = SESSION_START
    end_date = SESSION_END
    status = CampaignStatus.OPEN


class EnquiryFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = Enquiry

    source = EnquirySource.WALK_IN
    enquirer_name = factory.Sequence(lambda n: f"Parent {n}")
    phone = factory.Sequence(lambda n: f"+92301{n:07d}")


class LeadFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = Lead

    guardian_name = factory.Sequence(lambda n: f"Guardian {n}")
    phone = factory.Sequence(lambda n: f"+92302{n:07d}")
    student_name = factory.Sequence(lambda n: f"Child {n}")


class ApplicationFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = Application

    # Not the real `APP-{year}-{seq:05d}` shape, so a factory row never takes a number the
    # tenant's counter is about to allocate.
    application_no = factory.Sequence(lambda n: f"FACTORY-{n:05d}")
    applicant_name = factory.Sequence(lambda n: f"Applicant {n}")
    applicant_dob = datetime.date(2020, 1, 15)
    guardian_name = factory.Sequence(lambda n: f"Guardian {n}")
    guardian_phone = factory.Sequence(lambda n: f"+92303{n:07d}")


class ApplicationDocumentFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = ApplicationDocument

    document_type = DocumentType.BIRTH_CERTIFICATE


class InterviewFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = Interview

    scheduled_at = factory.LazyFunction(lambda: timezone.now() + datetime.timedelta(days=2))


class AdmissionDecisionFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = AdmissionDecision

    decision = DecisionOutcome.ACCEPTED
    status = DecisionStatus.PENDING_APPROVAL
    offer_expires_at = factory.LazyFunction(lambda: timezone.now() + datetime.timedelta(days=7))


__all__ = [
    "AcademicSessionFactory",
    "AdmissionCampaignFactory",
    "AdmissionDecisionFactory",
    "ApplicationDocumentFactory",
    "ApplicationFactory",
    "CampusFactory",
    "ClassFactory",
    "EnquiryFactory",
    "FileFactory",
    "InterviewFactory",
    "LeadFactory",
    "StaffFactory",
    "TenantFactory",
    "UserFactory",
    "authenticate",
    "disable_feature",
    "enable_feature",
    "grant",
]
