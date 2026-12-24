"""The nightly job: overdue loans, their fines, and one notice per loan at the right time."""

from __future__ import annotations

import datetime
from decimal import Decimal
from unittest import mock

from django.db import connection
from django.test.utils import CaptureQueriesContext

from apps.library import tasks
from apps.library.circulation.services import renew_issue
from apps.library.circulation.tests.test_endpoints import CirculationTestCase
from apps.library.fines.services import sync_overdue_fines
from apps.library.models import (
    BookIssue,
    LibraryFine,
    LibraryFineStatus,
    LibraryFineType,
    LibraryMember,
    LoanStatus,
)
from apps.library.notifications import (
    DUE_REMINDER,
    OVERDUE_FINE,
    _recipients_by_member,
    notify_due_loans,
)
from apps.library.tests.factories import (
    TenantFactory,
    UserFactory,
    configure_library,
    disable_feature,
    enable_feature,
    make_copy,
    make_fine,
    make_loan,
    make_member,
    make_staff,
    make_student,
    make_title,
)
from apps.student_management.tests.factories import GuardianFactory, StudentGuardianFactory
from core.notifications.models import Notification
from core.tenancy.context import require_current_tenant_id, tenant_context
from core.tenancy.models import TenantStatus

NOTIFY = "apps.library.notifications.notify"


class NightlyJobTestCase(CirculationTestCase):
    def setUp(self) -> None:
        super().setUp()
        configure_library(self.tenant, overdue_rate_per_day="10.00", grace_days=2)

    def run_job(self, *, on: datetime.date | None = None) -> dict[str, int]:
        """One run, with the school's date moved to `on` when given."""
        with (
            mock.patch.object(tasks, "school_today", return_value=on or self.today),
            self.captureOnCommitCallbacks(execute=True),
        ):
            return tasks.run_library_overdue()

    def run_at(self, now: datetime.datetime) -> dict[str, int]:
        """One run at an exact moment, so the school's time zone decides its date."""
        with (
            mock.patch("django.utils.timezone.now", return_value=now),
            self.captureOnCommitCallbacks(execute=True),
        ):
            return tasks.run_library_overdue()

    def student_loan(self, **fields) -> BookIssue:
        """A loan to a student who has an account, so a notice has someone to reach."""
        student = make_student(self.tenant, user_id=UserFactory(tenant=self.tenant).pk)
        member = make_member(self.tenant, student=student)
        return self.open_loan(member, **{"issued_on": self.days(-30), **fields})

    def set_school_status(self, status: TenantStatus) -> None:
        self.tenant.status = status
        self.tenant.save(update_fields=["status"])

    def fines(self, loan: BookIssue) -> list[LibraryFine]:
        with tenant_context(self.tenant.id):
            return list(LibraryFine.objects.alive().filter(book_issue=loan))

    def notices(self, loan: BookIssue) -> list[str]:
        return [row.event_key for row in self.notice_rows(loan)]

    def notice_rows(self, loan: BookIssue) -> list[Notification]:
        with tenant_context(self.tenant.id):
            rows = Notification.objects.filter(source_id=loan.pk)
            return list(rows.order_by("created_at"))


class OverdueRunTests(NightlyJobTestCase):
    def test_past_due_loan_becomes_overdue_with_its_fine(self) -> None:
        late = self.student_loan(due_on=self.days(-3))
        due_today = self.student_loan(due_on=self.today)

        self.run_job()

        stored = self.stored(late)
        self.assertEqual(stored.status, LoanStatus.OVERDUE)
        self.assertEqual(stored.last_notified_on, self.today)
        (fine,) = self.fines(late)
        self.assertEqual((fine.amount, fine.status), (Decimal("10.00"), LibraryFineStatus.PENDING))
        self.assertEqual(self.stored(due_today).status, LoanStatus.ISSUED)
        self.assertEqual(self.fines(due_today), [])

    def test_ended_loans_are_left_alone(self) -> None:
        returned = self.student_loan(
            due_on=self.days(-5), status=LoanStatus.RETURNED, returned_on=self.days(-1)
        )
        lost = self.student_loan(due_on=self.days(-5), status=LoanStatus.LOST)

        result = self.run_job()

        self.assertEqual(result["affected"], 0)
        for loan in (returned, lost):
            with self.subTest(status=loan.status):
                self.assertEqual(self.stored(loan).status, loan.status)
                self.assertEqual(self.fines(loan), [])
                self.assertEqual(self.notices(loan), [])

    def test_second_run_same_day_changes_nothing(self) -> None:
        late = self.student_loan(due_on=self.days(-5))
        due_today = self.student_loan(due_on=self.today)
        first = self.run_job()
        self.assertEqual(first["affected"], 3)  # two loans and one fine
        before = [self.stored(late), self.stored(due_today), *self.fines(late)]

        second = self.run_job()

        self.assertEqual((second["affected"], second["failed"]), (0, 0))
        after = [self.stored(late), self.stored(due_today), *self.fines(late)]
        self.assertEqual([row.updated_at for row in after], [row.updated_at for row in before])
        self.assertEqual(self.notices(late), [OVERDUE_FINE])
        self.assertEqual(self.notices(due_today), [DUE_REMINDER])

    def test_missed_night_catches_up_amount(self) -> None:
        loan = self.student_loan(due_on=self.days(-3))
        self.run_job()
        self.assertEqual(self.fines(loan)[0].amount, Decimal("10.00"))

        self.run_job(on=self.days(4))

        (fine,) = self.fines(loan)
        self.assertEqual(fine.amount, Decimal("50.00"))  # seven days late, two of them grace
        self.assertEqual(self.notices(loan), [OVERDUE_FINE])

    def test_lowered_rate_removes_the_pending_fine(self) -> None:
        loan = self.student_loan(due_on=self.days(-5))
        self.run_job()
        self.assertEqual(len(self.fines(loan)), 1)
        configure_library(self.tenant, overdue_rate_per_day="0.00")

        self.run_job()

        self.assertEqual(self.fines(loan), [])

    def test_waived_and_posted_fines_are_left_alone(self) -> None:
        for status in (LibraryFineStatus.WAIVED, LibraryFineStatus.POSTED):
            with self.subTest(status=status):
                loan = self.student_loan(due_on=self.days(-5))
                make_fine(
                    loan,
                    fine_type=LibraryFineType.OVERDUE,
                    amount=Decimal("7.00"),
                    status=status,
                )

                self.run_job()

                (fine,) = self.fines(loan)
                self.assertEqual((fine.amount, fine.status), (Decimal("7.00"), status))

    def test_uses_school_timezone(self) -> None:
        loan = self.student_loan(
            issued_on=datetime.date(2026, 5, 1), due_on=datetime.date(2026, 5, 10)
        )
        evening = datetime.datetime(2026, 5, 10, 20, 0, tzinfo=datetime.UTC)

        self.run_at(evening)
        self.assertEqual(self.stored(loan).status, LoanStatus.ISSUED)

        self.tenant.timezone = "Asia/Karachi"  # already 11 May there
        self.tenant.save(update_fields=["timezone"])
        self.run_at(evening)
        self.assertEqual(self.stored(loan).status, LoanStatus.OVERDUE)

    def test_module_off_school_skipped(self) -> None:
        late = self.student_loan(due_on=self.days(-5))
        due_today = self.student_loan(due_on=self.today)
        disable_feature(self.tenant, "module.library")

        result = self.run_job()

        self.assertEqual((result["affected"], result["failed"]), (0, 0))
        self.assertEqual(self.stored(late).status, LoanStatus.ISSUED)
        self.assertEqual(self.fines(late), [])
        self.assertEqual(self.notices(late) + self.notices(due_today), [])

    def test_school_that_is_not_operational_is_skipped_until_reinstated(self) -> None:
        for status in (TenantStatus.SUSPENDED, TenantStatus.DEPROVISIONED):
            with self.subTest(status=status):
                late = self.student_loan(due_on=self.days(-5))
                due_today = self.student_loan(due_on=self.today)
                self.set_school_status(status)

                result = self.run_job()

                self.assertEqual((result["affected"], result["failed"]), (0, 0))
                self.assertEqual(self.stored(late).status, LoanStatus.ISSUED)
                self.assertEqual(self.fines(late), [])
                self.assertEqual(self.notices(late) + self.notices(due_today), [])

                self.set_school_status(TenantStatus.ACTIVE)
                self.run_job()

                self.assertEqual(self.stored(late).status, LoanStatus.OVERDUE)
                (fine,) = self.fines(late)
                self.assertEqual(fine.amount, Decimal("30.00"))
                self.assertEqual(self.notices(late), [OVERDUE_FINE])

    def test_one_failing_school_does_not_stop_others(self) -> None:
        broken = TenantFactory()
        enable_feature(broken, "module.library")
        dates = {"issued_on": self.days(-30), "due_on": self.days(-5)}
        stuck = make_loan(make_member(broken), make_copy(make_title(broken)), **dates)
        loan = self.student_loan(due_on=self.days(-5))

        def fail_for_broken(**kwargs):
            if require_current_tenant_id() == broken.id:
                raise RuntimeError("bad data")
            return sync_overdue_fines(**kwargs)

        with (
            mock.patch(
                "core.tenancy.maintenance.active_tenant_ids",
                return_value=iter([broken.id, self.tenant.id]),
            ),
            mock.patch.object(tasks, "sync_overdue_fines", side_effect=fail_for_broken),
            self.assertLogs("core.tenancy.maintenance", level="ERROR"),
        ):
            result = self.run_job()

        self.assertEqual((result["tenants"], result["failed"]), (2, 1))
        self.assertEqual(self.stored(loan).status, LoanStatus.OVERDUE)
        with tenant_context(broken.id):
            self.assertEqual(BookIssue.objects.get(pk=stuck.pk).status, LoanStatus.ISSUED)

    def test_every_batch_is_processed_once(self) -> None:
        loans = [self.student_loan(due_on=self.days(-5)) for _ in range(5)]

        with mock.patch.object(tasks, "LOAN_BATCH_SIZE", 2):
            self.run_job()

        for loan in loans:
            self.assertEqual(self.stored(loan).status, LoanStatus.OVERDUE)
            self.assertEqual(len(self.fines(loan)), 1)
            self.assertEqual(self.notices(loan), [OVERDUE_FINE])

    def test_failing_batch_does_not_stop_later_ones(self) -> None:
        loans = [self.student_loan(due_on=self.days(-5)) for _ in range(4)]
        first, second, *later = sorted(loans, key=lambda loan: loan.pk)

        def fail_for_first(**kwargs):
            if first.pk in [loan.pk for loan in kwargs["issues"]]:
                raise RuntimeError("bad data")
            return sync_overdue_fines(**kwargs)

        with (
            mock.patch.object(tasks, "LOAN_BATCH_SIZE", 2),
            mock.patch.object(tasks, "sync_overdue_fines", side_effect=fail_for_first),
            self.assertLogs("apps.library.tasks", level="ERROR") as batch_log,
            self.assertLogs("core.tenancy.maintenance", level="ERROR"),
        ):
            result = self.run_job()

        self.assertEqual(result["failed"], 1)
        (record,) = batch_log.records
        for expected in (self.tenant.id, first.pk, second.pk):
            self.assertIn(str(expected), record.getMessage())
        for loan in (first, second):
            self.assertEqual(self.stored(loan).status, LoanStatus.ISSUED)
            self.assertEqual(self.notices(loan), [])
        for loan in later:
            self.assertEqual(self.stored(loan).status, LoanStatus.OVERDUE)
            self.assertEqual(len(self.fines(loan)), 1)
            self.assertEqual(self.notices(loan), [OVERDUE_FINE])

    def test_query_count_does_not_grow_with_loans(self) -> None:
        def queries(on: datetime.date) -> int:
            with (
                mock.patch("apps.library.notifications.notify_due_loans"),
                CaptureQueriesContext(connection) as captured,
            ):
                self.run_job(on=on)
            return len(captured)

        self.run_job()  # fills any cache the first run would pay for
        self.student_loan(due_on=self.days(-5))
        one_raised, one_updated = queries(self.today), queries(self.days(1))
        with tenant_context(self.tenant.id):
            BookIssue.objects.update(status=LoanStatus.LOST)
        loans = [self.student_loan(due_on=self.days(-5)) for _ in range(4)]

        self.assertEqual(queries(self.today), one_raised)
        self.assertEqual(queries(self.days(1)), one_updated)
        for loan in loans:
            self.assertEqual(self.fines(loan)[0].amount, Decimal("40.00"))


class NoticeTests(NightlyJobTestCase):
    def link_guardian(self, student):
        user = UserFactory(tenant=self.tenant)
        with tenant_context(self.tenant.id):
            guardian = GuardianFactory(tenant=self.tenant, user_id=user.pk)
            StudentGuardianFactory(tenant=self.tenant, student=student, guardian=guardian)
        return user

    def test_reminder_sent_two_days_before_and_on_due_date(self) -> None:
        loan = self.student_loan(due_on=self.days(3))
        sent = []
        for day in range(4):
            self.run_job(on=self.days(day))
            sent.append(len(self.notices(loan)))

        self.assertEqual(sent, [0, 1, 1, 2])
        self.assertEqual(set(self.notices(loan)), {DUE_REMINDER})
        self.assertEqual(self.stored(loan).last_notified_on, self.days(3))

    def test_reminder_days_follow_the_school_setting(self) -> None:
        configure_library(self.tenant, reminder_days_before=[5])
        in_five = self.student_loan(due_on=self.days(5))
        in_two = self.student_loan(due_on=self.days(2))

        self.run_job()

        self.assertEqual(self.notices(in_five), [DUE_REMINDER])
        self.assertEqual(self.notices(in_two), [])

    def test_overdue_notice_states_a_fine_only_when_there_is_one(self) -> None:
        fined = self.student_loan(due_on=self.days(-3))
        in_grace = self.student_loan(due_on=self.days(-1))
        staff_member = make_member(self.tenant, user_id=make_staff(self.tenant).user_id)
        staff = self.open_loan(staff_member, issued_on=self.days(-30), due_on=self.days(-3))

        self.run_job()

        (row,) = self.notice_rows(fined)
        self.assertIn("A Brief History of Time", row.title)
        self.assertTrue(row.body.endswith("Please return it. The fine so far is 10.00."))
        for loan in (in_grace, staff):
            (row,) = self.notice_rows(loan)
            self.assertEqual(row.event_key, OVERDUE_FINE)
            self.assertTrue(row.body.endswith("Please return it."))
        self.assertEqual(self.fines(staff), [])

    def test_each_family_hears_only_about_its_own_loan(self) -> None:
        loans = [self.student_loan(due_on=self.days(-3)) for _ in range(2)]
        expected = []
        for loan in loans:
            student = loan.library_member.student
            expected.append([student.user_id, self.link_guardian(student).pk])

        self.run_job()

        for loan, users in zip(loans, expected, strict=True):
            self.assertCountEqual([row.user_id for row in self.notice_rows(loan)], users)

    def test_recipients_take_two_queries_for_any_number_of_members(self) -> None:
        for _ in range(3):
            self.link_guardian(self.student_loan().library_member.student)
        with tenant_context(self.tenant.id):
            members = list(LibraryMember.objects.select_related("student"))
            with self.assertNumQueries(2):
                found = _recipients_by_member(members, tenant_id=self.tenant.id)
        self.assertEqual([len(recipients) for recipients in found.values()], [2, 2, 2])

    def test_renewed_loan_overdue_again_notifies_again(self) -> None:
        # Overdue in Kiritimati (UTC+14), still due today once the school's zone is corrected.
        loan = self.student_loan(
            issued_on=datetime.date(2026, 5, 1), due_on=datetime.date(2026, 5, 10)
        )
        noon = datetime.datetime(2026, 5, 10, 12, 0, tzinfo=datetime.UTC)
        self.tenant.timezone = "Pacific/Kiritimati"
        self.tenant.save(update_fields=["timezone"])
        self.run_at(noon)
        self.assertEqual(self.stored(loan).status, LoanStatus.OVERDUE)
        self.tenant.timezone = "UTC"
        self.tenant.save(update_fields=["timezone"])

        with (
            mock.patch("django.utils.timezone.now", return_value=noon),
            tenant_context(self.tenant.id),
        ):
            renew_issue(issue_id=loan.pk, actor_id=self.user.pk)
        self.assertEqual(self.stored(loan).status, LoanStatus.ISSUED)
        self.run_at(noon + datetime.timedelta(days=60))

        self.assertEqual(self.stored(loan).status, LoanStatus.OVERDUE)
        self.assertEqual(self.notices(loan), [OVERDUE_FINE, OVERDUE_FINE])

    def test_loan_ended_before_sending_gets_no_notice(self) -> None:
        returned, lost, still_out = (self.student_loan(due_on=self.days(-5)) for _ in range(3))

        def end_loans_then_send(**kwargs) -> None:
            with tenant_context(self.tenant.id):
                BookIssue.objects.filter(pk=returned.pk).update(
                    status=LoanStatus.RETURNED, returned_on=self.today
                )
                BookIssue.objects.filter(pk=lost.pk).update(status=LoanStatus.LOST)
            notify_due_loans(**kwargs)

        with mock.patch("apps.library.notifications.notify_due_loans", end_loans_then_send):
            self.run_job()

        self.assertEqual(self.notices(returned), [])
        self.assertEqual(self.notices(lost), [])
        self.assertEqual(self.notices(still_out), [OVERDUE_FINE])

    def test_longest_title_still_fits_both_notices(self) -> None:
        self.title = make_title(self.tenant, title="ق" * 255)
        for due_on in (self.today, self.days(-1)):
            with self.subTest(due_on=due_on):
                loan = self.student_loan(due_on=due_on)
                self.run_job()
                (row,) = self.notice_rows(loan)
                self.assertEqual(len(row.title), 200)

    def test_failed_notice_keeps_the_run_and_the_other_notices(self) -> None:
        loans = [self.student_loan(due_on=self.days(-5)) for _ in range(2)]

        with (
            mock.patch(NOTIFY, side_effect=[RuntimeError("down"), None]) as notify,
            self.assertLogs("apps.library.notifications", level="ERROR"),
        ):
            result = self.run_job()

        self.assertEqual(notify.call_count, 2)
        self.assertEqual(result["failed"], 0)
        for loan in loans:
            self.assertEqual(self.stored(loan).status, LoanStatus.OVERDUE)
