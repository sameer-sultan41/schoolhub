"""Database constraints on the admissions tables.

Each rule here is also enforced by a service in a later task; the constraint is the
backstop a second code path or a race cannot get past, so each is asserted at the
database, with a positive control beside every refusal.
"""

from __future__ import annotations

from django.db import IntegrityError, transaction
from django.utils import timezone

from apps.admissions.models import (
    DecisionOutcome,
    DecisionStatus,
    EnquiryStatus,
    LeadStage,
    VerificationStatus,
)
from apps.admissions.tests.base import AdmissionsAPITestCase
from apps.admissions.tests.factories import (
    AcademicSessionFactory,
    AdmissionCampaignFactory,
    ApplicationDocumentFactory,
    ApplicationFactory,
    ClassFactory,
    EnquiryFactory,
    FileFactory,
    LeadFactory,
    TenantFactory,
    UserFactory,
)
from core.tenancy.context import tenant_context


class DecisionPartialUniqueTests(AdmissionsAPITestCase):
    """D7: one `pending_approval` and one `approved` decision per application."""

    def approved(self, **overrides):
        fields = {
            "status": DecisionStatus.APPROVED,
            "decided_by": self.user.pk,
            "decided_at": timezone.now(),
        }
        fields.update(overrides)
        return self.make_decision(**fields)

    def test_decision_partial_uniques(self) -> None:
        self.make_decision()
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.make_decision()

    def test_a_second_approved_decision_is_refused(self) -> None:
        self.approved()
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.approved()

    def test_one_approved_and_one_pending_coexist(self) -> None:
        """A waitlisted applicant can get a new draft while the approved waitlist row stays."""
        self.approved(decision=DecisionOutcome.WAITLISTED, reason="Seats full")
        self.make_decision()

    def test_superseded_and_returned_rows_do_not_count(self) -> None:
        self.approved(status=DecisionStatus.SUPERSEDED)
        self.make_decision(status=DecisionStatus.RETURNED)
        self.make_decision(status=DecisionStatus.RETURNED)
        self.approved()
        self.make_decision()

    def test_a_soft_deleted_decision_does_not_count(self) -> None:
        self.make_decision(deleted_at=timezone.now())
        self.make_decision()

    def test_the_rule_is_per_application(self) -> None:
        self.make_decision()
        self.make_decision(application=self.make_application())


class DecisionApproverTests(AdmissionsAPITestCase):
    """Spec §11 and D7: the approver is never the drafter (`created_by`)."""

    def test_decision_check_approver_not_drafter(self) -> None:
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.make_decision(
                created_by=self.user.pk,
                status=DecisionStatus.APPROVED,
                decided_by=self.user.pk,
                decided_at=timezone.now(),
            )

    def test_a_different_approver_is_accepted(self) -> None:
        approver = UserFactory(tenant=self.tenant)
        self.make_decision(
            created_by=self.user.pk,
            status=DecisionStatus.APPROVED,
            decided_by=approver.pk,
            decided_at=timezone.now(),
        )

    def test_an_undecided_draft_has_no_approver_to_compare(self) -> None:
        self.make_decision(created_by=self.user.pk, decided_by=None)


class DecisionReasonAndOfferTests(AdmissionsAPITestCase):
    def test_a_rejected_or_waitlisted_decision_needs_a_reason(self) -> None:
        for outcome in (DecisionOutcome.REJECTED, DecisionOutcome.WAITLISTED):
            with (
                self.subTest(outcome=outcome, reason=""),
                self.assertRaises(IntegrityError),
                transaction.atomic(),
            ):
                self.make_decision(decision=outcome, reason="")
            with self.subTest(outcome=outcome, reason="given"):
                self.make_decision(
                    application=self.make_application(), decision=outcome, reason="Seats full"
                )

    def test_an_approved_accept_needs_an_offer_expiry(self) -> None:
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.make_decision(
                status=DecisionStatus.APPROVED,
                decided_by=self.user.pk,
                decided_at=timezone.now(),
                offer_expires_at=None,
            )

    def test_a_pending_accept_may_leave_the_offer_expiry_for_the_approver(self) -> None:
        self.make_decision(offer_expires_at=None)


class ApplicationTokenTests(AdmissionsAPITestCase):
    """D5: `public_token` holds a sha256 hex digest, unique where set."""

    TOKEN = "a" * 64

    def test_application_token_unique_partial(self) -> None:
        self.make_application(public_token=self.TOKEN)
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.make_application(public_token=self.TOKEN)

    def test_applications_without_a_token_do_not_collide(self) -> None:
        """No token is stored as "", which the partial unique leaves out."""
        self.make_application(public_token="")
        self.make_application(public_token="")

    def test_a_tracking_link_hash_is_unique_where_set(self) -> None:
        self.make_application(tracking_link_hash=self.TOKEN)
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.make_application(tracking_link_hash=self.TOKEN)

    def test_application_numbers_are_unique_per_tenant(self) -> None:
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.make_application(application_no=self.application.application_no)

    def test_the_same_token_in_another_school_is_a_different_row(self) -> None:
        """Lookups are by (tenant, hash): the slug picks the school first (D5)."""
        self.make_application(public_token=self.TOKEN)
        other = TenantFactory()
        with tenant_context(other.id):
            school_class = ClassFactory(tenant=other)
            campaign = AdmissionCampaignFactory(
                tenant=other, academic_session=AcademicSessionFactory(tenant=other)
            )
            ApplicationFactory(
                tenant=other,
                admission_campaign=campaign,
                school_class=school_class,
                public_token=self.TOKEN,
            )


class ReasonRequiredTests(AdmissionsAPITestCase):
    """A closing state without its reason is unauditable. "Unset" is "", never NULL."""

    def test_a_closed_enquiry_needs_a_closed_reason(self) -> None:
        with tenant_context(self.tenant.id):
            with self.assertRaises(IntegrityError), transaction.atomic():
                EnquiryFactory(tenant=self.tenant, status=EnquiryStatus.CLOSED, closed_reason="")
            EnquiryFactory(
                tenant=self.tenant,
                status=EnquiryStatus.CLOSED,
                closed_reason="Chose another school",
            )

    def test_a_lost_lead_needs_a_lost_reason(self) -> None:
        with tenant_context(self.tenant.id):
            with self.assertRaises(IntegrityError), transaction.atomic():
                LeadFactory(tenant=self.tenant, stage=LeadStage.LOST, lost_reason="")
            LeadFactory(tenant=self.tenant, stage=LeadStage.LOST, lost_reason="Relocated")

    def test_a_rejected_document_needs_a_rejection_reason(self) -> None:
        with tenant_context(self.tenant.id):
            file = FileFactory(tenant=self.tenant, purpose="admissions.application-document")
            fields = {
                "tenant": self.tenant,
                "application": self.application,
                "file": file,
                "verification_status": VerificationStatus.REJECTED,
                "verified_by": self.user.pk,
                "verified_at": timezone.now(),
            }
            with self.assertRaises(IntegrityError), transaction.atomic():
                ApplicationDocumentFactory(**fields, rejection_reason="")
            ApplicationDocumentFactory(**fields, rejection_reason="Illegible scan")

    def test_a_lead_score_stays_within_0_to_100(self) -> None:
        with tenant_context(self.tenant.id):
            for score in (-1, 101):
                with (
                    self.subTest(score=score),
                    self.assertRaises(IntegrityError),
                    transaction.atomic(),
                ):
                    LeadFactory(tenant=self.tenant, lead_score=score)
            LeadFactory(tenant=self.tenant, lead_score=100)


class DocumentFilePartialUniqueTests(AdmissionsAPITestCase):
    """A file backs one live application document; a soft-deleted one frees it."""

    def document(self, file, **overrides):
        with tenant_context(self.tenant.id):
            return ApplicationDocumentFactory(
                tenant=self.tenant, application=self.application, file=file, **overrides
            )

    def test_a_second_live_document_on_one_file_is_refused(self) -> None:
        with tenant_context(self.tenant.id):
            file = FileFactory(tenant=self.tenant, purpose="admissions.application-document")
        self.document(file)
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.document(file)

    def test_a_soft_deleted_document_frees_its_file(self) -> None:
        with tenant_context(self.tenant.id):
            file = FileFactory(tenant=self.tenant, purpose="admissions.application-document")
        self.document(file, deleted_at=timezone.now())
        self.document(file)
