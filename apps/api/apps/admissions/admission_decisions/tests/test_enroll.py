"""The enrollment handoff (D11): an accepted, confirmed applicant becomes a student.

`POST /admission-decisions/{id}:enroll` and `GET /admission-decisions/{id}/guardian-candidates`.
URLs are literal strings: the URL is the contract.
"""

from __future__ import annotations

import datetime
import uuid
from concurrent.futures import ThreadPoolExecutor
from unittest import mock

from django.db import connections
from django.test import TransactionTestCase
from django.utils import timezone
from rest_framework import status
from rest_framework.exceptions import APIException

from apps.admissions.admission_decisions.tests.base import URL, VIEW, DecisionsTestCase
from apps.admissions.models import (
    AdmissionDecision,
    Application,
    ApplicationStatus,
    DecisionOutcome,
    DecisionStatus,
    DocumentType,
    VerificationStatus,
)
from apps.admissions.tests.factories import (
    AcademicSessionFactory,
    AdmissionCampaignFactory,
    AdmissionDecisionFactory,
    ApplicationFactory,
    CampusFactory,
    ClassFactory,
    TenantFactory,
    grant,
)
from apps.admissions.tests.races import LOCK_WAIT_SECONDS, ContenderPid, wait_until_blocked
from apps.school_organization.tests.factories import SectionFactory
from apps.student_management.models import (
    EmergencyContact,
    EnrollmentStatus,
    Guardian,
    Student,
    StudentDocument,
    StudentEnrollment,
    StudentGuardian,
)
from apps.student_management.tests.factories import (
    GuardianFactory,
    StudentFactory,
    StudentGuardianFactory,
)
from core.api.exceptions import DomainRuleViolation
from core.files.models import File, FileStatus
from core.files.storage import NullPresigner
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_atomic, tenant_context

ENROLL = "admissions.application.enroll"
STUDENT_CREATE = "students.student.create"
GUARDIAN_VIEW = "students.guardian.view"
GUARDIAN_PHONE = "+923001112233"
ENROLL_SERVICE = "apps.admissions.admission_decisions.services.enroll"


class EnrollTestCase(DecisionsTestCase):
    """An accepted, confirmed applicant on `self.campus`, and a section to enroll into."""

    def setUp(self) -> None:
        super().setUp()
        self.presigner = mock.Mock(spec=NullPresigner)
        patcher = mock.patch("core.files.services.get_presigner", return_value=self.presigner)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.application = self.ready(
            self.application,
            status=ApplicationStatus.ACCEPTED,
            campus=self.campus,
            applicant_name="Ali Khan",
            applicant_dob=datetime.date(2020, 5, 1),
            guardian_name="Sara Khan",
            guardian_phone=GUARDIAN_PHONE,
        )
        self.decision = self.confirmed_accept(self.application)
        with tenant_context(self.tenant.id):
            self.section = SectionFactory(
                tenant=self.tenant, school_class=self.school_class, campus=self.campus
            )

    def confirmed_accept(self, application: Application, **overrides) -> AdmissionDecision:
        fields = {
            "application": application,
            "decision": DecisionOutcome.ACCEPTED,
            "status": DecisionStatus.APPROVED,
            "offer_expires_at": timezone.now() + datetime.timedelta(days=7),
            "offer_confirmed_at": timezone.now(),
            "created_by": self.drafter_id,
            "decided_by": uuid.uuid4(),
            "decided_at": timezone.now(),
        }
        fields.update(overrides)
        return self.make_decision(**fields)

    def allow_enroller(self) -> None:
        self.allow(VIEW, ENROLL, STUDENT_CREATE, GUARDIAN_VIEW)

    def body(self, **overrides) -> dict:
        body = {
            "first_name": "Ali",
            "last_name": "Khan",
            "gender": "male",
            "section_id": str(self.section.pk),
            "admission_date": "2026-12-01",
            "relationship": "mother",
            "new_guardian": {
                "first_name": "Sara",
                "last_name": "Khan",
                "phone": GUARDIAN_PHONE,
                "email": "sara@example.com",
            },
        }
        body.update(overrides)
        return body

    def enroll(self, decision: AdmissionDecision | None = None, **overrides):
        decision = decision or self.decision
        return self.client.post(
            f"{URL}/{decision.pk}:enroll", self.body(**overrides), format="json"
        )

    def candidates(self, decision: AdmissionDecision | None = None):
        decision = decision or self.decision
        return self.client.get(f"{URL}/{decision.pk}/guardian-candidates")

    def verified(self, document_type: str, title: str = ""):
        return self.make_document(
            document_type=document_type,
            title=title,
            verification_status=VerificationStatus.VERIFIED,
            verified_at=timezone.now(),
            verified_by=uuid.uuid4(),
        )

    def students(self) -> list[Student]:
        with tenant_context(self.tenant.id):
            return list(Student.objects.all())


class EnrollHandoffTests(EnrollTestCase):
    def test_enroll_creates_student_guardian_contact_enrollment_documents(self) -> None:
        self.allow_enroller()
        birth = self.verified(DocumentType.BIRTH_CERTIFICATE)
        transfer = self.verified(DocumentType.TRANSFER_CERTIFICATE)
        applicant_id = self.verified(DocumentType.ID_DOCUMENT)
        other = self.verified(DocumentType.OTHER, title="Vaccination card")
        self.make_document(document_type=DocumentType.PHOTO)  # pending: not carried over
        source_files = {birth.file_id, transfer.file_id, applicant_id.file_id, other.file_id}

        response = self.enroll()

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        with tenant_context(self.tenant.id):
            student = Student.objects.get()
            self.assertEqual(response.json()["data"]["enrolled_student_id"], str(student.pk))
            self.assertEqual((student.first_name, student.last_name), ("Ali", "Khan"))
            self.assertEqual(student.date_of_birth, datetime.date(2020, 5, 1))
            self.assertEqual(student.campus_id, self.campus.pk)

            guardian = Guardian.objects.get()
            self.assertEqual((guardian.first_name, guardian.phone), ("Sara", GUARDIAN_PHONE))
            link = StudentGuardian.objects.get(student=student)
            self.assertEqual(link.guardian_id, guardian.pk)
            self.assertEqual(link.relationship, "mother")
            self.assertTrue(link.is_primary)
            self.assertTrue(link.is_fee_responsible)

            contact = EmergencyContact.objects.get(student=student)
            self.assertEqual(contact.phone, guardian.phone)
            self.assertEqual(contact.name, "Sara Khan")
            self.assertEqual(contact.relationship, "mother")

            enrollment = StudentEnrollment.objects.get(student=student)
            self.assertEqual(enrollment.status, EnrollmentStatus.ACTIVE)
            self.assertEqual(enrollment.section_id, self.section.pk)
            self.assertEqual(enrollment.academic_session_id, self.session.pk)
            self.assertEqual(enrollment.school_class_id, self.school_class.pk)

            documents = list(StudentDocument.objects.filter(student=student).select_related("file"))
            self.assertEqual(
                sorted((d.document_type, d.title) for d in documents),
                sorted(
                    [
                        ("birth_certificate", "Birth certificate"),
                        ("prior_transfer_certificate", "Transfer certificate"),
                        ("other", "Applicant ID document"),
                        ("other", "Vaccination card"),
                    ]
                ),
            )
            for document in documents:
                self.assertNotIn(document.file_id, source_files)  # a new File, not a shared one
                self.assertEqual(document.file.purpose, "student.document")
            self.assertEqual(self.presigner.copy.call_count, 4)

            self.decision.refresh_from_db()
            self.application.refresh_from_db()
        self.assertEqual(self.decision.enrolled_student_id, student.pk)
        self.assertIsNotNone(self.decision.enrolled_at)
        self.assertEqual(self.application.status, ApplicationStatus.ENROLLED)
        entry = self.audit_entry(action="enroll", resource_id=self.decision.pk)
        self.assertIsNotNone(entry)

    def test_existing_guardian_linked_only_when_chosen(self) -> None:
        self.allow_enroller()
        with tenant_context(self.tenant.id):
            # One number typed two ways, and a third guardian on another number.
            national = GuardianFactory(tenant=self.tenant, phone="0300 1112233", email=None)
            chosen = GuardianFactory(tenant=self.tenant, phone=GUARDIAN_PHONE, email="m@x.com")
            GuardianFactory(tenant=self.tenant, phone="+923009998877")
            sibling = StudentFactory(tenant=self.tenant, campus=self.campus)
            StudentGuardianFactory(tenant=self.tenant, student=sibling, guardian=chosen)

        listed = self.candidates()

        self.assertEqual(listed.status_code, status.HTTP_200_OK, listed.json())
        rows = {row["id"]: row for row in listed.json()["data"]}
        self.assertEqual(set(rows), {str(national.pk), str(chosen.pk)})
        self.assertEqual(
            rows[str(chosen.pk)],
            {
                "id": str(chosen.pk),
                "first_name": chosen.first_name,
                "last_name": chosen.last_name,
                "phone": GUARDIAN_PHONE,
                "email": "m@x.com",
                "children_count": 1,
            },
        )
        self.assertEqual(rows[str(national.pk)]["email"], "")
        self.assertEqual(rows[str(national.pk)]["children_count"], 0)

        response = self.enroll(new_guardian=None, guardian_id=str(chosen.pk))

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        with tenant_context(self.tenant.id):
            student = Student.objects.get(pk=response.json()["data"]["enrolled_student_id"])
            links = list(StudentGuardian.objects.filter(student=student))
            self.assertEqual([link.guardian_id for link in links], [chosen.pk])
            self.assertEqual(Guardian.objects.count(), 3)  # none created

    def test_guardian_and_new_guardian_both_or_neither_is_400(self) -> None:
        self.allow_enroller()
        with tenant_context(self.tenant.id):
            existing = GuardianFactory(tenant=self.tenant)
        both = self.enroll(guardian_id=str(existing.pk))
        neither = self.enroll(new_guardian=None)

        self.assertEqual(both.status_code, status.HTTP_400_BAD_REQUEST, both.json())
        self.assertEqual(neither.status_code, status.HTTP_400_BAD_REQUEST, neither.json())
        self.assertEqual(self.students(), [])

    def test_enroll_key_alone_without_student_create_is_403(self) -> None:
        self.allow(VIEW, ENROLL, GUARDIAN_VIEW)

        response = self.enroll()

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN, response.json())
        self.assertEqual(self.students(), [])
        with tenant_context(self.tenant.id):
            self.assertEqual(Guardian.objects.count(), 0)

    def test_campus_required_when_application_and_campaign_have_none(self) -> None:
        self.allow_enroller()
        self.ready(self.application, campus=None, status=ApplicationStatus.ACCEPTED)
        self.set_campaign(campus=None)

        missing = self.enroll()
        given = self.enroll(campus_id=str(self.campus.pk))

        self.assertEqual(missing.status_code, status.HTTP_400_BAD_REQUEST, missing.json())
        self.assertIn("campus_id", self.error_fields(missing))
        self.assertEqual(given.status_code, status.HTTP_201_CREATED, given.json())
        self.assertEqual([s.campus_id for s in self.students()], [self.campus.pk])

    def test_campus_outside_the_callers_reach_is_400(self) -> None:
        self.ready(self.application, campus=None, status=ApplicationStatus.ACCEPTED)
        self.set_campaign(campus=None)
        with tenant_context(self.tenant.id):
            other_campus = CampusFactory(tenant=self.tenant)
        grant(
            self.user,
            VIEW,
            ENROLL,
            STUDENT_CREATE,
            GUARDIAN_VIEW,
            scope=RecordScope.CAMPUS,
            scope_ref=other_campus.pk,
        )

        response = self.enroll(campus_id=str(self.campus.pk))

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST, response.json())
        self.assertIn("campus_id", self.error_fields(response))
        self.assertEqual(self.students(), [])

    def test_enroll_requires_confirmed_offer(self) -> None:
        self.allow_enroller()
        with tenant_context(self.tenant.id):
            AdmissionDecision.objects.filter(pk=self.decision.pk).update(offer_confirmed_at=None)

        response = self.enroll()

        self.assertEqual(response.status_code, status.HTTP_409_CONFLICT, response.json())
        self.assertEqual(response.json()["error"]["code"], "offer_not_confirmed")
        self.assertEqual(self.students(), [])

    def test_enroll_refuses_a_decision_that_is_not_an_approved_accept(self) -> None:
        self.allow_enroller()
        with tenant_context(self.tenant.id):
            AdmissionDecision.objects.filter(pk=self.decision.pk).update(
                status=DecisionStatus.SUPERSEDED
            )

        response = self.enroll()

        self.assertEqual(response.status_code, status.HTTP_409_CONFLICT, response.json())
        self.assertEqual(self.students(), [])

    def test_student_duplicate_rule_surfaces_as_400_not_500(self) -> None:
        self.allow_enroller()
        with tenant_context(self.tenant.id):
            StudentFactory(
                tenant=self.tenant,
                campus=self.campus,
                first_name="Ali",
                last_name="Khan",
                date_of_birth=datetime.date(2020, 5, 1),
            )

        refused = self.enroll()
        overridden = self.enroll(duplicate_override_reason="Twins.")

        self.assertEqual(refused.status_code, status.HTTP_400_BAD_REQUEST, refused.json())
        self.assertEqual(refused.json()["error"]["code"], "duplicate_student")
        self.assertEqual(overridden.status_code, status.HTTP_201_CREATED, overridden.json())
        self.assertEqual(len(self.students()), 2)

    def test_section_must_belong_to_campaign_session_and_class(self) -> None:
        self.allow_enroller()
        with tenant_context(self.tenant.id):
            other_class = SectionFactory(
                tenant=self.tenant,
                school_class=ClassFactory(tenant=self.tenant),
                campus=self.campus,
            )
            other_campus = SectionFactory(
                tenant=self.tenant,
                school_class=self.school_class,
                campus=CampusFactory(tenant=self.tenant),
            )
        for section_id in (other_class.pk, other_campus.pk, uuid.uuid4()):
            with self.subTest(section_id=section_id):
                response = self.enroll(section_id=str(section_id))
                self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST, response.json())
                self.assertIn("section_id", self.error_fields(response))
        self.assertEqual(self.students(), [])

    def test_candidates_need_the_enroll_key(self) -> None:
        self.allow(VIEW, GUARDIAN_VIEW)

        self.assertEqual(self.candidates().status_code, status.HTTP_403_FORBIDDEN)

    def test_a_verified_document_whose_file_cannot_be_served_is_409_before_any_write(
        self,
    ) -> None:
        self.allow_enroller()
        self.verified(DocumentType.BIRTH_CERTIFICATE)
        pending = self.verified(DocumentType.REPORT_CARD, title="Grade 2 report")
        deleted = self.verified(DocumentType.PHOTO)
        with tenant_context(self.tenant.id):
            File.objects.filter(pk=pending.file_id).update(status=FileStatus.PENDING)
            File.objects.filter(pk=deleted.file_id).update(deleted_at=timezone.now())

        response = self.enroll()

        self.assertEqual(response.status_code, status.HTTP_409_CONFLICT, response.json())
        error = response.json()["error"]
        self.assertEqual(error["code"], "document_unavailable")
        self.assertIn(error["meta"]["document_id"], {str(pending.pk), str(deleted.pk)})
        self.assertIn("document_type", error["meta"])
        self.assertEqual(self.students(), [])
        self.presigner.copy.assert_not_called()
        with tenant_context(self.tenant.id):
            self.assertEqual(Guardian.objects.count(), 0)

    def test_enrolling_an_enrolled_applicant_is_409_naming_the_student(self) -> None:
        self.allow_enroller()
        with tenant_context(self.tenant.id):
            student = StudentFactory(tenant=self.tenant, campus=self.campus)
            AdmissionDecision.objects.filter(pk=self.decision.pk).update(
                enrolled_student=student, enrolled_at=timezone.now()
            )
            Application.objects.filter(pk=self.application.pk).update(
                status=ApplicationStatus.ENROLLED
            )

        response = self.enroll()

        self.assertEqual(response.status_code, status.HTTP_409_CONFLICT, response.json())
        error = response.json()["error"]
        self.assertEqual(error["code"], "already_enrolled")
        self.assertEqual(error["meta"], {"enrolled_student_id": str(student.pk)})
        self.assertEqual(self.students(), [student])


class EnrollServiceAtomicityTests(EnrollTestCase):
    """The service on its own: a failure anywhere leaves nothing behind."""

    def call(self):
        from apps.admissions.admission_decisions.services.enroll import (
            NewGuardian,
            enroll_applicant,
        )

        with tenant_atomic(self.tenant.id):
            return enroll_applicant(
                decision=self.decision,
                first_name="Ali",
                last_name="Khan",
                gender="male",
                campus=self.campus,
                section=self.section,
                admission_date=datetime.date(2026, 12, 1),
                relationship="mother",
                guardian=None,
                new_guardian=NewGuardian(
                    first_name="Sara", last_name="Khan", phone=GUARDIAN_PHONE, email=""
                ),
                actor_id=self.user.pk,
                tenant_id=self.tenant.pk,
            )

    def assert_nothing_left(self) -> None:
        with tenant_context(self.tenant.id):
            self.assertEqual(Student.objects.count(), 0)
            self.assertEqual(Guardian.objects.count(), 0)
            self.assertEqual(StudentGuardian.objects.count(), 0)
            self.assertEqual(EmergencyContact.objects.count(), 0)
            self.assertEqual(File.objects.filter(purpose="student.document").count(), 0)
            self.decision.refresh_from_db()
            self.application.refresh_from_db()
        self.assertIsNone(self.decision.enrolled_student_id)
        self.assertEqual(self.application.status, ApplicationStatus.ACCEPTED)

    def test_failure_mid_handoff_rolls_back_everything(self) -> None:
        with (
            mock.patch(
                f"{ENROLL_SERVICE}.enroll_student",
                side_effect=DomainRuleViolation({"non_field": "Forced."}),
            ),
            self.assertRaises(DomainRuleViolation),
        ):
            self.call()

        self.assert_nothing_left()

    def test_failure_after_the_copies_deletes_the_copied_objects(self) -> None:
        self.verified(DocumentType.BIRTH_CERTIFICATE)
        self.verified(DocumentType.REPORT_CARD)
        from apps.admissions.admission_decisions.services import enroll as module

        real = module.add_student_document
        calls = {"n": 0}

        def second_fails(**kwargs):
            calls["n"] += 1
            if calls["n"] == 2:
                raise RuntimeError("storage row failed")
            return real(**kwargs)

        with (
            mock.patch(f"{ENROLL_SERVICE}.add_student_document", side_effect=second_fails),
            self.assertRaises(RuntimeError),
        ):
            self.call()

        copied = {c.kwargs["storage_key"] for c in self.presigner.copy.call_args_list}
        deleted = {c.kwargs["storage_key"] for c in self.presigner.delete.call_args_list}
        self.assertEqual(len(copied), 2)
        self.assertEqual(deleted, copied)
        self.assert_nothing_left()


class EnrollRaceTests(TransactionTestCase):
    """Two enrollers on one decision: the campaign lock serialises them (L30)."""

    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        with tenant_atomic(self.tenant.id):
            self.campus = CampusFactory(tenant=self.tenant)
            school_class = ClassFactory(tenant=self.tenant)
            campaign = AdmissionCampaignFactory(
                tenant=self.tenant,
                academic_session=AcademicSessionFactory(tenant=self.tenant, is_current=True),
                target_class_ids=[str(school_class.pk)],
                campus=self.campus,
            )
            application = ApplicationFactory(
                tenant=self.tenant,
                admission_campaign=campaign,
                school_class=school_class,
                campus=self.campus,
                status=ApplicationStatus.ACCEPTED,
            )
            self.decision = AdmissionDecisionFactory(
                tenant=self.tenant,
                application=application,
                decision=DecisionOutcome.ACCEPTED,
                status=DecisionStatus.APPROVED,
                offer_confirmed_at=timezone.now(),
                created_by=uuid.uuid4(),
                decided_by=uuid.uuid4(),
                decided_at=timezone.now(),
            )
            self.section = SectionFactory(
                tenant=self.tenant, school_class=school_class, campus=self.campus
            )

    def enroll(self) -> Student:
        from apps.admissions.admission_decisions.services.enroll import (
            NewGuardian,
            enroll_applicant,
        )

        return enroll_applicant(
            decision=self.decision,
            first_name="Ali",
            last_name="Khan",
            gender="male",
            campus=self.campus,
            section=self.section,
            admission_date=datetime.date(2026, 12, 1),
            relationship="father",
            guardian=None,
            new_guardian=NewGuardian(
                first_name="Omar", last_name="Khan", phone=GUARDIAN_PHONE, email=""
            ),
            # Twins at the desk: the duplicate rule must not be what stops the second.
            duplicate_override_reason="Second enroller.",
            actor_id=uuid.uuid4(),
            tenant_id=self.tenant.pk,
        )

    def test_enroll_twice_creates_one_student(self) -> None:
        pid = ContenderPid()

        def contender() -> Student | APIException:
            try:
                with tenant_atomic(self.tenant.id):
                    pid.record()
                    return self.enroll()
            except APIException as exc:
                return exc
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=1) as pool:
            with tenant_atomic(self.tenant.id):
                self.enroll()
                contending = pool.submit(contender)
                wait_until_blocked(self, contending, pid, "second enroll")
            second = contending.result(timeout=LOCK_WAIT_SECONDS)

        assert isinstance(second, APIException)
        self.assertEqual(second.status_code, 409)
        with tenant_atomic(self.tenant.id):
            self.assertEqual(Student.objects.count(), 1)
            self.assertEqual(Guardian.objects.count(), 1)
