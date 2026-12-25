from __future__ import annotations

import datetime
from unittest import mock

from django.db import connection
from django.test.utils import CaptureQueriesContext

from apps.library.circulation import services
from apps.library.circulation.viewset import BookIssueViewSet
from apps.library.copies.services import set_copy_status
from apps.library.models import (
    BookIssue,
    BookTitle,
    CopyStatus,
    LibraryMember,
    LoanStatus,
    MemberStatus,
)
from apps.library.notifications import BOOK_ISSUED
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
from apps.student_management.models import Student, StudentStatus
from apps.student_management.tests.factories import GuardianFactory, StudentGuardianFactory
from core.audit.models import AuditLog
from core.notifications.models import Notification, NotificationCategory
from core.rbac.models import RecordScope
from core.rbac.registry import registry
from core.rbac.roles import PORTAL_ROLES
from core.tenancy.context import tenant_context

LOANS = "/api/v1/book-issues"
VIEW = "library.issue.view"
MEMBER_VIEW = "library.member.view"
KEYS = (
    "library.book.view",
    "library.book.issue",
    "library.book.return",
    "library.book.renew",
    VIEW,
    MEMBER_VIEW,
)
ACTIONS = {"return": {"condition": "good"}, "renew": {}, "mark-lost": {}}


class CirculationTestCase(LibraryAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.title = make_title(self.tenant, title="A Brief History of Time")
        self.today = self.tenant.local_date()

    def days(self, count: int) -> datetime.date:
        return self.today + datetime.timedelta(days=count)

    def issue(self, copy, member, *, key: str | None = None, **body):
        headers = {"Idempotency-Key": key} if key else {}
        body = {"member_id": str(member.pk), **body}
        return self.client.post(
            f"/api/v1/book-copies/{copy.pk}:issue", body, format="json", headers=headers
        )

    def act(self, loan, action: str, *, key: str | None = None, **body):
        headers = {"Idempotency-Key": key} if key else {}
        return self.client.post(f"{LOANS}/{loan.pk}:{action}", body, format="json", headers=headers)

    def open_loan(self, member=None, *, copy=None, **fields) -> BookIssue:
        """A loan due in a week, with its copy out."""
        copy = copy or make_copy(self.title, status=CopyStatus.ISSUED)
        dates = {"issued_on": self.days(-7), "due_on": self.days(7)}
        return make_loan(member or make_member(self.tenant), copy, **{**dates, **fields})

    def stored(self, row):
        with tenant_context(self.tenant.id):
            return type(row).objects.get(pk=row.pk)

    def loan_count(self) -> int:
        with tenant_context(self.tenant.id):
            return BookIssue.objects.count()

    def available(self) -> int:
        with tenant_context(self.tenant.id):
            return BookTitle.objects.get(pk=self.title.pk).available_copies

    def audits(self, row, action: str) -> list[AuditLog]:
        with tenant_context(self.tenant.id):
            return list(AuditLog.objects.filter(resource_id=row.pk, action=action))

    def listed(self, client=None, **query) -> set[str]:
        response = (client or self.client).get(LOANS, query)
        self.assertEqual(response.status_code, 200)
        return {row["id"] for row in response.json()["data"]}

    def assert_refused(self, response, status: int, field: str | None = None) -> None:
        self.assertEqual(response.status_code, status)
        if field is not None:
            self.assertEqual(self.field_errors(response), {field})


class IssueTests(CirculationTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(*KEYS)
        self.copy = make_copy(self.title, accession_no="ACC-000009")
        student = make_student(self.tenant, first_name="Ayesha", last_name="Khan")
        self.member = make_member(self.tenant, student=student, max_loan_days=9, max_books=2)

    def assert_not_issued(self, *, status: str = CopyStatus.AVAILABLE, loans: int = 0) -> None:
        self.assertEqual(self.stored(self.copy).status, status)
        self.assertEqual(self.loan_count(), loans)

    def test_issue_sets_due_date_from_member_limit(self) -> None:
        response = self.issue(self.copy, self.member)

        self.assertEqual(response.status_code, 201)
        data = response.json()["data"]
        self.assertEqual(data["issued_on"], self.today.isoformat())
        self.assertEqual(data["due_on"], self.days(9).isoformat())
        self.assertEqual(data["status"], "issued")
        self.assertEqual(data["member_name"], "Ayesha Khan")
        self.assertEqual(data["accession_no"], "ACC-000009")
        self.assertEqual(self.stored(self.copy).status, CopyStatus.ISSUED)
        self.assertEqual(self.available(), 0)
        with tenant_context(self.tenant.id):
            loan = BookIssue.objects.get(pk=data["id"])
        self.assertEqual((loan.created_by, loan.updated_by), (self.user.pk, self.user.pk))
        self.assertEqual(len(self.audits(loan, "issue")), 1)
        self.assertEqual(self.audits(loan, "due_date_overridden"), [])

    def test_issue_date_is_the_schools_date_not_utc(self) -> None:
        self.tenant.timezone = "Asia/Karachi"
        self.tenant.save(update_fields=["timezone"])
        late_evening = datetime.datetime(2026, 6, 1, 20, 0, tzinfo=datetime.UTC)

        with (
            mock.patch("django.utils.timezone.now", return_value=late_evening),
            tenant_context(self.tenant.id),
        ):
            loan = services.issue_copy(
                copy_id=self.copy.pk,
                member_id=self.member.pk,
                due_on=None,
                override_reason="",
                actor_id=self.user.pk,
            )

        self.assertEqual(loan.issued_on, datetime.date(2026, 6, 2))
        self.assertEqual(loan.due_on, datetime.date(2026, 6, 11))

    def test_due_override_requires_reason_and_is_audited(self) -> None:
        due_on = self.days(30).isoformat()

        for reason in ({}, {"override_reason": ""}, {"override_reason": "   "}):
            with self.subTest(reason=reason):
                response = self.issue(self.copy, self.member, due_on=due_on, **reason)
                self.assert_refused(response, 422, "override_reason")
        self.assert_not_issued()

        response = self.issue(
            self.copy, self.member, due_on=due_on, override_reason=" Exam revision "
        )

        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["data"]["due_on"], due_on)
        with tenant_context(self.tenant.id):
            loan = BookIssue.objects.get()
        (audit,) = self.audits(loan, "due_date_overridden")
        self.assertEqual(audit.actor_id, self.user.pk)
        self.assertEqual(
            audit.after,
            {
                "due_on": due_on,
                "default_due_on": self.days(9).isoformat(),
                "reason": "Exam revision",
            },
        )

    def test_the_usual_due_date_sent_explicitly_needs_no_reason(self) -> None:
        response = self.issue(self.copy, self.member, due_on=self.days(9).isoformat())

        self.assertEqual(response.status_code, 201)

    def test_due_date_before_today_is_refused(self) -> None:
        body = {"override_reason": "Backdated"}

        response = self.issue(self.copy, self.member, due_on=self.days(-1).isoformat(), **body)
        self.assert_refused(response, 422, "due_on")
        self.assert_not_issued()

        response = self.issue(self.copy, self.member, due_on=self.today.isoformat(), **body)
        self.assertEqual(response.status_code, 201)

    def test_issue_refused_when_suspended(self) -> None:
        for status in (MemberStatus.SUSPENDED, MemberStatus.CLOSED):
            with self.subTest(status=status):
                member = make_member(self.tenant, status=status)
                response = self.issue(self.copy, member)
                self.assert_refused(response, 422, "member_id")
                self.assertIn(status, response.json()["error"]["details"][0]["issue"])
        self.assert_not_issued()

    def test_issue_refused_when_quota_reached(self) -> None:
        self.open_loan(self.member)
        # Ended loans do not count; an overdue one does.
        self.open_loan(self.member, status=LoanStatus.RETURNED)
        self.open_loan(self.member, status=LoanStatus.LOST)
        self.assertEqual(self.issue(self.copy, self.member).status_code, 201)

        self.copy = make_copy(self.title)
        response = self.issue(self.copy, self.member)

        self.assert_refused(response, 422, "member_id")
        self.assertIn("2 of 2", response.json()["error"]["details"][0]["issue"])
        self.assert_not_issued(loans=4)

    def test_overdue_loan_counts_towards_the_quota(self) -> None:
        member = make_member(self.tenant, max_books=1)
        self.open_loan(member, status=LoanStatus.OVERDUE, due_on=self.days(-1))

        self.assert_refused(self.issue(self.copy, member), 422, "member_id")

    def test_issue_refused_when_copy_unavailable(self) -> None:
        for status in CopyStatus.values:
            if status == CopyStatus.AVAILABLE:
                continue
            with self.subTest(status=status):
                self.copy = make_copy(self.title, status=status)
                response = self.issue(self.copy, self.member)
                self.assertEqual(response.status_code, 422)
                self.assertIn(status, response.json()["error"]["details"][0]["issue"])
                self.assert_not_issued(status=status)

    def test_person_who_left_cannot_borrow(self) -> None:
        with tenant_context(self.tenant.id):
            Student.objects.filter(pk=self.member.student_id).update(status=StudentStatus.WITHDRAWN)

        self.assertEqual(self.issue(self.copy, self.member).status_code, 422)
        self.assert_not_issued()

    def test_open_loan_on_an_available_copy_is_a_conflict_not_a_crash(self) -> None:
        """The stored statuses disagree, so only the unique index refuses the second loan."""
        self.open_loan(copy=self.copy)

        response = self.issue(self.copy, self.member)

        self.assertEqual(response.status_code, 409)
        self.assert_not_issued(loans=1)

    def test_unknown_member_and_missing_member_are_field_errors(self) -> None:
        with tenant_context(self.tenant.id):
            LibraryMember.objects.filter(pk=self.member.pk).update(deleted_at=self.copy.created_at)

        self.assert_refused(self.issue(self.copy, self.member), 400, "member_id")
        response = self.client.post(f"/api/v1/book-copies/{self.copy.pk}:issue", {}, format="json")
        self.assert_refused(response, 400, "member_id")
        self.assert_not_issued()

    def test_replayed_issue_key_creates_one_loan(self) -> None:
        self.member.student.user_id = UserFactory(tenant=self.tenant).pk
        with tenant_context(self.tenant.id):
            self.member.student.save(update_fields=["user_id"])

        with self.captureOnCommitCallbacks(execute=True):
            first = self.issue(self.copy, self.member, key="k1")
            second = self.issue(self.copy, self.member, key="k1")

        self.assertEqual((first.status_code, second.status_code), (201, 201))
        self.assertEqual(first.json()["data"], second.json()["data"])
        self.assertEqual(self.loan_count(), 1)
        with tenant_context(self.tenant.id):
            self.assertEqual(Notification.objects.count(), 1)


class IssueNoticeTests(CirculationTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(*KEYS)
        self.copy = make_copy(self.title)

    def link_guardian(self, student, *, active: bool = True, **link):
        user = UserFactory(tenant=self.tenant, is_active=active)
        with tenant_context(self.tenant.id):
            guardian = GuardianFactory(tenant=self.tenant, user_id=user.pk)
            StudentGuardianFactory(tenant=self.tenant, student=student, guardian=guardian, **link)
        return user

    def notified(self, member) -> list[Notification]:
        with self.captureOnCommitCallbacks(execute=True):
            response = self.issue(self.copy, member)
        self.assertEqual(response.status_code, 201)
        with tenant_context(self.tenant.id):
            return list(Notification.objects.filter(source_id=response.json()["data"]["id"]))

    def test_student_and_portal_guardians_are_told(self) -> None:
        pupil = UserFactory(tenant=self.tenant)
        student = make_student(self.tenant, user_id=pupil.pk)
        guardian = self.link_guardian(student)
        self.link_guardian(student, has_portal_access=False)
        self.link_guardian(student, active=False)
        self.link_guardian(make_student(self.tenant))

        rows = self.notified(make_member(self.tenant, student=student))

        self.assertCountEqual([row.user_id for row in rows], [pupil.pk, guardian.pk])
        self.assertEqual({row.event_key for row in rows}, {BOOK_ISSUED})
        self.assertEqual({row.category for row in rows}, {NotificationCategory.LIBRARY})
        self.assertIn("A Brief History of Time", rows[0].title)
        self.assertIn(self.days(14).isoformat(), rows[0].body)

    def test_staff_member_is_told(self) -> None:
        staff = make_staff(self.tenant)

        rows = self.notified(make_member(self.tenant, user_id=staff.user_id))

        self.assertEqual([row.user_id for row in rows], [staff.user_id])

    def test_longest_title_still_fits_the_notice(self) -> None:
        staff = make_staff(self.tenant)
        self.copy = make_copy(make_title(self.tenant, title="ق" * 255))

        (row,) = self.notified(make_member(self.tenant, user_id=staff.user_id))

        self.assertEqual(len(row.title), 200)
        self.assertTrue(row.title.endswith("…"))

    def test_failed_notice_does_not_fail_the_issue(self) -> None:
        with (
            mock.patch("apps.library.notifications.notify", side_effect=RuntimeError("down")),
            self.assertLogs("django", level="ERROR"),
        ):
            rows = self.notified(make_member(self.tenant, user_id=make_staff(self.tenant).user_id))

        self.assertEqual(rows, [])
        self.assertEqual(self.loan_count(), 1)


class ReturnTests(CirculationTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(*KEYS)

    def test_return_makes_the_copy_available_in_its_returned_condition(self) -> None:
        loan = self.open_loan()
        self.assertEqual(self.available(), 0)

        response = self.act(loan, "return", condition="fair")

        self.assertEqual(response.status_code, 200)
        data = response.json()["data"]
        self.assertEqual((data["status"], data["condition_on_return"]), ("returned", "fair"))
        self.assertEqual(data["returned_on"], self.today.isoformat())
        copy = self.stored(loan.book_copy)
        self.assertEqual((copy.status, copy.condition), (CopyStatus.AVAILABLE, "fair"))
        self.assertEqual(copy.updated_by, self.user.pk)
        self.assertEqual(self.available(), 1)
        (audit,) = self.audits(loan, "return")
        self.assertEqual((audit.before["status"], audit.after["status"]), ("issued", "returned"))

    def test_damaged_return_takes_copy_out_of_circulation(self) -> None:
        loan = self.open_loan()

        self.assertEqual(self.act(loan, "return", condition="damaged").status_code, 200)

        copy = self.stored(loan.book_copy)
        self.assertEqual((copy.status, copy.condition), (CopyStatus.DAMAGED, "damaged"))
        self.assertEqual(self.available(), 0)
        self.assertEqual(self.stored(loan).status, LoanStatus.RETURNED)

    def test_return_requires_condition(self) -> None:
        loan = self.open_loan()

        for body in ({}, {"condition": ""}, {"condition": "new"}, {"condition": None}):
            with self.subTest(body=body):
                self.assert_refused(self.act(loan, "return", **body), 400, "condition")
        self.assertEqual(self.stored(loan).status, LoanStatus.ISSUED)
        self.assertEqual(self.stored(loan.book_copy).status, CopyStatus.ISSUED)

    def test_double_return_returns_409(self) -> None:
        loan = self.open_loan()
        self.assertEqual(self.act(loan, "return", condition="good").status_code, 200)

        response = self.act(loan, "return", condition="damaged")

        self.assertEqual(response.status_code, 409)
        self.assertEqual(self.stored(loan).condition_on_return, "good")
        self.assertEqual(self.stored(loan.book_copy).status, CopyStatus.AVAILABLE)

    def test_every_action_on_an_ended_loan_is_a_conflict(self) -> None:
        for status in (LoanStatus.RETURNED, LoanStatus.LOST):
            for action, body in ACTIONS.items():
                with self.subTest(status=status, action=action):
                    loan = self.open_loan(status=status)
                    self.assertEqual(self.act(loan, action, **body).status_code, 409)
                    self.assertEqual(self.stored(loan).status, status)
                    self.assertEqual(self.stored(loan.book_copy).status, CopyStatus.ISSUED)

    def test_member_who_may_not_borrow_can_still_return(self) -> None:
        member = make_member(self.tenant, status=MemberStatus.SUSPENDED)
        with tenant_context(self.tenant.id):
            Student.objects.filter(pk=member.student_id).update(status=StudentStatus.WITHDRAWN)
        loan = self.open_loan(member, due_on=self.days(-3))

        self.assertEqual(self.act(loan, "return", condition="good").status_code, 200)

    def test_replayed_return_key_answers_as_the_first_did(self) -> None:
        loan = self.open_loan()

        first = self.act(loan, "return", key="r1", condition="good")
        second = self.act(loan, "return", key="r1", condition="good")

        self.assertEqual((first.status_code, second.status_code), (200, 200))
        self.assertEqual(len(self.audits(loan, "return")), 1)

    def test_lost_loan_ends_and_the_copy_leaves_circulation(self) -> None:
        loan = self.open_loan()

        response = self.act(loan, "mark-lost")

        self.assertEqual(response.status_code, 200)
        data = response.json()["data"]
        self.assertEqual((data["status"], data["returned_on"]), ("lost", None))
        self.assertEqual(self.stored(loan.book_copy).status, CopyStatus.LOST)
        self.assertEqual(self.available(), 0)
        with tenant_context(self.tenant.id):
            self.assertEqual(BookTitle.objects.get(pk=self.title.pk).total_copies, 0)
        self.assertEqual(len(self.audits(loan, "mark_lost")), 1)

    def test_found_copy_returns_to_circulation(self) -> None:
        loan = self.open_loan()
        self.act(loan, "mark-lost")

        with tenant_context(self.tenant.id):
            set_copy_status(copy=loan.book_copy, status=CopyStatus.AVAILABLE, actor_id=self.user.pk)

        self.assertEqual(self.stored(loan).status, LoanStatus.LOST)
        self.assertEqual(self.available(), 1)
        response = self.issue(loan.book_copy, make_member(self.tenant))
        self.assertEqual(response.status_code, 201)


class RenewTests(CirculationTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(*KEYS)
        self.member = make_member(self.tenant, max_loan_days=10)

    def test_renewal_starts_a_full_period_today(self) -> None:
        loan = self.open_loan(self.member, due_on=self.days(2))

        response = self.act(loan, "renew")

        self.assertEqual(response.status_code, 200)
        data = response.json()["data"]
        self.assertEqual((data["due_on"], data["renewals_count"]), (self.days(10).isoformat(), 1))
        self.assertEqual(data["issued_on"], loan.issued_on.isoformat())
        self.assertEqual(self.stored(loan).updated_by, self.user.pk)
        self.assertEqual(len(self.audits(loan, "renew")), 1)

    def test_renewal_limit(self) -> None:
        configure_library(self.tenant, max_renewals=2)
        loan = self.open_loan(self.member, renewals_count=1)

        self.assertEqual(self.act(loan, "renew").status_code, 200)
        # A nearer due date leaves the limit as the only reason to refuse.
        with tenant_context(self.tenant.id):
            BookIssue.objects.filter(pk=loan.pk).update(due_on=self.days(7))
        self.assertEqual(self.act(loan, "renew").status_code, 422)
        self.assertEqual(self.stored(loan).renewals_count, 2)

        configure_library(self.tenant, max_renewals=0)
        self.assertEqual(self.act(self.open_loan(), "renew").status_code, 422)

    def test_renewal_that_would_not_extend_the_loan_is_refused(self) -> None:
        configure_library(self.tenant, max_renewals=5)
        overridden = self.open_loan(self.member, due_on=self.days(30))
        renewed_today = self.open_loan(self.member)
        self.assertEqual(self.act(renewed_today, "renew").status_code, 200)

        for loan, due_on, count in (
            (overridden, self.days(30), 0),
            (renewed_today, self.days(10), 1),
        ):
            with self.subTest(due_on=due_on):
                response = self.act(loan, "renew")

                self.assert_refused(response, 422, "non_field")
                self.assertIn(due_on.isoformat(), response.content.decode())
                stored = self.stored(loan)
                self.assertEqual((stored.due_on, stored.renewals_count), (due_on, count))
                self.assertEqual(len(self.audits(loan, "renew")), count)

    def test_overdue_loan_cannot_renew(self) -> None:
        for status in (LoanStatus.ISSUED, LoanStatus.OVERDUE):
            with self.subTest(stored=status):
                loan = self.open_loan(due_on=self.days(-1), status=status)
                self.assertEqual(self.act(loan, "renew").status_code, 422)
                self.assertEqual(self.stored(loan).due_on, self.days(-1))

    def test_loan_due_today_can_renew(self) -> None:
        loan = self.open_loan(self.member, due_on=self.today)

        self.assertEqual(self.act(loan, "renew").status_code, 200)

    def test_same_key_on_two_loans_renews_both(self) -> None:
        loans = [self.open_loan(self.member), self.open_loan(self.member)]

        for loan in (*loans, loans[0]):
            self.assertEqual(self.act(loan, "renew", key="same").status_code, 200)

        self.assertEqual([self.stored(loan).renewals_count for loan in loans], [1, 1])


class LoanListTests(CirculationTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW, MEMBER_VIEW)

    def test_filters(self) -> None:
        member = make_member(self.tenant)
        other_title = make_title(self.tenant)
        soon = self.open_loan(member, due_on=self.days(1))
        later = self.open_loan(
            copy=make_copy(other_title, status=CopyStatus.ISSUED), due_on=self.days(9)
        )

        for query, expected in (
            ({}, {soon, later}),
            ({"member_id": member.pk}, {soon}),
            ({"student_id": member.student_id}, {soon}),
            ({"book_title_id": other_title.pk}, {later}),
            ({"book_copy_id": later.book_copy_id}, {later}),
            ({"due_before": self.days(9)}, {soon}),
            ({"due_before": self.days(10)}, {soon, later}),
        ):
            with self.subTest(query=query):
                self.assertEqual(self.listed(**query), {str(loan.pk) for loan in expected})

    def test_status_filter_agrees_with_the_status_shown(self) -> None:
        yesterday = self.days(-1)
        expected = {
            "issued": [
                self.open_loan(due_on=self.today),
                self.open_loan(due_on=self.today, status=LoanStatus.OVERDUE),
            ],
            "overdue": [
                self.open_loan(due_on=yesterday),
                self.open_loan(due_on=yesterday, status=LoanStatus.OVERDUE),
            ],
            "returned": [self.open_loan(due_on=yesterday, status=LoanStatus.RETURNED)],
            "lost": [self.open_loan(due_on=yesterday, status=LoanStatus.LOST)],
        }

        for status, loans in expected.items():
            with self.subTest(status=status):
                rows = self.client.get(LOANS, {"status": status}).json()["data"]
                self.assertEqual({row["id"] for row in rows}, {str(loan.pk) for loan in loans})
                self.assertEqual({row["status"] for row in rows}, {status})

    def test_unknown_filter_values_are_refused(self) -> None:
        for query in (
            {"status": "late"},
            {"member_id": "x"},
            {"book_copy_id": "x"},
            {"due_before": "soon"},
        ):
            with self.subTest(query=query):
                self.assertEqual(self.client.get(LOANS, query).status_code, 400)

    def test_detail_shows_one_loan(self) -> None:
        loan = self.open_loan()

        data = self.client.get(f"{LOANS}/{loan.pk}").json()["data"]

        self.assertEqual(data["id"], str(loan.pk))
        self.assertEqual(data["book_title"], "A Brief History of Time")

    def test_query_count_does_not_grow_with_loans(self) -> None:
        def queries() -> int:
            with CaptureQueriesContext(connection) as captured:
                self.assertEqual(self.client.get(LOANS).status_code, 200)
            return len(captured)

        self.open_loan()
        queries()  # warm the permission and feature caches
        before = queries()
        for _ in range(3):
            self.open_loan()
            self.open_loan(make_member(self.tenant, user_id=make_staff(self.tenant).user_id))

        self.assertEqual(queries(), before)

    def test_loans_issued_on_one_day_page_apart(self) -> None:
        self.assert_ties_page_apart(LOANS, BookIssueViewSet, [self.open_loan() for _ in range(4)])


class LoanAccessTests(CirculationTestCase):
    def requests(self, copy, member, loan) -> dict[str, object]:
        """One response from every circulation route."""
        return {
            "list": self.client.get(LOANS),
            "detail": self.client.get(f"{LOANS}/{loan.pk}"),
            "issue": self.issue(copy, member),
            **{action: self.act(loan, action, **body) for action, body in ACTIONS.items()},
        }

    def assert_nothing_changed(self, copy, loan) -> None:
        self.assertEqual(self.stored(copy).status, CopyStatus.AVAILABLE)
        self.assertEqual(self.stored(loan).status, LoanStatus.ISSUED)
        self.assertEqual(self.stored(loan).renewals_count, 0)
        self.assertEqual(self.loan_count(), 1)

    def test_each_action_needs_its_own_key(self) -> None:
        copy, member, loan = make_copy(self.title), make_member(self.tenant), self.open_loan()
        for name, response in self.requests(copy, member, loan).items():
            with self.subTest(route=name, keys="none"):
                self.assertEqual(response.status_code, 403)

        self.allow("library.book.view", VIEW, MEMBER_VIEW)
        for name, response in self.requests(copy, member, loan).items():
            with self.subTest(route=name, keys="view"):
                expected = 200 if name in ("list", "detail") else 403
                self.assertEqual(response.status_code, expected)
        self.assert_nothing_changed(copy, loan)

        for key, action in (
            ("library.book.issue", "issue"),
            ("library.book.renew", "renew"),
            ("library.book.return", "return"),
        ):
            with self.subTest(route=action, keys=key):
                self.allow(key)
                response = (
                    self.issue(copy, member)
                    if action == "issue"
                    else self.act(loan, action, **ACTIONS[action])
                )
                self.assertLess(response.status_code, 300)

    def test_mark_lost_needs_the_return_key(self) -> None:
        member = make_member(self.tenant, user_id=self.user.pk)
        loan = self.open_loan(member)

        self.allow("library.book.issue")
        self.assertEqual(self.act(loan, "mark-lost").status_code, 403)
        self.assertEqual(self.stored(loan).status, LoanStatus.ISSUED)

        returner = UserFactory(tenant=self.tenant)
        grant(returner, VIEW, "library.book.return")
        authenticate(self.client, returner)
        own = self.open_loan(make_member(self.tenant, user_id=returner.pk))

        self.assertEqual(self.act(own, "mark-lost").status_code, 200)
        self.assertEqual(self.stored(own).status, LoanStatus.LOST)

    def test_students_and_guardians_cannot_act_even_with_the_keys(self) -> None:
        for role in PORTAL_ROLES:
            with self.subTest(role=role):
                user = UserFactory(tenant=self.tenant)
                keys = sorted({*registry.keys_for_role(role), *KEYS})
                grant(user, *keys, is_restricted_principal=True)
                authenticate(self.client, user)
                member = make_member(self.tenant, student=self.student_of(user, role))
                copy, loan = make_copy(self.title), self.open_loan(member)
                count = self.loan_count()

                responses = self.requests(copy, member, loan)

                for name in ("issue", *ACTIONS):
                    self.assertEqual(responses[name].status_code, 403, name)
                self.assertEqual(responses["detail"].status_code, 200)
                self.assertEqual(self.stored(loan).status, LoanStatus.ISSUED)
                self.assertEqual(self.loan_count(), count)

    def student_of(self, user, role: str) -> Student:
        """The student ``user`` may see: themself, or for a guardian their linked child."""
        if role == "student":
            return make_student(self.tenant, user_id=user.pk)
        child = make_student(self.tenant)
        with tenant_context(self.tenant.id):
            guardian = GuardianFactory(tenant=self.tenant, user_id=user.pk)
            StudentGuardianFactory(tenant=self.tenant, student=child, guardian=guardian)
        return child

    def test_librarian_role_runs_circulation(self) -> None:
        self.client = self.client_as("librarian")
        copy, member = make_copy(self.title), make_member(self.tenant)

        issued = self.issue(copy, member)

        self.assertEqual(issued.status_code, 201)
        loan = self.open_loan()
        self.assertEqual(self.listed(), {issued.json()["data"]["id"], str(loan.pk)})
        self.assertEqual(self.act(loan, "renew").status_code, 200)
        self.assertEqual(self.act(loan, "return", condition="good").status_code, 200)

    def test_disabled_module_is_refused(self) -> None:
        self.allow(*KEYS)
        copy, member, loan = make_copy(self.title), make_member(self.tenant), self.open_loan()
        disable_feature(self.tenant, "module.library")

        for name, response in self.requests(copy, member, loan).items():
            with self.subTest(route=name):
                self.assertEqual(response.status_code, 403)
                self.assertEqual(response.json()["error"]["code"], "module_disabled")

    def test_guardian_with_all_scope_sees_only_own_children(self) -> None:
        user = UserFactory(tenant=self.tenant)
        grant(user, *registry.keys_for_role("guardian"), is_restricted_principal=True)
        # A key no guardian holds by default must not widen what they see.
        grant(user, MEMBER_VIEW, is_restricted_principal=True)
        child, revoked = make_student(self.tenant), make_student(self.tenant)
        with tenant_context(self.tenant.id):
            guardian = GuardianFactory(tenant=self.tenant, user_id=user.pk)
            StudentGuardianFactory(tenant=self.tenant, student=child, guardian=guardian)
            StudentGuardianFactory(
                tenant=self.tenant, student=revoked, guardian=guardian, has_portal_access=False
            )
        elsewhere = make_copy(self.title, status=CopyStatus.ISSUED, campus=make_campus(self.tenant))
        own = self.open_loan(make_member(self.tenant, student=child), copy=elsewhere)
        hidden = [self.open_loan(make_member(self.tenant, student=revoked)), self.open_loan()]
        authenticate(self.client, user)

        self.assertEqual(self.listed(), {str(own.pk)})
        self.assertEqual(self.client.get(f"{LOANS}/{own.pk}").status_code, 200)
        for loan in hidden:
            self.assertEqual(self.client.get(f"{LOANS}/{loan.pk}").status_code, 404)
            self.assertEqual(self.listed(student_id=loan.library_member.student_id), set())

    def test_teacher_who_is_also_a_guardian_sees_own_and_family_loans(self) -> None:
        staff, child = make_staff(self.tenant), make_student(self.tenant)
        user = self.staff_user(staff)
        grant(user, *registry.keys_for_role("teacher"))
        grant(user, *registry.keys_for_role("guardian"), is_restricted_principal=True)
        with tenant_context(self.tenant.id):
            guardian = GuardianFactory(tenant=self.tenant, user_id=user.pk)
            StudentGuardianFactory(tenant=self.tenant, student=child, guardian=guardian)
        own = self.open_loan(make_member(self.tenant, user_id=staff.user_id))
        family = self.open_loan(make_member(self.tenant, student=child))
        other = self.open_loan()
        authenticate(self.client, user)

        self.assertEqual(self.listed(), {str(own.pk), str(family.pk)})
        self.assertEqual(self.client.get(f"{LOANS}/{own.pk}").status_code, 200)
        self.assertEqual(self.client.get(f"{LOANS}/{other.pk}").status_code, 404)

    def test_teacher_sees_only_own_loans(self) -> None:
        staff = make_staff(self.tenant)
        campus, elsewhere = make_campus(self.tenant), make_campus(self.tenant)
        own = self.open_loan(
            make_member(self.tenant, user_id=staff.user_id),
            copy=make_copy(self.title, status=CopyStatus.ISSUED, campus=elsewhere),
        )
        other = self.open_loan()
        for scope, ref in ((RecordScope.CAMPUS, campus.pk), (RecordScope.ALL, None)):
            with self.subTest(scope=scope):
                user = self.staff_user(staff)
                grant(user, *registry.keys_for_role("teacher"), scope=scope, scope_ref=ref)
                authenticate(self.client, user)

                self.assertEqual(self.listed(), {str(own.pk)})
                self.assertEqual(self.client.get(f"{LOANS}/{other.pk}").status_code, 404)

    def staff_user(self, staff):
        with tenant_context(self.tenant.id):
            return type(self.user).objects.get(pk=staff.user_id)

    def test_teacher_who_is_also_a_campus_librarian_sees_only_that_campus(self) -> None:
        campus, elsewhere = make_campus(self.tenant), make_campus(self.tenant)
        self.allow(VIEW)
        grant(self.user, *KEYS, scope=RecordScope.CAMPUS, scope_ref=campus.pk)
        near = self.open_loan(copy=make_copy(self.title, status=CopyStatus.ISSUED, campus=campus))
        self.open_loan(copy=make_copy(self.title, status=CopyStatus.ISSUED, campus=elsewhere))

        self.assertEqual(self.listed(), {str(near.pk)})

    def test_campus_scoped_librarian_reaches_their_campus_and_shared_copies(self) -> None:
        campus, elsewhere = make_campus(self.tenant), make_campus(self.tenant)
        grant(self.user, *KEYS, scope=RecordScope.CAMPUS, scope_ref=campus.pk)
        out = {"status": CopyStatus.ISSUED}
        near = self.open_loan(copy=make_copy(self.title, campus=campus, **out))
        shared = self.open_loan(copy=make_copy(self.title, campus=None, **out))
        far = self.open_loan(copy=make_copy(self.title, campus=elsewhere, **out))

        self.assertEqual(self.listed(), {str(near.pk), str(shared.pk)})
        self.assertEqual(self.client.get(f"{LOANS}/{far.pk}").status_code, 404)
        for action, body in ACTIONS.items():
            with self.subTest(action=action):
                self.assertEqual(self.act(far, action, **body).status_code, 404)
        self.assertEqual(self.stored(far).status, LoanStatus.ISSUED)
        self.assertEqual(self.act(near, "renew").status_code, 200)
        self.assertEqual(self.act(shared, "return", condition="good").status_code, 200)

    def test_campus_scoped_issue_needs_both_the_copy_and_the_member(self) -> None:
        campus, elsewhere = make_campus(self.tenant), make_campus(self.tenant)
        grant(self.user, *KEYS, scope=RecordScope.CAMPUS, scope_ref=campus.pk)
        near_copy = make_copy(self.title, campus=campus)
        far_copy = make_copy(self.title, campus=elsewhere)
        near = make_member(self.tenant, student=make_student(self.tenant, campus=campus))
        far = make_member(self.tenant, student=make_student(self.tenant, campus=elsewhere))

        self.assertEqual(self.issue(far_copy, near).status_code, 404)
        self.assert_refused(self.issue(near_copy, far), 400, "member_id")
        self.assertEqual(self.loan_count(), 0)

        self.assertEqual(self.issue(near_copy, near).status_code, 201)
        staff = make_member(self.tenant, user_id=make_staff(self.tenant).user_id)
        self.assertEqual(self.issue(make_copy(self.title, campus=None), staff).status_code, 201)
