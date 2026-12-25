from __future__ import annotations

import uuid

from django.db import IntegrityError, connection, transaction
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.library.members.services import create_member, suspend_member_for_student
from apps.library.models import LibraryMember, LoanStatus, MemberStatus, MemberType
from apps.library.tests.base import LibraryAPITestCase
from apps.library.tests.factories import (
    UserFactory,
    authenticate,
    configure_library,
    disable_feature,
    grant,
    make_campus,
    make_copy,
    make_loan,
    make_member,
    make_staff,
    make_student,
    make_title,
)
from apps.staff_management.models import EmploymentStatus
from apps.student_management.models import Student, StudentStatus
from core.api.exceptions import DomainRuleViolation
from core.audit.models import AuditLog
from core.rbac.models import RecordScope, User
from core.rbac.registry import registry
from core.rbac.roles import PORTAL_ROLES
from core.tenancy.context import tenant_atomic, tenant_context

MEMBERS = "/api/v1/library-members"
KEYS = ("library.member.view", "library.member.create", "library.member.update")


def detail(member) -> str:
    return f"{MEMBERS}/{member.pk}"


class LibraryMemberTestCase(LibraryAPITestCase):
    def post_student(self, student, **body):
        body = {"member_type": "student", "student_id": str(student.pk), **body}
        return self.client.post(MEMBERS, body, format="json")

    def post_staff(self, user_id, **body):
        body = {"member_type": "staff", "user_id": str(user_id), **body}
        return self.client.post(MEMBERS, body, format="json")

    def patch(self, member, **body):
        return self.client.patch(detail(member), body, format="json")

    def assert_field_error(self, response, field: str, status: int = 400) -> None:
        self.assertEqual(response.status_code, status)
        self.assertEqual(self.field_errors(response), {field})

    def stored(self, member) -> LibraryMember:
        with tenant_context(self.tenant.id):
            return LibraryMember.objects.get(pk=member.pk)

    def member_count(self) -> int:
        with tenant_context(self.tenant.id):
            return LibraryMember.objects.count()


class CreateMemberTests(LibraryMemberTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(*KEYS)

    def test_student_without_portal_account_can_join(self) -> None:
        student = make_student(self.tenant, first_name="Ayesha", last_name="Khan")
        self.assertIsNone(student.user_id)

        response = self.post_student(student)

        self.assertEqual(response.status_code, 201)
        data = response.json()["data"]
        self.assertEqual(data["student_id"], str(student.pk))
        self.assertIsNone(data["user_id"])
        self.assertEqual(data["member_name"], "Ayesha Khan")
        self.assertEqual(data["member_no"], "LIB-00001")
        self.assertEqual(data["status"], "active")
        self.assertEqual(data["joined_on"], self.tenant.local_date().isoformat())
        with tenant_context(self.tenant.id):
            member = LibraryMember.objects.get(pk=data["id"])
            audited = AuditLog.objects.filter(resource_id=member.pk, action="create").count()
        self.assertEqual(member.created_by, self.user.pk)
        self.assertEqual(audited, 1)

    def test_staff_member_requires_active_staff_user(self) -> None:
        active = make_staff(self.tenant)
        response = self.post_staff(active.user_id)
        self.assertEqual(response.status_code, 201)
        self.assertIsNone(response.json()["data"]["student_id"])

        self.assert_field_error(self.post_staff(UserFactory(tenant=self.tenant).pk), "user_id")
        refusals = (
            (
                make_staff(self.tenant, employment_status=EmploymentStatus.RESIGNED),
                "Staff member has resigned.",
            ),
            (
                make_staff(self.tenant, account_active=False),
                "This staff member's account is not active.",
            ),
        )
        for staff, message in refusals:
            with self.subTest(message=message):
                response = self.post_staff(staff.user_id)
                self.assertEqual(response.status_code, 422)
                self.assertEqual(response.json()["error"]["details"][0]["issue"], message)
        self.assertEqual(self.member_count(), 1)

    def test_student_who_is_not_active_is_refused(self) -> None:
        student = make_student(self.tenant, status=StudentStatus.SUSPENDED)

        response = self.post_student(student)

        self.assertEqual(response.status_code, 422)
        self.assertEqual(
            response.json()["error"]["details"][0]["issue"],
            "Student is suspended, not active.",
        )
        self.assertEqual(self.member_count(), 0)

    def test_second_membership_refused(self) -> None:
        student = make_student(self.tenant)
        staff = make_staff(self.tenant)
        self.assertEqual(self.post_student(student).status_code, 201)
        self.assertEqual(self.post_staff(staff.user_id).status_code, 201)

        self.assert_field_error(self.post_student(student), "student_id")
        self.assert_field_error(self.post_staff(staff.user_id), "user_id")
        self.assertEqual(self.member_count(), 2)

    def test_type_and_identity_mismatch_rejected(self) -> None:
        student = make_student(self.tenant)
        user_id = str(make_staff(self.tenant).user_id)
        both = {"student_id": str(student.pk), "user_id": user_id}
        for body, fields in (
            ({"member_type": "student"}, {"student_id"}),
            ({"member_type": "staff"}, {"user_id"}),
            ({"member_type": "student", "user_id": user_id}, {"student_id", "user_id"}),
            ({"member_type": "staff", "student_id": str(student.pk)}, {"student_id", "user_id"}),
            ({"member_type": "student", **both}, {"user_id"}),
            ({"member_type": "staff", **both}, {"student_id"}),
        ):
            with self.subTest(body=body):
                response = self.client.post(MEMBERS, body, format="json")
                self.assertEqual(response.status_code, 400)
                self.assertEqual(self.field_errors(response), fields)
        self.assertEqual(self.member_count(), 0)

        with tenant_context(self.tenant.id), self.assertRaises(DomainRuleViolation):
            create_member(member_type=MemberType.STAFF, student=student, actor_id=self.user.pk)

    def test_database_refuses_an_identity_that_contradicts_the_type(self) -> None:
        member = make_member(self.tenant)

        with (
            tenant_context(self.tenant.id),
            self.assertRaises(IntegrityError),
            transaction.atomic(),
        ):
            LibraryMember.objects.filter(pk=member.pk).update(member_type=MemberType.STAFF)

    def test_new_membership_cannot_start_suspended(self) -> None:
        response = self.post_student(make_student(self.tenant), status="suspended")

        self.assert_field_error(response, "status")
        self.assertEqual(self.member_count(), 0)

    def test_limits_copied_from_settings(self) -> None:
        configure_library(
            self.tenant,
            student_max_books=2,
            student_loan_days=10,
            staff_max_books=8,
            staff_loan_days=60,
        )
        student = self.post_student(make_student(self.tenant)).json()["data"]
        staff = self.post_staff(make_staff(self.tenant).user_id).json()["data"]
        own = self.post_student(make_student(self.tenant), max_books=7).json()["data"]

        configure_library(self.tenant, student_max_books=9, student_loan_days=90)

        self.assertEqual((student["max_books"], student["max_loan_days"]), (2, 10))
        self.assertEqual((staff["max_books"], staff["max_loan_days"]), (8, 60))
        self.assertEqual((own["max_books"], own["max_loan_days"]), (7, 10))
        stored = self.client.get(f"{MEMBERS}/{student['id']}").json()["data"]
        self.assertEqual((stored["max_books"], stored["max_loan_days"]), (2, 10))

    def test_limit_bounds(self) -> None:
        member = make_member(self.tenant)
        for field, value in (
            ("max_books", 0),
            ("max_books", 101),
            ("max_loan_days", 0),
            ("max_loan_days", 367),
        ):
            with self.subTest(field=field, value=value):
                self.assert_field_error(self.patch(member, **{field: value}), field)
                response = self.post_student(make_student(self.tenant), **{field: value})
                self.assert_field_error(response, field)
        self.assertEqual(self.member_count(), 1)

        self.assertEqual(self.patch(member, max_books=1, max_loan_days=1).status_code, 200)
        self.assertEqual(self.patch(member, max_books=100, max_loan_days=366).status_code, 200)

    def test_generated_number_skips_numbers_already_taken(self) -> None:
        for number in ("lib-00001", "LIB-00002"):
            make_member(self.tenant, member_no=number)

        response = self.post_student(make_student(self.tenant))

        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["data"]["member_no"], "LIB-00003")

    def test_number_follows_the_schools_pattern(self) -> None:
        configure_library(self.tenant, member_no_pattern="M/{seq:03d}")

        response = self.post_student(make_student(self.tenant))

        self.assertEqual(response.json()["data"]["member_no"], "M/001")


class UpdateMemberTests(LibraryMemberTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(*KEYS)

    def test_edit_sending_the_stored_identity_back_is_accepted(self) -> None:
        student = make_student(self.tenant, status=StudentStatus.WITHDRAWN)
        member = make_member(self.tenant, student=student, status=MemberStatus.SUSPENDED)

        response = self.patch(
            member,
            member_type="student",
            student_id=str(student.pk),
            user_id=None,
            status="suspended",
            max_books=5,
        )

        self.assertEqual(response.status_code, 200)
        stored = self.stored(member)
        self.assertEqual((stored.max_books, stored.status), (5, MemberStatus.SUSPENDED))
        self.assertEqual(stored.updated_by, self.user.pk)

    def test_identity_cannot_change(self) -> None:
        member = make_member(self.tenant)
        other = make_student(self.tenant)
        staff = make_staff(self.tenant)
        for field, value in (
            ("member_type", "staff"),
            ("student_id", str(other.pk)),
            ("student_id", None),
            ("user_id", str(staff.user_id)),
        ):
            with self.subTest(field=field, value=value):
                self.assert_field_error(self.patch(member, **{field: value}), field)
        self.assertEqual(self.stored(member).student_id, member.student_id)

    def test_close_member_with_open_loans_refused(self) -> None:
        title = make_title(self.tenant)
        for status in (LoanStatus.ISSUED, LoanStatus.OVERDUE):
            with self.subTest(status=status):
                member = make_member(self.tenant)
                make_loan(member, make_copy(title), status=status)

                response = self.patch(member, status="closed")

                self.assert_field_error(response, "status", 422)
                self.assertEqual(
                    response.json()["error"]["details"][0]["issue"],
                    "This member still has books on loan. Return them first.",
                )
                self.assertEqual(self.stored(member).status, MemberStatus.ACTIVE)
                self.assertEqual(self.patch(member, status="suspended").status_code, 200)

    def test_member_with_only_finished_loans_can_be_closed(self) -> None:
        member = make_member(self.tenant)
        title = make_title(self.tenant)
        for status in (LoanStatus.RETURNED, LoanStatus.LOST):
            make_loan(member, make_copy(title), status=status)

        response = self.patch(member, status="closed")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.stored(member).status, MemberStatus.CLOSED)

    def test_closed_member_rejoins_only_while_still_active(self) -> None:
        member = make_member(self.tenant, status=MemberStatus.CLOSED)
        self.assertEqual(self.patch(member, status="active").status_code, 200)
        self.assertEqual(self.stored(member).status, MemberStatus.ACTIVE)

        gone = make_student(self.tenant, status=StudentStatus.WITHDRAWN)
        resigned = make_staff(self.tenant, employment_status=EmploymentStatus.RESIGNED)
        for member in (
            make_member(self.tenant, student=gone, status=MemberStatus.CLOSED),
            make_member(self.tenant, user_id=resigned.user_id, status=MemberStatus.CLOSED),
        ):
            with self.subTest(member_type=member.member_type):
                response = self.patch(member, status="active", max_books=9)

                self.assertEqual(response.status_code, 422)
                stored = self.stored(member)
                self.assertEqual((stored.status, stored.max_books), (MemberStatus.CLOSED, 3))


class SuspendForStudentTests(LibraryMemberTestCase):
    def suspend(self, student_id) -> None:
        with tenant_context(self.tenant.id):
            suspend_member_for_student(student_id=student_id, actor_id=self.user.pk)

    def audits(self, member) -> list[AuditLog]:
        with tenant_context(self.tenant.id):
            return list(AuditLog.objects.filter(resource_id=member.pk))

    def test_active_member_is_suspended_and_audited(self) -> None:
        member = make_member(self.tenant)
        other = make_member(self.tenant)

        self.suspend(member.student_id)

        self.assertEqual(self.stored(member).status, MemberStatus.SUSPENDED)
        self.assertEqual(self.stored(member).updated_by, self.user.pk)
        self.assertEqual(self.stored(other).status, MemberStatus.ACTIVE)
        (audit,) = self.audits(member)
        self.assertEqual(audit.actor_id, self.user.pk)
        self.assertEqual(audit.after["status"], "suspended")

    def test_departed_student_is_suspended(self) -> None:
        departures = {
            "withdrawn": {"status": StudentStatus.WITHDRAWN},
            "deleted": {"deleted_at": timezone.now()},
        }
        for name, change in departures.items():
            with self.subTest(name):
                member = make_member(self.tenant)
                with tenant_atomic(self.tenant.id):
                    Student.objects.filter(pk=member.student_id).update(**change)
                    suspend_member_for_student(student_id=member.student_id, actor_id=self.user.pk)

                self.assertEqual(self.stored(member).status, MemberStatus.SUSPENDED)

    def test_nothing_happens_without_an_active_membership(self) -> None:
        self.suspend(uuid.uuid4())
        for status in (MemberStatus.SUSPENDED, MemberStatus.CLOSED):
            with self.subTest(status=status):
                member = make_member(self.tenant, status=status)

                self.suspend(member.student_id)

                self.assertEqual(self.stored(member).status, status)
                self.assertEqual(self.audits(member), [])


class ListMemberTests(LibraryMemberTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(*KEYS)

    def listed(self, **query) -> set[str]:
        response = self.client.get(MEMBERS, query)
        self.assertEqual(response.status_code, 200)
        return {row["id"] for row in response.json()["data"]}

    def test_filters_and_search(self) -> None:
        # cspell:disable-next-line
        student = make_student(self.tenant, first_name="عائشہ", last_name="Khan 📚")
        staff = make_staff(self.tenant)
        User.objects.filter(pk=staff.user_id).update(first_name="Bilal", last_name="Ahmed")
        pupil = make_member(self.tenant, student=student, member_no="S-1")
        teacher = make_member(
            self.tenant, user_id=staff.user_id, member_no="T-1", status=MemberStatus.SUSPENDED
        )

        for query, expected in (
            ({"member_type": "student"}, pupil),
            ({"member_type": "staff"}, teacher),
            ({"status": "suspended"}, teacher),
            ({"search": "t-1"}, teacher),
            # cspell:disable-next-line
            ({"search": "عائشہ"}, pupil),
            ({"search": "📚"}, pupil),
            ({"search": "Bilal"}, teacher),
            ({"search": "Ahmed"}, teacher),
        ):
            with self.subTest(query=query):
                self.assertEqual(self.listed(**query), {str(expected.pk)})

    def test_member_no_is_exact_in_any_case(self) -> None:
        member = make_member(self.tenant, member_no="LIB 1")
        make_member(self.tenant, member_no="LIB 10")

        for number in ("LIB 1", "lib 1", "  LIB   1 "):
            with self.subTest(number=number):
                self.assertEqual(self.listed(member_no=number), {str(member.pk)})
        for number in ("LIB", "1", "LIB 100"):
            with self.subTest(number=number):
                self.assertEqual(self.listed(member_no=number), set())

    def test_query_count_does_not_grow_with_the_rows(self) -> None:
        def add_one_of_each() -> None:
            make_member(self.tenant)
            make_member(self.tenant, user_id=make_staff(self.tenant).user_id)

        def queries() -> int:
            with CaptureQueriesContext(connection) as captured:
                self.assertEqual(self.client.get(MEMBERS).status_code, 200)
            return len(captured)

        add_one_of_each()
        queries()  # the first request also fills the permission and flag caches
        before = queries()
        add_one_of_each()
        add_one_of_each()

        self.assertEqual(queries(), before)


class MemberAccessTests(LibraryMemberTestCase):
    def test_each_action_needs_its_own_key(self) -> None:
        member = make_member(self.tenant)
        student = make_student(self.tenant)
        self.assertEqual(self.client.get(MEMBERS).status_code, 403)
        self.assertEqual(self.client.get(detail(member)).status_code, 403)

        self.allow("library.member.view")

        self.assertEqual(self.client.get(MEMBERS).status_code, 200)
        self.assertEqual(self.post_student(student).status_code, 403)
        self.assertEqual(self.patch(member, max_books=9).status_code, 403)
        self.assertEqual(self.member_count(), 1)
        self.assertEqual(self.stored(member).max_books, 3)

    def test_students_and_guardians_are_refused_even_with_the_keys(self) -> None:
        member, newcomer = make_member(self.tenant), make_student(self.tenant)
        for role in PORTAL_ROLES:
            with self.subTest(role=role):
                user = UserFactory(tenant=self.tenant)
                keys = sorted({*registry.keys_for_role(role), *KEYS})
                grant(user, *keys, is_restricted_principal=True)
                authenticate(self.client, user)

                self.assertEqual(self.client.get(MEMBERS).status_code, 403)
                self.assertEqual(self.client.get(detail(member)).status_code, 403)
                self.assertEqual(self.post_student(newcomer).status_code, 403)
                self.assertEqual(self.patch(member, max_books=9).status_code, 403)
                self.assertEqual(self.member_count(), 1)
                self.assertEqual(self.stored(member).max_books, 3)

    def test_librarian_role_manages_members_and_teacher_does_not(self) -> None:
        make_member(self.tenant)

        self.assertEqual(self.client_as("librarian").get(MEMBERS).status_code, 200)
        self.assertEqual(self.client_as("teacher").get(MEMBERS).status_code, 403)

    def test_disabled_module_is_refused(self) -> None:
        self.allow(*KEYS)
        member = make_member(self.tenant)
        disable_feature(self.tenant, "module.library")

        for response in (
            self.client.get(MEMBERS),
            self.client.get(detail(member)),
            self.post_student(make_student(self.tenant)),
            self.patch(member, max_books=9),
        ):
            self.assertEqual(response.status_code, 403)
            self.assertEqual(response.json()["error"]["code"], "module_disabled")

    def test_campus_scoped_librarian_reaches_their_campus_and_staff_members(self) -> None:
        campus, elsewhere = make_campus(self.tenant), make_campus(self.tenant)
        grant(self.user, *KEYS, scope=RecordScope.CAMPUS, scope_ref=campus.pk)
        own = make_member(self.tenant, student=make_student(self.tenant, campus=campus))
        hidden = make_member(self.tenant, student=make_student(self.tenant, campus=elsewhere))
        staff = make_member(self.tenant, user_id=make_staff(self.tenant).user_id)

        listed = {row["id"] for row in self.client.get(MEMBERS).json()["data"]}

        self.assertEqual(listed, {str(own.pk), str(staff.pk)})
        for member, found in ((own, [str(own.pk)]), (hidden, [])):
            rows = self.client.get(MEMBERS, {"member_no": member.member_no}).json()["data"]
            self.assertEqual([row["id"] for row in rows], found)
        self.assertEqual(self.client.get(detail(hidden)).status_code, 404)
        self.assertEqual(self.patch(hidden, max_books=9).status_code, 404)
        self.assertEqual(self.stored(hidden).max_books, 3)

        outsider = make_student(self.tenant, campus=elsewhere)
        refused = self.post_student(outsider)
        unknown = uuid.uuid4()
        missing = self.client.post(
            MEMBERS, {"member_type": "student", "student_id": str(unknown)}, format="json"
        )

        self.assert_field_error(refused, "student_id")
        self.assertEqual(
            refused.json()["error"]["details"][0]["issue"].replace(str(outsider.pk), "?"),
            missing.json()["error"]["details"][0]["issue"].replace(str(unknown), "?"),
        )
        self.assertEqual(self.member_count(), 3)
        pupil = make_student(self.tenant, campus=campus)
        self.assertEqual(self.post_student(pupil).status_code, 201)

    def test_edit_answers_alike_for_another_campus_and_an_unknown_student(self) -> None:
        campus, elsewhere = make_campus(self.tenant), make_campus(self.tenant)
        grant(self.user, *KEYS, scope=RecordScope.CAMPUS, scope_ref=campus.pk)
        member = make_member(self.tenant, student=make_student(self.tenant, campus=campus))
        outsider = make_student(self.tenant, campus=elsewhere)

        existing = self.patch(member, student_id=str(outsider.pk))
        unknown = self.patch(member, student_id=str(uuid.uuid4()))

        self.assert_field_error(existing, "student_id")
        self.assert_field_error(unknown, "student_id")
        self.assertEqual(existing.json()["error"]["details"], unknown.json()["error"]["details"])
