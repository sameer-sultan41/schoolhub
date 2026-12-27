"""Saving an import: every record a row makes, and nothing at all from a row that fails."""

# cspell:ignore studentguardian emergencycontact studentenrollment

from __future__ import annotations

from datetime import timedelta
from typing import Any
from unittest import mock

from django.core import mail
from django.db import connection
from django.test.utils import CaptureQueriesContext

from apps.attendance.services import roster_enrollments
from apps.platform_admin import notifications
from apps.platform_admin.tests.test_lifecycle import owner_of
from apps.platform_admin.tests.test_quotas import on_plan
from apps.school_organization.models import SessionStatus
from apps.school_organization.tests.factories import CampusFactory, SectionFactory, grant
from apps.student_management.models import (
    EmergencyContact,
    Guardian,
    Student,
    StudentEnrollment,
    StudentGuardian,
)
from apps.student_management.services import create_student
from apps.student_management.student_imports import save
from apps.student_management.student_imports import tasks as import_tasks
from apps.student_management.student_imports.columns import IMPORT_PERMISSION
from apps.student_management.student_imports.guardian_matching import ID_HAS_OTHER_NAME
from apps.student_management.student_imports.plan import (
    HERE_ELSEWHERE,
    NUMBER_TAKEN,
    ROLL_NUMBER_TAKEN,
    SECTION_FULL,
    UNKNOWN_CAMPUS,
    UNKNOWN_SECTION,
)
from apps.student_management.student_imports.save import (
    DATES_CHANGED,
    LIMIT_REACHED,
    SESSION_CLOSED,
    save_file,
)
from apps.student_management.student_imports.tests.base import (
    ROW,
    SECOND_GUARDIAN,
    StudentImportTestCase,
    child,
    csv_file,
)
from apps.student_management.tests.factories import (
    GuardianFactory,
    StudentEnrollmentFactory,
    StudentFactory,
)
from core.audit.models import AuditLog
from core.jobs import services as job_services
from core.jobs.models import BackgroundJob, JobStatus
from core.notifications.models import Notification
from core.rbac.cache import evict_rbac_caches
from core.rbac.models import RecordScope, User, UserRole
from core.tenancy.context import tenant_context

PEOPLE = (Student, Guardian, StudentGuardian, EmergencyContact, StudentEnrollment)


class SaveTestCase(StudentImportTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.grant_import()

    def grant_import(self) -> None:
        self.allow_import()

    def imported(self, *rows: dict[str, str]) -> dict[str, Any]:
        """The report of a finished import of these rows."""
        job = self.job(csv_file(*rows), mode="save")
        self.assertEqual(job.status, JobStatus.SUCCEEDED, job.error)
        return job.result

    def assert_counts(self, report: dict[str, Any], **expected: int) -> None:
        self.assertEqual({name: report[name] for name in expected}, expected, report["errors"])

    def reasons(self, report: dict[str, Any]) -> list[tuple[str, str, str]]:
        return [(error["row"], error["field"], error["issue"]) for error in report["errors"]]

    def count(self, model) -> int:
        with tenant_context(self.tenant.id):
            return model.objects.count()

    def change(self, instance, **values) -> None:
        with tenant_context(self.tenant.id):
            type(instance).objects.filter(pk=instance.pk).update(**values)

    def set_capacity(self, capacity: int) -> None:
        self.change(self.section, capacity=capacity)

    def remove_access(self) -> None:
        with tenant_context(self.tenant.id):
            UserRole.objects.filter(user=self.user).delete()
        evict_rbac_caches([self.user.pk])


class SavedRowTests(SaveTestCase):
    def test_a_row_becomes_an_enrolled_student_with_guardian_and_contact(self) -> None:
        report = self.imported({"roll_number": "7", **SECOND_GUARDIAN})

        self.assert_counts(report, succeeded=1, failed=0, guardians_created=2, guardians_linked=0)
        self.assertIs(report["check_only"], False)
        with tenant_context(self.tenant.id):
            student = Student.objects.get()
            links = StudentGuardian.objects.order_by("-is_primary")
            self.assertEqual(
                [
                    (
                        link.guardian.first_name,
                        link.relationship,
                        link.is_primary,
                        link.is_fee_responsible,
                    )
                    for link in links
                ],
                [("Omar", "father", True, True), ("Hina", "mother", False, False)],
            )
            contact = EmergencyContact.objects.get()
            self.assertEqual(
                (contact.name, contact.relationship, contact.phone),
                ("Omar Khan", "father", ROW["guardian_phone"]),
            )
            enrollment = StudentEnrollment.objects.get()
        self.assertEqual((student.campus_id, student.created_by), (self.campus.pk, self.user.pk))
        self.assertEqual(
            (enrollment.section_id, enrollment.academic_session_id, enrollment.roll_number),
            (self.section.pk, self.session.pk, "7"),
        )

    def test_a_typed_emergency_contact_is_kept(self) -> None:
        self.imported(
            {
                "emergency_contact_name": "Aunt Test",
                "emergency_contact_relationship": "aunt",
                "emergency_contact_phone": "0321 0000000",
            }
        )

        with tenant_context(self.tenant.id):
            self.assertEqual(EmergencyContact.objects.get().name, "Aunt Test")

    def test_the_student_is_on_the_section_roster(self) -> None:
        self.imported({}, child("Bilal"))

        with tenant_context(self.tenant.id):
            roster = roster_enrollments(section=self.section, session=self.session)
        self.assertEqual({row.student.first_name for row in roster}, {"Zara", "Bilal"})

    def test_siblings_share_one_guardian(self) -> None:
        report = self.imported({}, child("Bilal"))

        self.assert_counts(report, succeeded=2, guardians_created=1, guardians_linked=0)
        self.assertEqual((self.count(Guardian), self.count(StudentGuardian)), (1, 2))

    def test_the_id_a_later_sibling_gives_is_saved(self) -> None:
        self.imported({}, child("Bilal", guardian_national_id="35202-1234567-1"))

        with tenant_context(self.tenant.id):
            self.assertEqual(Guardian.objects.get().national_id, "35202-1234567-1")

    def test_a_saved_guardian_is_linked_not_edited(self) -> None:
        with tenant_context(self.tenant.id):
            saved = GuardianFactory(
                tenant=self.tenant,
                first_name=ROW["guardian_first_name"],
                last_name=ROW["guardian_last_name"],
                phone="+923001234567",
                email="kept@example.test",
            )

        report = self.imported({"guardian_email": "new@example.test"})

        self.assert_counts(report, succeeded=1, guardians_created=0, guardians_linked=1)
        with tenant_context(self.tenant.id):
            guardian = Guardian.objects.get()
        self.assertEqual(
            (guardian.pk, guardian.phone, guardian.email),
            (saved.pk, "+923001234567", "kept@example.test"),
        )

    def test_every_created_record_is_audited_as_the_api_does(self) -> None:
        self.imported({})

        with tenant_context(self.tenant.id):
            entries = {
                entry.resource_type.split(".")[1]: entry
                for entry in AuditLog.objects.filter(
                    resource_type__startswith="student_management."
                )
            }
        self.assertEqual(
            {name: entry.action for name, entry in entries.items()},
            {
                "student": "create",
                "guardian": "create",
                "studentguardian": "create",
                "emergencycontact": "create",
                "studentenrollment": "enroll",
            },
        )
        for entry in entries.values():
            self.assertEqual(entry.actor_id, self.user.pk)
            self.assertEqual(entry.after["id"], str(entry.resource_id))
        self.assertEqual(entries["student"].after["first_name"], "Zara")

    def test_no_invitation_is_sent(self) -> None:
        users = User.objects.count()

        self.imported({"guardian_email": "parent@example.test"})

        self.assertEqual((mail.outbox, User.objects.count()), ([], users))

    def test_every_row_the_check_calls_ready_is_saved(self) -> None:
        rows = (
            {"admission_number": "GR-1", "admission_date": "2023-04-05"},
            child("Bilal", gender="M", roll_number="1", **SECOND_GUARDIAN),
            child("Hamza", guardian_first_name="Bilal", guardian_national_id="35202-7654321-9"),
            child("Sana", section="Purple"),
            child("Noor", guardian_phone="12"),
        )
        checked = self.job(csv_file(*rows)).result

        saved = self.imported(*rows)

        self.assertEqual(checked["succeeded"], 3)
        same = ("succeeded", "failed", "errors", "notes", "guardians_created", "guardians_linked")
        self.assertEqual(
            {name: saved[name] for name in same}, {name: checked[name] for name in same}
        )

    def test_progress_is_written_in_steps_and_ends_at_100(self) -> None:
        rows = [child(f"Child{n}") for n in range(25)]

        with mock.patch.object(
            job_services, "update_progress", wraps=job_services.update_progress
        ) as spy:
            self.assert_counts(self.imported(*rows), succeeded=25)

        self.assertLess(spy.call_count, 25)
        self.assertEqual(spy.call_args.kwargs["progress"], 100)


class NumberingTests(SaveTestCase):
    def numbers(self) -> dict[str, str]:
        with tenant_context(self.tenant.id):
            return dict(Student.objects.values_list("first_name", "admission_number"))

    def create_next(self) -> str:
        """The number the "New student" form would give."""
        with tenant_context(self.tenant.id):
            return create_student(
                campus=self.campus,
                admission_date=self.session.start_date,
                date_of_birth=self.session.start_date.replace(year=2015),
                first_name="Next",
                last_name="Khan",
                gender="male",
                actor_id=self.user.pk,
                tenant_id=self.tenant.pk,
            ).admission_number

    def test_automatic_numbers_avoid_typed_ones_later_in_the_file(self) -> None:
        self.imported({})
        used = self.numbers()["Zara"]
        following = used[:-1] + str(int(used[-1]) + 1)

        report = self.imported(child("Bilal"), child("Hamza", admission_number=following))

        self.assert_counts(report, succeeded=2)
        self.assertEqual(self.numbers()["Hamza"], following)
        self.assertEqual(len(set(self.numbers().values())), 3)

    def test_new_student_after_an_import_gets_the_next_number(self) -> None:
        self.imported({})
        used = self.numbers()["Zara"]

        self.assertEqual(self.create_next(), used[:-1] + str(int(used[-1]) + 1))

    def test_a_refused_row_does_not_move_the_counter(self) -> None:
        self.imported({})
        used = self.numbers()["Zara"]
        # Planned as ready, so the row fails after its number was given out.
        plan = self.plan(child("Bilal"))
        self.set_capacity(1)
        report = save_file(plan, saver=self.saver(plan))
        self.assertEqual(self.reasons(report), [("2", "section", SECTION_FULL)])

        self.assertEqual(self.create_next(), used[:-1] + str(int(used[-1]) + 1))


class RefusedRowTests(SaveTestCase):
    """What changed after the plan is found again, under the row's locks."""

    def test_a_full_section_leaves_no_student_or_guardian(self) -> None:
        plan = self.plan({**SECOND_GUARDIAN})
        self.set_capacity(0)

        report = save_file(plan, saver=self.saver(plan))

        self.assertEqual(self.reasons(report), [("2", "section", SECTION_FULL)])
        self.assert_counts(report, succeeded=0, failed=1, guardians_created=0)
        for model in PEOPLE:
            with self.subTest(model=model.__name__):
                self.assertEqual(self.count(model), 0)

    def test_siblings_survive_a_failed_first_row(self) -> None:
        plan = self.plan({"roll_number": "1"}, child("Bilal", roll_number="2"))
        self.take_roll_number("1")

        report = save_file(plan, saver=self.saver(plan))

        self.assertEqual(self.reasons(report), [("2", "roll_number", ROLL_NUMBER_TAKEN)])
        self.assert_counts(report, succeeded=1, guardians_created=1)
        with tenant_context(self.tenant.id):
            self.assertEqual(StudentGuardian.objects.get().student.first_name, "Bilal")

    def take_roll_number(self, roll_number: str) -> None:
        with tenant_context(self.tenant.id):
            StudentEnrollmentFactory(
                tenant=self.tenant,
                student=StudentFactory(tenant=self.tenant, campus=self.campus),
                academic_session=self.session,
                school_class=self.grade,
                section=self.section,
                roll_number=roll_number,
            )

    def test_a_number_given_to_somebody_else_since_the_plan_is_refused(self) -> None:
        plan = self.plan({"admission_number": "GR-7"})
        with tenant_context(self.tenant.id):
            StudentFactory(tenant=self.tenant, campus=self.campus, admission_number="gr-7")

        report = save_file(plan, saver=self.saver(plan))

        self.assertEqual(self.reasons(report), [("2", "admission_number", NUMBER_TAKEN)])

    def test_a_row_past_the_plan_limit_is_refused(self) -> None:
        plan = self.plan({}, child("Bilal"))
        on_plan(self.tenant, students=1)

        report = save_file(plan, saver=self.saver(plan))

        self.assertEqual(self.reasons(report), [("3", "non_field", LIMIT_REACHED)])
        self.assertEqual(self.count(Student), 1)

    def test_an_accepted_upload_sends_no_limit_notice(self) -> None:
        # The upload only refuses: its rows may never exist, so only the job's creates count.
        owner_of(self.tenant)
        on_plan(self.tenant, students=5)

        with mock.patch.object(import_tasks.save_student_import_task, "apply_async"):
            response = self.upload(csv_file(*(child(f"Child{n}") for n in range(5))), mode="save")

        self.assertEqual(response.status_code, 202, response.content)
        self.assertNotIn("warnings", response.json().get("meta", {}))
        with tenant_context(self.tenant.id):
            self.assertFalse(
                Notification.objects.filter(event_key=notifications.QUOTA_THRESHOLD).exists()
            )

    def refused_after_the_first_row(self, change) -> dict[str, Any]:
        """The report when `change()` happens once the first of two rows is saved."""
        plan = self.plan({}, child("Bilal"))
        report = save_file(
            plan, saver=self.saver(plan), on_row=lambda done: change() if done == 1 else None
        )
        self.assert_counts(report, succeeded=1, failed=1)
        self.assertEqual(self.count(Student), 1)
        return report

    def test_session_closed_mid_file_refuses_the_rest(self) -> None:
        report = self.refused_after_the_first_row(
            lambda: self.change(self.session, status=SessionStatus.CLOSED)
        )

        self.assertEqual(self.reasons(report), [("3", "non_field", SESSION_CLOSED)])

    def test_section_switched_off_mid_file_refuses_its_rows(self) -> None:
        report = self.refused_after_the_first_row(
            lambda: self.change(self.section, is_active=False)
        )

        self.assertEqual(self.reasons(report), [("3", "section", UNKNOWN_SECTION)])

    def test_access_removed_mid_file_refuses_the_rest(self) -> None:
        report = self.refused_after_the_first_row(self.remove_access)

        self.assertEqual(self.reasons(report), [("3", "campus_code", UNKNOWN_CAMPUS)])

    def test_access_removed_while_queued_creates_nobody(self) -> None:
        with mock.patch.object(import_tasks.save_student_import_task, "apply_async"):
            job = self.job(csv_file({}), mode="save")
        self.remove_access()

        import_tasks.save_student_import_task(
            tenant_id=str(self.tenant.pk), job_id=str(job.pk), actor_id=str(self.user.pk)
        )

        with tenant_context(self.tenant.id):
            job = BackgroundJob.objects.get(pk=job.pk)
        self.assertEqual(job.result["succeeded"], 0)
        self.assertEqual(self.count(Student), 0)

    def test_a_guardian_added_since_the_plan_is_found(self) -> None:
        plan = self.plan({})
        with tenant_context(self.tenant.id):
            saved = GuardianFactory(
                tenant=self.tenant,
                first_name=ROW["guardian_first_name"],
                last_name=ROW["guardian_last_name"],
                phone=ROW["guardian_phone"],
            )

        report = save_file(plan, saver=self.saver(plan))

        self.assert_counts(report, succeeded=1, guardians_created=0, guardians_linked=1)
        with tenant_context(self.tenant.id):
            self.assertEqual(StudentGuardian.objects.get().guardian_id, saved.pk)

    def test_a_guardian_renamed_since_the_plan_is_not_linked(self) -> None:
        with tenant_context(self.tenant.id):
            saved = GuardianFactory(
                tenant=self.tenant,
                first_name=ROW["guardian_first_name"],
                last_name=ROW["guardian_last_name"],
                phone=ROW["guardian_phone"],
            )
        plan = self.plan({})
        with tenant_context(self.tenant.id):
            saved.first_name = "Bilal"
            saved.save()

        report = save_file(plan, saver=self.saver(plan))

        self.assert_counts(report, succeeded=1, guardians_created=1, guardians_linked=0)

    def saved_guardian(self, **values) -> Guardian:
        with tenant_context(self.tenant.id):
            return GuardianFactory(
                tenant=self.tenant,
                **{
                    "first_name": ROW["guardian_first_name"],
                    "last_name": ROW["guardian_last_name"],
                    "phone": ROW["guardian_phone"],
                    **values,
                },
            )

    def test_an_id_from_another_row_adds_no_second_guardian(self) -> None:
        """Row 2 fails; row 3 adds the person with the second phone; row 4 has no ID of its own."""
        national_id = "35202-1234567-1"
        plan = self.plan(
            {"guardian_national_id": national_id, "roll_number": "1"},
            child("Bilal", guardian_national_id=national_id, guardian_phone="0300 9999999"),
            child("Hamza"),
        )
        self.assertEqual(len(plan.ready), 3)
        self.take_roll_number("1")

        report = save_file(plan, saver=self.saver(plan))

        self.assert_counts(report, succeeded=2, failed=1, guardians_created=1)
        self.assertEqual(self.count(Guardian), 1)

    def test_an_id_saved_for_somebody_else_since_the_plan_is_refused(self) -> None:
        national_id = "35202-1234567-1"
        plan = self.plan({}, child("Bilal", guardian_national_id=national_id))
        self.saved_guardian(first_name="Yusuf", national_id=national_id)

        report = save_file(plan, saver=self.saver(plan))

        self.assertEqual(
            self.reasons(report),
            [(row, "guardian_national_id", ID_HAS_OTHER_NAME) for row in ("2", "3")],
        )
        self.assertEqual(self.count(Guardian), 1)

    def test_a_reloaded_match_edited_since_is_not_linked(self) -> None:
        plan = self.plan({})
        saved = self.saved_guardian()
        load = save.load_guardians

        def load_then_rename(user):
            directory = load(user)
            Guardian.objects.filter(pk=saved.pk).update(first_name="Bilal")
            return directory

        with mock.patch.object(save, "load_guardians", side_effect=load_then_rename):
            report = save_file(plan, saver=self.saver(plan))

        self.assert_counts(report, succeeded=1, guardians_created=1, guardians_linked=0)

    def test_a_refused_rows_new_guardian_is_not_matched_later(self) -> None:
        """Looking up the second guardian reloads the directory, which must not hold the first."""
        mother = self.saved_guardian(first_name="Hina", phone="0300 7654321")
        plan = self.plan({"roll_number": "1", **SECOND_GUARDIAN}, child("Bilal"))
        self.change(mother, phone="0300 5555555")
        self.take_roll_number("1")

        report = save_file(plan, saver=self.saver(plan))

        self.assertEqual(self.reasons(report), [("2", "roll_number", ROLL_NUMBER_TAKEN)])
        self.assert_counts(report, succeeded=1, guardians_created=1)

    def test_changed_session_dates_are_not_called_a_full_section(self) -> None:
        plan = self.plan({})
        self.change(self.session, start_date=self.session.end_date - timedelta(days=1))

        report = save_file(plan, saver=self.saver(plan))

        self.assertEqual(self.reasons(report), [("2", "admission_date", DATES_CHANGED)])

    def test_a_service_refusal_never_repeats_its_own_words(self) -> None:
        plan = self.plan({})
        self.imported({})

        # The row's own checks find nobody, so the service is what refuses, naming the student.
        with (
            mock.patch.object(save, "saved_student", return_value=None),
            mock.patch.object(save, "identity_refusal", return_value=None),
        ):
            report = save_file(plan, saver=self.saver(plan))

        self.assertEqual(self.reasons(report), [("2", "first_name", HERE_ELSEWHERE)])


class RepeatedImportTests(SaveTestCase):
    def test_the_same_file_twice_adds_nobody(self) -> None:
        rows = ({"admission_number": "GR-1", **SECOND_GUARDIAN}, child("Bilal"))
        self.imported(*rows)
        before = {model: self.count(model) for model in PEOPLE}

        report = self.imported(*rows)

        self.assert_counts(report, succeeded=0, failed=0, skipped=2)
        self.assertEqual({model: self.count(model) for model in PEOPLE}, before)

    def test_a_second_run_finishes_an_interrupted_import(self) -> None:
        rows = ({}, child("Bilal"))

        def stop(done: int) -> None:
            raise RuntimeError("worker stopped")

        plan = self.plan(*rows)
        with self.assertRaisesMessage(RuntimeError, "worker stopped"):
            save_file(plan, saver=self.saver(plan), on_row=stop)
        self.assertEqual(self.count(Student), 1)

        self.assert_counts(self.imported(*rows), succeeded=1, skipped=1, guardians_linked=1)
        self.assertEqual((self.count(Student), self.count(Guardian)), (2, 1))

    def test_a_student_added_since_the_plan_is_skipped(self) -> None:
        plan = self.plan({})
        self.imported({})

        report = save_file(plan, saver=self.saver(plan))

        self.assert_counts(report, succeeded=0, failed=0, skipped=1)
        self.assertEqual(self.count(Student), 1)


class CampusImporterSaveTests(SaveTestCase):
    def grant_import(self) -> None:
        grant(self.user, IMPORT_PERMISSION, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)

    def test_a_campus_importer_cannot_add_to_another_campus(self) -> None:
        with tenant_context(self.tenant.id):
            north = CampusFactory(tenant=self.tenant, code="NORTH")
            SectionFactory(tenant=self.tenant, school_class=self.grade, campus=north, name="Blue")

        report = self.imported({}, child("Bilal", campus_code="NORTH"))

        self.assertEqual(self.reasons(report), [("3", "campus_code", UNKNOWN_CAMPUS)])
        self.assertEqual(self.count(Student), 1)


class SavePrivacyTests(SaveTestCase):
    def test_reports_and_logs_hold_no_names(self) -> None:
        names = ("Zara", "Bilal", "Sana", "Omar", "Khan", "Purple", "1234567")
        self.imported({})

        with self.assertNoLogs(level="WARNING"):
            job = self.job(
                csv_file({}, child("Bilal"), child("Sana", section="Purple")), mode="save"
            )

        self.assertEqual((job.result["succeeded"], job.result["skipped"]), (1, 1))
        self.assert_no_cell_text([job.result, job.payload, job.error], *names)

    def test_an_unexpected_failure_says_what_to_do_and_names_nobody(self) -> None:
        def fail(*args, **kwargs):
            raise ValueError("Zara Khan")

        with (
            mock.patch.object(import_tasks, "save_file", side_effect=fail),
            self.assertLogs(import_tasks.logger, "ERROR") as logged,
        ):
            job = self.job(csv_file({}), mode="save")

        self.assertEqual((job.status, job.error), (JobStatus.FAILED, import_tasks.SAVE_FAILED))
        (line,) = logged.output
        # The stack shows this test's own source line; the failure's text must not be there.
        self.assertNotIn("Zara Khan", line.replace('raise ValueError("Zara Khan")', ""))


class SaveQueryTests(SaveTestCase):
    def test_queries_per_row_stay_the_same_for_5_and_20_rows(self) -> None:
        plan = self.plan(*(child(f"Child{n}", guardian_first_name=f"Parent{n}") for n in range(20)))
        saver = self.saver(plan)
        queries = []
        with mock.patch.object(save, "load_guardians", wraps=save.load_guardians) as reload:
            for row in plan.ready:
                with CaptureQueriesContext(connection) as captured:
                    self.assertIsNone(saver.save(row).error)
                queries.append(len(captured))

        self.assertEqual(queries[4], queries[19])
        # One query, but it reads every guardian of the school.
        reload.assert_not_called()
