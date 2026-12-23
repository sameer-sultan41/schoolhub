"""`:bulk-generate`: whom a job prepares for, whom it refuses, and what is left when it breaks."""

from __future__ import annotations

import uuid
from unittest import mock

from apps.certificates_documents.bulk import services
from apps.certificates_documents.bulk.outcomes import SERVER_ERROR
from apps.certificates_documents.bulk.serializers import ONE_SELECTOR
from apps.certificates_documents.bulk.services import (
    BULK_GENERATE_JOB,
    MAX_NAMED_PEOPLE,
    NO_SUCH_PERSON,
    NOT_GENERATED,
    REQUESTER_GONE,
    REQUESTER_NOT_ALLOWED,
    TEMPLATE_GONE,
)
from apps.certificates_documents.documents.rules import STILL_ENROLLED
from apps.certificates_documents.documents.tests.base import (
    DOCUMENTS,
    PREPARER_KEYS,
    DocumentAPITestCase,
    field,
)
from apps.certificates_documents.job_requester import MODULE_OFF
from apps.certificates_documents.models import (
    DocumentStatus,
    DocumentTemplate,
    GeneratedDocument,
    TemplateCategory,
    TemplateStatus,
)
from apps.certificates_documents.tasks import (
    BULK_GENERATE_JOB_FAILED,
    BULK_GENERATE_JOB_STOPPED,
    BULK_GENERATE_JOB_UNCOUNTED,
    bulk_generate_task,
)
from apps.certificates_documents.tests.factories import (
    AcademicSessionFactory,
    StaffFactory,
    StudentFactory,
    UserFactory,
    disable_feature,
    grant,
)
from apps.school_organization.tests.factories import DepartmentFactory
from apps.staff_management.models import EmploymentStatus
from apps.student_management.models import EnrollmentStatus
from core.audit.models import AuditLog
from core.jobs.models import BackgroundJob, JobStatus
from core.jobs.tests.base import assert_sent_on_commit
from core.rbac.cache import evict_rbac_caches
from core.rbac.models import UserRole
from core.tenancy.context import tenant_context

SECTION_VIEW = "school.section.view"
CLASS_VIEW = "school.class.view"
DEPARTMENT_VIEW = "school.department.view"
MARKER = "MARKER-7731"
TASK_LOG = "apps.certificates_documents.tasks"


class BulkGenerateTestCase(DocumentAPITestCase):
    """A job is queued and run in two steps, so a test can change the school in between."""

    def setUp(self) -> None:
        super().setUp()
        self.allow(*PREPARER_KEYS, SECTION_VIEW, CLASS_VIEW, DEPARTMENT_VIEW)

    def post(self, template: DocumentTemplate, *, client=None, key: str | None = None, **body):
        headers = {"HTTP_IDEMPOTENCY_KEY": key} if key else {}
        return (client or self.client).post(
            f"{DOCUMENTS}:bulk-generate",
            {"document_template_id": str(template.pk), **body},
            format="json",
            **headers,
        )

    def queue(self, template: DocumentTemplate, *, client=None, **body) -> BackgroundJob:
        with self.captureOnCommitCallbacks():
            response = self.post(template, client=client, **body)
        self.assertEqual(response.status_code, 202, response.json())
        with tenant_context(self.tenant.id):
            return BackgroundJob.objects.get(pk=response.json()["data"]["job_id"])

    def run_job(self, job: BackgroundJob, *, user=None) -> BackgroundJob:
        bulk_generate_task.delay(
            tenant_id=str(self.tenant.id),
            job_id=str(job.pk),
            actor_id=str((user or self.user).pk),
        )
        with tenant_context(self.tenant.id):
            job.refresh_from_db()
        return job

    def drafts(self) -> list[GeneratedDocument]:
        with tenant_context(self.tenant.id):
            return list(GeneratedDocument.objects.order_by("created_at"))

    def students_with_a_draft(self) -> set[uuid.UUID | None]:
        return {draft.student_id for draft in self.drafts()}

    def enrolled(self, **values):
        with tenant_context(self.tenant.id):
            student = StudentFactory(tenant=self.tenant, campus=self.campus)
        self.enrol(student, **values)
        return student

    def assert_failed(self, job: BackgroundJob, message: str) -> None:
        self.assertEqual((job.status, job.error), (JobStatus.FAILED, message))
        self.assertEqual(self.document_count(), 0)


class BulkGenerateTests(BulkGenerateTestCase):
    def test_each_student_of_a_section_gets_a_draft(self) -> None:
        template = self.template(field("student.full_name"), field("manual.conduct"))
        second = self.enrolled()
        self.outsider()

        job = self.run_job(
            self.queue(
                template,
                section_id=str(self.section.pk),
                manual={"manual.conduct": "Good"},
                purpose="Bank account",
            )
        )

        self.assertEqual(job.status, JobStatus.SUCCEEDED, job.error)
        self.assertEqual(job.result, {"total": 2, "generated": 2, "failed": 0, "failures": []})
        self.assertEqual(self.students_with_a_draft(), {self.student.pk, second.pk})
        for draft in self.drafts():
            self.assertEqual(draft.status, DocumentStatus.DRAFT)
            self.assertEqual(draft.merge_data["manual.conduct"], "Good")
            self.assertEqual(draft.purpose, "Bank account")
            self.assertEqual(draft.preparer_ids, [self.user.pk])
            self.assertEqual(draft.batch_job_id, job.pk)

    def test_each_draft_is_audited_as_the_requesters(self) -> None:
        self.run_job(self.queue(self.template(), section_id=str(self.section.pk)))

        (draft,) = self.drafts()
        with tenant_context(self.tenant.id):
            entry = AuditLog.objects.get(resource_id=draft.pk, action="create")
        self.assertEqual(entry.actor_id, self.user.pk)

    def test_a_class_covers_all_its_sections_in_the_current_session(self) -> None:
        other_section = self.outsider()
        with tenant_context(self.tenant.id):
            last_year = AcademicSessionFactory(tenant=self.tenant, is_current=False)
        self.enrolled(session=last_year)
        self.enrolled(status=EnrollmentStatus.WITHDRAWN)

        self.run_job(self.queue(self.template(), class_id=str(self.school_class.pk)))

        self.assertEqual(self.students_with_a_draft(), {self.student.pk, other_section.pk})

    def test_a_department_covers_the_staff_still_employed(self) -> None:
        with tenant_context(self.tenant.id):
            department = DepartmentFactory(tenant=self.tenant)
            employed, on_leave, _left = (
                StaffFactory(
                    tenant=self.tenant,
                    campus=self.campus,
                    department=department,
                    employment_status=status,
                )
                for status in (
                    EmploymentStatus.ACTIVE,
                    EmploymentStatus.ON_LEAVE,
                    EmploymentStatus.RESIGNED,
                )
            )

        self.run_job(self.queue(self.staff_template(), department_id=str(department.pk)))

        self.assertEqual({draft.staff_id for draft in self.drafts()}, {employed.pk, on_leave.pk})

    def test_named_staff_each_get_a_letter(self) -> None:
        self.run_job(self.queue(self.staff_template(), staff_ids=[str(self.staff.pk)]))

        self.assertEqual([draft.staff_id for draft in self.drafts()], [self.staff.pk])

    def test_ineligible_students_are_reported_not_fatal(self) -> None:
        """One is refused by a rule, one is unknown and one breaks; the last still gets a draft."""
        self.leave()
        still_here, broken = self.enrolled(), self.enrolled(status=EnrollmentStatus.WITHDRAWN)
        unknown = uuid.uuid4()
        template = self.template(category=TemplateCategory.TRANSFER_CERTIFICATE)
        real = services.document_services.create_draft

        def create_draft(**values):
            if values["subject"].pk == broken.pk:
                raise ValueError(MARKER)
            return real(**values)

        job = self.queue(
            template,
            student_ids=[str(pk) for pk in (still_here.pk, unknown, broken.pk, self.student.pk)],
        )
        with (
            mock.patch.object(services.document_services, "create_draft", create_draft),
            self.assertLogs(services.logger, "ERROR") as logs,
        ):
            self.run_job(job)

        self.assertEqual(job.status, JobStatus.SUCCEEDED, job.error)
        self.assertEqual(
            job.result,
            {
                "total": 4,
                "generated": 1,
                "failed": 3,
                "failures": [
                    {
                        "subject_id": str(still_here.pk),
                        "code": "domain_rule_violation",
                        "message": STILL_ENROLLED,
                    },
                    {
                        "subject_id": str(unknown),
                        "code": "not_found",
                        "message": NO_SUCH_PERSON,
                    },
                    {
                        "subject_id": str(broken.pk),
                        "code": SERVER_ERROR,
                        "message": NOT_GENERATED,
                    },
                ],
            },
        )
        self.assertEqual(self.students_with_a_draft(), {self.student.pk})
        self.assertIn("ValueError", "".join(logs.output))
        self.assertNotIn(MARKER, "".join(logs.output))

    def test_a_transfer_certificate_batch_covers_those_who_left_the_section(self) -> None:
        self.leave()
        still_here = self.enrolled()
        template = self.template(category=TemplateCategory.TRANSFER_CERTIFICATE)

        job = self.run_job(self.queue(template, section_id=str(self.section.pk)))

        self.assertEqual(self.students_with_a_draft(), {self.student.pk})
        self.assertEqual(
            [failure["subject_id"] for failure in job.result["failures"]], [str(still_here.pk)]
        )

    def test_a_missing_typed_value_is_reported_for_each_person(self) -> None:
        template = self.template(field("student.full_name"), field("manual.conduct"))

        job = self.run_job(self.queue(template, student_ids=[str(self.student.pk)]))

        self.assertEqual(job.result["failed"], 1)
        self.assertEqual(job.result["failures"][0]["code"], "domain_rule_violation")
        self.assertEqual(self.document_count(), 0)

    def test_a_person_named_twice_counts_once(self) -> None:
        ids = [str(self.student.pk), str(uuid.uuid4())]

        job = self.run_job(self.queue(self.template(), student_ids=ids * 2))

        self.assertEqual((job.result["total"], job.result["generated"]), (2, 1))
        self.assertEqual([row["subject_id"] for row in job.result["failures"]], ids[1:])
        self.assertEqual(self.document_count(), 1)


class OneDraftPerPersonTests(BulkGenerateTestCase):
    """The skip and the unique constraint on the job and the person. Nothing restarts a job today,
    so these tests put a draft or the job's status in place by hand."""

    def test_a_person_with_a_draft_from_the_job_is_skipped_and_counted(self) -> None:
        second, template = self.enrolled(), self.template()
        job = self.queue(template, section_id=str(self.section.pk))
        self.document(template, batch_job_id=job.pk)

        self.run_job(job)

        self.assertEqual(job.status, JobStatus.SUCCEEDED, job.error)
        self.assertEqual(job.result, {"total": 2, "generated": 2, "failed": 0, "failures": []})
        self.assertEqual(self.document_count(), 2)
        self.assertEqual(self.students_with_a_draft(), {self.student.pk, second.pk})

    def test_a_job_put_back_in_the_queue_by_hand_gives_the_same_result(self) -> None:
        unknown = uuid.uuid4()
        job = self.run_job(
            self.queue(self.template(), student_ids=[str(self.student.pk), str(unknown)])
        )
        first = job.result

        with tenant_context(self.tenant.id):
            BackgroundJob.objects.filter(pk=job.pk).update(status=JobStatus.QUEUED)
        self.run_job(job)

        self.assertEqual(job.result, first)
        self.assertEqual(self.document_count(), 1)

    def test_a_draft_the_constraint_refuses_is_not_a_failure(self) -> None:
        """The draft appears after the job listed whom it still has to prepare for."""
        template = self.template()
        job = self.queue(template, student_ids=[str(self.student.pk)])
        self.document(template, batch_job_id=job.pk)

        with mock.patch.object(services, "_made", return_value=set()):
            self.run_job(job)

        self.assertEqual(job.result["failures"], [])
        self.assertEqual(self.document_count(), 1)

    def test_a_second_delivery_of_a_finished_job_does_nothing(self) -> None:
        job = self.run_job(self.queue(self.template(), student_ids=[str(self.student.pk)]))

        with mock.patch.object(services, "generate_job") as generate_job:
            self.run_job(job)

        generate_job.assert_not_called()


class BrokenJobTests(BulkGenerateTestCase):
    """A new request drafts everyone again, so a job that broke says what it had already made."""

    def queue_for_three(self) -> BackgroundJob:
        self.enrolled()
        self.enrolled()
        return self.queue(self.template(), section_id=str(self.section.pk))

    def break_after_two(self):
        """The third person is never reached: writing the second one's progress fails."""
        return mock.patch.object(
            services, "update_progress_if_due", side_effect=[0, ValueError(MARKER)]
        )

    def test_a_job_that_stops_part_way_says_how_many_it_made(self) -> None:
        job = self.queue_for_three()

        with self.break_after_two(), self.assertLogs(TASK_LOG, "ERROR") as logs:
            self.run_job(job)

        self.assertEqual((job.status, job.error), (JobStatus.FAILED, BULK_GENERATE_JOB_STOPPED))
        self.assertEqual(job.result, {"total": 3, "generated": 2})
        self.assertEqual(self.document_count(), 2)
        (line,) = logs.output
        self.assertIn("ValueError", line)
        self.assertNotIn(MARKER, line)

    def test_a_job_that_stops_before_its_first_draft_can_be_asked_for_again(self) -> None:
        job = self.queue_for_three()

        with (
            mock.patch.object(services, "attempt", side_effect=ValueError(MARKER)),
            self.assertLogs(TASK_LOG, "ERROR"),
        ):
            self.run_job(job)

        self.assert_failed(job, BULK_GENERATE_JOB_FAILED)
        self.assertIsNone(job.result)

    def test_a_failed_count_hides_neither_the_error_nor_the_failure(self) -> None:
        job = self.queue_for_three()

        with (
            self.break_after_two(),
            mock.patch.object(services, "drafts_made", side_effect=KeyError(MARKER)),
            self.assertLogs(TASK_LOG, "ERROR") as logs,
        ):
            self.run_job(job)

        self.assertEqual((job.status, job.error), (JobStatus.FAILED, BULK_GENERATE_JOB_UNCOUNTED))
        self.assertIsNone(job.result)
        first, second = logs.output
        self.assertIn("ValueError", first)
        self.assertIn("KeyError", second)
        self.assertNotIn(MARKER, first + second)

    def test_a_job_that_breaks_shows_a_fixed_message(self) -> None:
        job = self.queue(self.template(), student_ids=[str(self.student.pk)])

        with (
            mock.patch.object(services, "generate_job", side_effect=ValueError(MARKER)),
            self.assertLogs(TASK_LOG, "ERROR") as logs,
        ):
            self.run_job(job)

        self.assert_failed(job, BULK_GENERATE_JOB_FAILED)
        self.assertNotIn(MARKER, "".join(logs.output))


class RequesterScopeTests(BulkGenerateTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.teacher, _ = self.class_teacher()
        self.allow(SECTION_VIEW, CLASS_VIEW, user=self.teacher)
        self.teacher_client = self.bearer_client(self.teacher)

    def test_bulk_respects_requesters_scope(self) -> None:
        """A class teacher prepares for their own section, whatever class or ids they name."""
        outsider = self.outsider()
        template = self.template()

        of_class = self.queue(
            template, client=self.teacher_client, class_id=str(self.school_class.pk)
        )
        self.run_job(of_class, user=self.teacher)

        self.assertEqual(self.students_with_a_draft(), {self.student.pk})
        # Nothing in the result hints at the students left out.
        self.assertEqual(of_class.result, {"total": 1, "generated": 1, "failed": 0, "failures": []})

        unknown = uuid.uuid4()
        by_id = self.queue(
            template, client=self.teacher_client, student_ids=[str(outsider.pk), str(unknown)]
        )
        self.run_job(by_id, user=self.teacher)

        self.assertEqual(
            by_id.result["failures"],
            [
                {"subject_id": str(pk), "code": "not_found", "message": NO_SUCH_PERSON}
                for pk in (outsider.pk, unknown)
            ],
        )
        self.assertEqual(self.students_with_a_draft(), {self.student.pk})

    def test_a_section_the_requester_cannot_prepare_for_answers_like_an_unknown_one(self) -> None:
        outsider = self.outsider()
        with tenant_context(self.tenant.id):
            other_section = outsider.enrollments.get().section_id
        template = self.template()

        for section_id in (other_section, uuid.uuid4()):
            with self.subTest(section_id=section_id):
                response = self.post(
                    template, client=self.teacher_client, section_id=str(section_id)
                )

                self.assertEqual(response.status_code, 404)

    def test_requester_scope_rechecked_in_task(self) -> None:
        """The teacher loses the section between asking and the job running."""
        job = self.queue(
            self.template(), client=self.teacher_client, student_ids=[str(self.student.pk)]
        )
        with tenant_context(self.tenant.id):
            self.section.class_teacher_staff_id = None
            self.section.save(update_fields=["class_teacher_staff_id", "updated_at"])

        self.run_job(job, user=self.teacher)

        self.assertEqual(job.result["generated"], 0)
        self.assertEqual(job.result["failures"][0]["code"], "not_found")
        self.assertEqual(self.document_count(), 0)


class RequesterRecheckTests(BulkGenerateTestCase):
    """What the requester or the school lost between the request and the run fails the job."""

    def setUp(self) -> None:
        super().setUp()
        self.job = self.queue(self.template(), student_ids=[str(self.student.pk)])

    def test_a_requester_who_lost_the_key_creates_nothing(self) -> None:
        with tenant_context(self.tenant.id):
            UserRole.objects.filter(user=self.user).delete()
        evict_rbac_caches([self.user.pk])
        grant(self.user, *(key for key in PREPARER_KEYS if key != services.GENERATE_KEY))

        self.assert_failed(self.run_job(self.job), REQUESTER_NOT_ALLOWED)

    def test_a_deactivated_requester_creates_nothing(self) -> None:
        self.user.is_active = False
        self.user.save(update_fields=["is_active"])

        self.assert_failed(self.run_job(self.job), REQUESTER_GONE)

    def test_a_module_turned_off_creates_nothing(self) -> None:
        disable_feature(self.tenant, "module.certificates")

        self.assert_failed(self.run_job(self.job), MODULE_OFF)

    def test_a_template_replaced_meanwhile_creates_nothing(self) -> None:
        with tenant_context(self.tenant.id):
            DocumentTemplate.objects.update(status=TemplateStatus.SUPERSEDED)

        self.assert_failed(self.run_job(self.job), TEMPLATE_GONE)


class RequestTests(BulkGenerateTestCase):
    def test_the_job_is_sent_only_once_the_request_commits(self) -> None:
        template = self.template()

        job = assert_sent_on_commit(
            self,
            bulk_generate_task,
            lambda: self.post(template, student_ids=[str(self.student.pk)]),
            tenant_id=self.tenant.id,
            actor_id=self.user.pk,
        )

        self.assertEqual(job.job_type, BULK_GENERATE_JOB)

    def test_exactly_one_selector_is_needed(self) -> None:
        template = self.template()

        for body in (
            {},
            {"section_id": str(self.section.pk), "student_ids": [str(self.student.pk)]},
        ):
            with self.subTest(body=body):
                response = self.post(template, **body)

                self.assertEqual(response.status_code, 400)
                self.assertIn(ONE_SELECTOR, str(response.json()["error"]["details"]))

    def test_the_selector_must_fit_the_templates_subject(self) -> None:
        student, staff = self.template(), self.staff_template()

        self.assert_refused(self.post(student, staff_ids=[str(self.staff.pk)]), "staff_ids")
        self.assert_refused(self.post(staff, section_id=str(self.section.pk)), "section_id")

    def test_only_an_active_template_can_be_used(self) -> None:
        template = self.template(status=TemplateStatus.DRAFT)

        response = self.post(template, student_ids=[str(self.student.pk)])

        self.assert_refused(response, "document_template_id")

    def test_the_number_of_named_people_is_limited(self) -> None:
        ids = [str(uuid.uuid4()) for _ in range(MAX_NAMED_PEOPLE + 1)]

        self.assertEqual(self.post(self.template(), student_ids=ids).status_code, 400)
        self.assertEqual(self.post(self.template(), student_ids=[]).status_code, 400)

    def test_the_same_key_queues_one_job(self) -> None:
        template = self.template()
        body = {"student_ids": [str(self.student.pk)]}

        first, second = (self.post(template, key="one-key", **body) for _ in range(2))

        self.assertEqual(first.json()["data"], second.json()["data"])
        with tenant_context(self.tenant.id):
            self.assertEqual(BackgroundJob.objects.filter(job_type=BULK_GENERATE_JOB).count(), 1)

    def test_seeing_documents_is_not_enough_to_prepare_them(self) -> None:
        reader = self.reader()

        response = self.post(self.template(), client=reader, student_ids=[str(self.student.pk)])

        self.assertEqual(response.status_code, 403)

    def reader(self):
        user = UserFactory(tenant=self.tenant)
        grant(user, *(key for key in PREPARER_KEYS if key != services.GENERATE_KEY))
        return self.bearer_client(user)

    def test_the_module_flag_closes_the_bulk_routes(self) -> None:
        template = self.template()
        disable_feature(self.tenant, "module.certificates")

        for response in (
            self.post(template, student_ids=[str(self.student.pk)]),
            self.client.post(f"{DOCUMENTS}:bulk-submit", {"ids": []}, format="json"),
            self.client.post(f"{DOCUMENTS}:bulk-issue", {"ids": []}, format="json"),
        ):
            self.assertEqual(response.status_code, 403)
            self.assertEqual(response.json()["error"]["code"], "module_disabled")
