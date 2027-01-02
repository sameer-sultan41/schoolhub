"""Tests for the `seed_e2e_data` management command.

Real Postgres via `TestCase` (RLS applies) — the command itself writes through
`tenant_context`, same as `seed_dev_data`, so a fake/sqlite backend cannot
exercise it honestly.
"""

from __future__ import annotations

import ast
from datetime import timedelta
from pathlib import Path

from django.conf import settings
from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import TestCase, override_settings
from django.utils import timezone

from apps.attendance.models import AttendanceStatus, StudentAttendance
from apps.communication.models import Notice, NoticeStatus
from apps.communication.threads.routing import route_guardian_thread
from apps.examinations.models import (
    Exam,
    ExamStatus,
    GradeBand,
    GradingScale,
    Result,
    ResultStatus,
)
from apps.examinations.services import assert_scale_usable
from apps.fees_finance.management.commands.seed_e2e_fees import (
    E2E_FINANCE_DRAFT_STRUCTURE_NAME,
    E2E_FINANCE_FEE_HEAD_CODE,
)
from apps.fees_finance.models import (
    FeeHead,
    FeeInvoice,
    FeeStructure,
    FeeStructureStatus,
    InvoiceStatus,
    LedgerAccount,
)
from apps.library.circulation.services import return_copy
from apps.library.models import (
    BookIssue,
    BookTitle,
    LibraryFine,
    LoanStatus,
    ReturnCondition,
)
from apps.library.settings.services import library_settings
from apps.parent_portal.management.commands.seed_e2e_portal import (
    E2E_EXAM_NAME,
    E2E_EXAM_THEORY_MARKS,
    E2E_FEE_MONTHLY_AMOUNT,
    E2E_LATE_COPY_ACCESSION_NOS,
    E2E_LIBRARY_FINE_HEAD_CODE,
    E2E_NOTICE_TITLE,
    E2E_OVERDUE_RATE_PER_DAY,
)
from apps.reporting_analytics.management.commands.seed_e2e_reporting import (
    E2E_REPORT_DELIVERY_ID,
)
from apps.reporting_analytics.models import ReportDelivery
from apps.school_organization.models import (
    AcademicSession,
    Campus,
    Class,
    Section,
    SessionStatus,
    Subject,
    Term,
)
from apps.staff_management.models import EmploymentStatus, Staff, StaffType
from apps.student_management.models import Guardian, Student, StudentGuardian
from apps.transport.models import Route
from apps.website_cms.constants import WebsiteStatus
from apps.website_cms.hosts import website_status
from core.notifications.models import Notification
from core.notifications.permissions import NOTIFICATION_VIEW
from core.rbac import mfa
from core.rbac.management.commands.seed_e2e_data import (
    E2E_ACCOUNTANT_APPROVER_EMAIL,
    E2E_ACCOUNTANT_EMAIL,
    E2E_ADMIN_EMAIL,
    E2E_ADMIN_PASSWORD,
    E2E_CLASS_TEACHER_PERMISSIONS,
    E2E_COMMS_CLASS_TEACHER_EMAIL,
    E2E_COMMS_CLASS_TEACHER_EMPLOYEE_NUMBER,
    E2E_COMMS_GUARDIAN_EMAIL,
    E2E_COMMS_NOTICE_AUTHOR_APPROVER_EMAIL,
    E2E_COMMS_STUDENT_ADMISSION_NUMBER,
    E2E_DRIVER_EMAIL,
    E2E_EXAM_STAFF_EMAIL,
    E2E_FINANCE_OWNER_EMAIL,
    E2E_FINANCE_STAFF_EMAIL,
    E2E_FRESH_MODULES,
    E2E_FRESH_OWNER_EMAIL,
    E2E_FRESH_TENANT_SLUG,
    E2E_GUARDIAN_EMAIL,
    E2E_GUARDIAN_NAME,
    E2E_GUARDIAN_PHONE,
    E2E_MFA_OWNER_EMAIL,
    E2E_MFA_OWNER_EMPLOYEE_NUMBER,
    E2E_NOTICE_AUTHOR_APPROVER_ROLE_SLUG,
    E2E_OTHER_ADMIN_EMAIL,
    E2E_OTHER_TENANT_SLUG,
    E2E_PLATFORM_OPERATOR_EMAIL,
    E2E_PLATFORM_TOTP_SECRET,
    E2E_PRINCIPAL_PERMISSIONS,
    E2E_SCHOOL_ADMIN_PERMISSIONS,
    E2E_TEACHER_EMAIL,
    E2E_TENANT_SLUG,
    E2E_TRANSPORT_MANAGER_EMAIL,
    e2e_exam_staff_permissions,
    e2e_teacher_permissions,
)
from core.rbac.models import RecordScope, Role, RolePermission, User, UserRole
from core.rbac.registry import registry
from core.tenancy.context import tenant_context
from core.tenancy.models import Tenant, TenantFeatureOverride, TenantSettings, TenantStatus


def _settings_assignment(module: str, name: str) -> ast.expr:
    """The value expression assigned to `name` in a settings module, read from its source."""
    source = (Path(settings.BASE_DIR) / "config/settings" / module).read_text()
    for node in ast.parse(source).body:
        if (
            isinstance(node, ast.Assign)
            and isinstance(node.targets[0], ast.Name)
            and node.targets[0].id == name
        ):
            return node.value
    raise AssertionError(f"{module} does not assign {name}")


class SeedE2EDataTests(TestCase):
    def test_seeds_both_tenants_and_an_admin_on_each(self) -> None:
        call_command("seed_e2e_data")

        tenant = Tenant.objects.get(slug=E2E_TENANT_SLUG)
        other_tenant = Tenant.objects.get(slug=E2E_OTHER_TENANT_SLUG)
        self.assertEqual(tenant.status, TenantStatus.ACTIVE)
        self.assertEqual(other_tenant.status, TenantStatus.ACTIVE)

        role = Role.objects.get(tenant=None, slug="school_owner")
        # Distinct emails, not the same one disambiguated by `school` on login — two
        # accounts sharing an email across tenants would make every browser-driven
        # live-lane login ambiguous, since the dashboard's login form never sends `school`.
        for row, email in ((tenant, E2E_ADMIN_EMAIL), (other_tenant, E2E_OTHER_ADMIN_EMAIL)):
            user = User.objects.get(tenant=row, email=email)
            self.assertTrue(user.check_password(E2E_ADMIN_PASSWORD))
            self.assertTrue(UserRole.objects.filter(user=user, role=role).exists())

    def test_seeds_a_platform_operator_with_a_fixed_totp_secret(self) -> None:
        """The live lane signs the operator in with password + TOTP (platform-admin.md §4)."""
        call_command("seed_e2e_data")
        call_command("seed_e2e_data")

        operator = User.objects.get(email=E2E_PLATFORM_OPERATOR_EMAIL, tenant=None)
        self.assertTrue(operator.is_platform)
        self.assertTrue(operator.is_active)
        self.assertTrue(operator.mfa_enabled)
        self.assertTrue(operator.check_password(E2E_ADMIN_PASSWORD))
        self.assertEqual(mfa.secret_for(operator), E2E_PLATFORM_TOTP_SECRET)
        role = Role.objects.get(tenant=None, slug="platform_super_admin")
        self.assertEqual(
            list(UserRole.objects.filter(user=operator).values_list("role_id", flat=True)),
            [role.pk],
        )

    def test_seeds_an_empty_fresh_school_with_its_own_owner(self) -> None:
        """The onboarding journey's school: nothing set up, an owner no other school shares."""
        call_command("seed_e2e_data")
        call_command("seed_e2e_data")

        fresh = Tenant.objects.get(slug=E2E_FRESH_TENANT_SLUG)
        self.assertEqual(fresh.status, TenantStatus.ACTIVE)
        owners = User.objects.filter(email=E2E_FRESH_OWNER_EMAIL)
        self.assertEqual([user.tenant_id for user in owners], [fresh.pk])
        owner = owners.get()
        self.assertTrue(owner.check_password(E2E_ADMIN_PASSWORD))
        role = Role.objects.get(tenant=None, slug="school_owner")
        self.assertTrue(UserRole.objects.filter(user=owner, role=role).exists())
        with tenant_context(fresh.id):
            self.assertFalse(Campus.objects.exists())
            self.assertFalse(AcademicSession.objects.exists())
            self.assertFalse(Class.objects.exists())
            self.assertFalse(Subject.objects.exists())
            self.assertFalse(Student.objects.exists())
            enabled = set(
                TenantFeatureOverride.objects.filter(enabled=True).values_list(
                    "feature_flag__key", flat=True
                )
            )
        self.assertTrue(set(E2E_FRESH_MODULES) <= enabled)

    def test_reseeding_lifts_the_operator_lockout(self) -> None:
        """A live run that burned wrong codes must not lock the next run out."""
        call_command("seed_e2e_data")
        User.objects.filter(email=E2E_PLATFORM_OPERATOR_EMAIL).update(
            mfa_failed_attempts=7, mfa_locked_until=timezone.now() + timedelta(hours=1)
        )

        call_command("seed_e2e_data")

        operator = User.objects.get(email=E2E_PLATFORM_OPERATOR_EMAIL, tenant=None)
        self.assertEqual(operator.mfa_failed_attempts, 0)
        self.assertIsNone(operator.mfa_locked_until)

    def test_reseeding_turns_the_two_factor_owners_factor_off(self) -> None:
        """A live run that stopped with the factor on must not lock the next run out."""
        call_command("seed_e2e_data")
        owner = User.objects.get(email=E2E_MFA_OWNER_EMAIL)
        mfa.begin_enrolment(owner)
        User.objects.filter(pk=owner.pk).update(mfa_enabled=True, mfa_failed_attempts=7)

        call_command("seed_e2e_data")

        owner.refresh_from_db()
        self.assertFalse(owner.mfa_enabled)
        self.assertIsNone(owner.mfa_secret)
        self.assertEqual(owner.mfa_failed_attempts, 0)
        with tenant_context(owner.tenant_id):
            staff = Staff.objects.get(employee_number=E2E_MFA_OWNER_EMPLOYEE_NUMBER)
        self.assertEqual(staff.user_id, owner.pk)

    def test_reseeding_ends_a_password_lock(self) -> None:
        """A live run that burned wrong passwords must not lock the next run out."""
        call_command("seed_e2e_data")
        seeded = User.objects.filter(email__in=(E2E_ADMIN_EMAIL, E2E_PLATFORM_OPERATOR_EMAIL))
        locked = seeded.update(password_failed_attempts=12, password_last_failed_at=timezone.now())
        self.assertEqual(locked, 2)

        call_command("seed_e2e_data")

        self.assertEqual(
            list(seeded.values_list("password_failed_attempts", "password_last_failed_at")),
            [(0, None)] * 2,
        )

    @override_settings(E2E_SEED_ALLOWED=False)
    def test_refuses_to_run_where_e2e_seeding_is_not_allowed(self) -> None:
        with self.assertRaises(CommandError):
            call_command("seed_e2e_data")

        self.assertFalse(User.objects.filter(email=E2E_PLATFORM_OPERATOR_EMAIL).exists())
        self.assertFalse(Tenant.objects.filter(slug=E2E_TENANT_SLUG).exists())

    def test_production_settings_disallow_e2e_seeding(self) -> None:
        """`prod.py` needs env vars to import, so its assignment is read from the source."""
        value = _settings_assignment("prod.py", "E2E_SEED_ALLOWED")
        assert isinstance(value, ast.Constant)
        self.assertIs(value.value, False)

    def test_base_settings_fail_closed_on_e2e_seeding(self) -> None:
        """A settings module that says nothing (staging, production-like) must not seed."""
        value = _settings_assignment("base.py", "E2E_SEED_ALLOWED")
        assert isinstance(value, ast.Call)
        default = next(kw.value for kw in value.keywords if kw.arg == "default")
        assert isinstance(default, ast.Constant)
        self.assertIs(default.value, False)

    def test_dev_and_test_settings_allow_e2e_seeding(self) -> None:
        """The live lane runs under `dev.py` (compose's default module)."""
        value = _settings_assignment("dev.py", "E2E_SEED_ALLOWED")
        assert isinstance(value, ast.Constant)
        self.assertIs(value.value, True)
        self.assertIs(settings.E2E_SEED_ALLOWED, True)

    def test_the_school_admin_can_poll_the_jobs_it_starts(self) -> None:
        """It starts promotion execute; a 403 on `GET /jobs/{id}` reads as a failed job."""
        self.assertIn("academics.promotion.execute", E2E_SCHOOL_ADMIN_PERMISSIONS)
        self.assertIn("platform.job.view", E2E_SCHOOL_ADMIN_PERMISSIONS)

    def test_the_principal_can_oversee_threads_and_poll_its_broadcast(self) -> None:
        """§4 gives oversight and broadcast to the principal; the broadcast is a polled job."""
        for key in (
            "communication.thread.oversee",
            "communication.broadcast.send",
            "platform.job.view",
        ):
            self.assertIn(key, E2E_PRINCIPAL_PERMISSIONS)

    def test_the_principal_can_approve_admission_decisions(self) -> None:
        """The live journey's drafter cannot approve its own decision; this identity does."""
        for key in (
            "admissions.application.view",
            "admissions.decision.view",
            "admissions.decision.approve",
        ):
            self.assertIn(key, E2E_PRINCIPAL_PERMISSIONS)

    def test_communication_is_enabled_on_both_tenants(self) -> None:
        """The other tenant too: a disabled module answers 403 before the 404 under test."""
        call_command("seed_e2e_data")

        for slug in (E2E_TENANT_SLUG, E2E_OTHER_TENANT_SLUG):
            tenant = Tenant.objects.get(slug=slug)
            # RLS hides the row outside the tenant's own context.
            with tenant_context(tenant.id):
                override = TenantFeatureOverride.objects.get(
                    tenant=tenant, feature_flag__key="module.communication"
                )
            self.assertTrue(override.enabled, slug)

    def test_both_websites_are_enabled_and_live(self) -> None:
        """The website specs read both public sites; a disabled module would 404 every read."""
        call_command("seed_e2e_data")

        for slug in (E2E_TENANT_SLUG, E2E_OTHER_TENANT_SLUG):
            tenant = Tenant.objects.get(slug=slug)
            with tenant_context(tenant.id):
                override = TenantFeatureOverride.objects.get(
                    tenant=tenant, feature_flag__key="module.website"
                )
            self.assertTrue(override.enabled, slug)
            self.assertEqual(website_status(tenant), WebsiteStatus.LIVE, slug)

    def test_admissions_is_enabled_for_both_tenants(self) -> None:
        """`admissions-public.spec.ts` calls the public routes, which 404 with the module off."""
        call_command("seed_e2e_data")

        for slug in (E2E_TENANT_SLUG, E2E_OTHER_TENANT_SLUG):
            tenant = Tenant.objects.get(slug=slug)
            with tenant_context(tenant.id):
                override = TenantFeatureOverride.objects.get(
                    tenant=tenant, feature_flag__key="module.admissions"
                )
            self.assertTrue(override.enabled, slug)

    def test_certificates_is_enabled_for_both_tenants_and_stays_on(self) -> None:
        """The other tenant too: a disabled module answers 403 before the 404 under test."""
        call_command("seed_e2e_data")
        for slug in (E2E_TENANT_SLUG, E2E_OTHER_TENANT_SLUG):
            tenant = Tenant.objects.get(slug=slug)
            with tenant_context(tenant.id):
                TenantFeatureOverride.objects.filter(
                    tenant=tenant, feature_flag__key="module.certificates"
                ).update(enabled=False)

        call_command("seed_e2e_data")

        for slug in (E2E_TENANT_SLUG, E2E_OTHER_TENANT_SLUG):
            tenant = Tenant.objects.get(slug=slug)
            with tenant_context(tenant.id):
                override = TenantFeatureOverride.objects.get(
                    tenant=tenant, feature_flag__key="module.certificates"
                )
            self.assertTrue(override.enabled, slug)

    def test_inventory_is_enabled_for_both_tenants(self) -> None:
        """`inventory-purchase-to-stock.spec.ts` probes the other tenant for a 404, which a
        disabled module would answer with a 403."""
        call_command("seed_e2e_data")

        for slug in (E2E_TENANT_SLUG, E2E_OTHER_TENANT_SLUG):
            tenant = Tenant.objects.get(slug=slug)
            with tenant_context(tenant.id):
                override = TenantFeatureOverride.objects.get(
                    tenant=tenant, feature_flag__key="module.inventory"
                )
            self.assertTrue(override.enabled, slug)

    def test_reports_is_enabled_for_both_tenants_with_one_delivery(self) -> None:
        """`tenant-isolation.spec.ts` probes the other tenant for a 404, which a disabled module
        would answer with a 403."""
        call_command("seed_e2e_data")

        for slug in (E2E_TENANT_SLUG, E2E_OTHER_TENANT_SLUG):
            tenant = Tenant.objects.get(slug=slug)
            with tenant_context(tenant.id):
                override = TenantFeatureOverride.objects.get(
                    tenant=tenant, feature_flag__key="module.reports"
                )
                deliveries = list(ReportDelivery.objects.values_list("pk", flat=True))
            self.assertTrue(override.enabled, slug)
            expected = [E2E_REPORT_DELIVERY_ID] if slug == E2E_TENANT_SLUG else []
            self.assertEqual(deliveries, expected, slug)

    def test_fees_and_online_payments_are_enabled_with_ledger_accounts(self) -> None:
        """`online-payments.spec.ts` needs both flags and a fee income account to post to."""
        call_command("seed_e2e_data")
        call_command("seed_e2e_data")

        tenant = Tenant.objects.get(slug=E2E_TENANT_SLUG)
        with tenant_context(tenant.id):
            enabled = set(
                TenantFeatureOverride.objects.filter(tenant=tenant, enabled=True).values_list(
                    "feature_flag__key", flat=True
                )
            )
            income = LedgerAccount.objects.filter(code="4000", is_system=True).count()
        self.assertTrue({"module.fees_finance", "fees.online-payments"} <= enabled)
        self.assertEqual(income, 1)

    def test_a_comms_guardian_thread_routes_to_the_assigned_class_teacher(self) -> None:
        """The routing chain is seeded whole: the class teacher gets it, not the fallback role."""
        call_command("seed_e2e_data")
        call_command("seed_e2e_data")
        tenant = Tenant.objects.get(slug=E2E_TENANT_SLUG)
        teacher = User.objects.get(tenant=tenant, email=E2E_COMMS_CLASS_TEACHER_EMAIL)
        guardian = User.objects.get(tenant=tenant, email=E2E_COMMS_GUARDIAN_EMAIL)

        # `assigned`, the production default, and nothing wider.
        self.assertEqual(
            set(UserRole.objects.filter(user=teacher).values_list("scope", flat=True)),
            {RecordScope.ASSIGNED},
        )
        with tenant_context(tenant.id):
            student = Student.objects.get(admission_number=E2E_COMMS_STUDENT_ADMISSION_NUMBER)
            staff = Staff.objects.get(employee_number=E2E_COMMS_CLASS_TEACHER_EMPLOYEE_NUMBER)
            self.assertEqual(staff.user_id, teacher.id)

            link = StudentGuardian.objects.get(student=student, guardian__user_id=guardian.id)
            self.assertTrue(link.has_portal_access)
            self.assertTrue(link.receives_communications)
            self.assertEqual(
                list(Student.filter_owned_by_user(Student.objects.alive(), guardian)), [student]
            )

            staff_ids, assigned_to = route_guardian_thread(student=student, tenant_id=tenant.id)

        self.assertEqual(staff_ids, [teacher.id])
        self.assertEqual(assigned_to, teacher.id)

    def test_the_school_admin_does_not_hold_leave_request_create(self) -> None:
        """§4 grants it to `student` and `guardian` only, so the seed must not widen it."""
        self.assertNotIn("attendance.leave-request.create", E2E_SCHOOL_ADMIN_PERMISSIONS)

    def test_seeds_a_restricted_guardian_holding_a_real_guardians_keys(self) -> None:
        call_command("seed_e2e_data")
        tenant = Tenant.objects.get(slug=E2E_TENANT_SLUG)

        user = User.objects.get(tenant=tenant, email=E2E_GUARDIAN_EMAIL)
        self.assertTrue(user.check_password(E2E_ADMIN_PASSWORD))
        role = Role.objects.get(tenant=tenant, slug="guardian")
        self.assertTrue(role.is_restricted_principal)
        self.assertTrue(
            UserRole.objects.filter(user=user, role=role, scope=RecordScope.OWN).exists()
        )
        keys = set(
            RolePermission.objects.filter(role=role).values_list("permission__key", flat=True)
        )
        # Exactly what the registry gives a real `guardian`, so the portal keys arrive with it.
        self.assertEqual(keys, set(registry.keys_for_role("guardian")))
        for key in (
            "parent-portal.dashboard.view",
            NOTIFICATION_VIEW,
            "communication.notice.view",
            "communication.notice.acknowledge",
            "attendance.student-attendance.view",
            "fees.invoice.view",
            "exams.result.view",
            "timetable.timetable.view",
            "attendance.leave-request.create",
            "communication.thread.create",
        ):
            self.assertIn(key, keys)
        self.assertNotIn("attendance.leave-request.approve", keys)

    def test_staff_identities_can_read_their_own_inbox(self) -> None:
        """Every tenant role holds the inbox key; a staff role without it 403s on the bell."""
        for keys in (
            E2E_SCHOOL_ADMIN_PERMISSIONS,
            E2E_PRINCIPAL_PERMISSIONS,
            E2E_CLASS_TEACHER_PERMISSIONS,
        ):
            self.assertIn(NOTIFICATION_VIEW, keys)

    def test_portal_modules_are_enabled_on_both_tenants(self) -> None:
        call_command("seed_e2e_data")

        for slug in (E2E_TENANT_SLUG, E2E_OTHER_TENANT_SLUG):
            tenant = Tenant.objects.get(slug=slug)
            with tenant_context(tenant.id):
                enabled = set(
                    TenantFeatureOverride.objects.filter(
                        tenant=tenant,
                        enabled=True,
                        feature_flag__key__in=[
                            "module.parent_portal",
                            "module.fees_finance",
                            "module.examinations",
                            "module.library",
                        ],
                    ).values_list("feature_flag__key", flat=True)
                )
            self.assertEqual(
                enabled,
                {
                    "module.parent_portal",
                    "module.fees_finance",
                    "module.examinations",
                    "module.library",
                },
                slug,
            )

    def test_the_comms_child_has_a_record_behind_every_portal_card(self) -> None:
        """Seeded twice: every fixture converges rather than piling up."""
        call_command("seed_e2e_data")
        call_command("seed_e2e_data")
        tenant = Tenant.objects.get(slug=E2E_TENANT_SLUG)
        guardian = User.objects.get(tenant=tenant, email=E2E_COMMS_GUARDIAN_EMAIL)

        with tenant_context(tenant.id):
            student = Student.objects.get(admission_number=E2E_COMMS_STUDENT_ADMISSION_NUMBER)

            today = tenant.local_date()
            marked_today = StudentAttendance.objects.alive().get(
                student=student, attendance_date=today, period__isnull=True
            )
            self.assertEqual(marked_today.status, AttendanceStatus.PRESENT)

            (invoice,) = FeeInvoice.objects.alive().filter(student=student)
            self.assertEqual(invoice.status, InvoiceStatus.ISSUED)
            self.assertEqual(invoice.balance_due, E2E_FEE_MONTHLY_AMOUNT)

            exam = Exam.objects.alive().get(name=E2E_EXAM_NAME)
            self.assertEqual(exam.status, ExamStatus.PUBLISHED)
            result = Result.objects.alive().get(exam=exam, student=student)
            self.assertEqual(result.status, ResultStatus.PUBLISHED)
            self.assertIsNotNone(result.published_at)
            self.assertEqual(result.percentage, E2E_EXAM_THEORY_MARKS)
            self.assertEqual(result.grade_band.label, "B")
            # Approved by someone other than the processor (§4).
            self.assertNotEqual(result.approved_by, result.created_by)

            (notice,) = Notice.objects.alive().filter(title=E2E_NOTICE_TITLE)
            self.assertEqual(notice.status, NoticeStatus.PUBLISHED)
            self.assertTrue(notice.requires_acknowledgment)
            recipients = list(
                Notification.objects.filter(source_type="notice", source_id=notice.pk).values_list(
                    "user_id", flat=True
                )
            )
        self.assertEqual(recipients, [guardian.id])

    def test_the_comms_child_has_one_late_loan_per_copy_however_often_it_is_seeded(self) -> None:
        call_command("seed_e2e_data")
        call_command("seed_e2e_data")
        tenant = Tenant.objects.get(slug=E2E_TENANT_SLUG)

        with tenant_context(tenant.id):
            student = Student.objects.get(admission_number=E2E_COMMS_STUDENT_ADMISSION_NUMBER)
            loans = BookIssue.objects.filter(library_member__student=student)
            self.assertCountEqual(
                loans.values_list("book_copy__accession_no", flat=True),
                E2E_LATE_COPY_ACCESSION_NOS,
            )
            self.assertTrue(all(loan.due_on < tenant.local_date() for loan in loans))
            title = BookTitle.objects.get()
            self.assertEqual((title.total_copies, title.available_copies), (2, 0))
            policy = library_settings()
            head = FeeHead.objects.get(code=E2E_LIBRARY_FINE_HEAD_CODE)

        self.assertEqual(policy.overdue_rate_per_day, E2E_OVERDUE_RATE_PER_DAY)
        self.assertEqual(policy.fine_fee_head_id, head.pk)

    def test_a_returned_late_loan_is_fined_and_lent_again_by_the_next_seed(self) -> None:
        call_command("seed_e2e_data")
        tenant = Tenant.objects.get(slug=E2E_TENANT_SLUG)
        admin = User.objects.get(tenant=tenant, email=E2E_ADMIN_EMAIL)
        with tenant_context(tenant.id):
            loan = BookIssue.objects.order_by("book_copy__accession_no")[0]
            return_copy(issue_id=loan.pk, condition=ReturnCondition.GOOD, actor_id=admin.id)
            # Six days late at the seeded rate.
            self.assertEqual(LibraryFine.objects.get().amount, E2E_OVERDUE_RATE_PER_DAY * 6)

        call_command("seed_e2e_data")

        with tenant_context(tenant.id):
            on_copy = BookIssue.objects.filter(book_copy_id=loan.book_copy_id)
            self.assertCountEqual(
                on_copy.values_list("status", flat=True),
                [LoanStatus.RETURNED, LoanStatus.ISSUED],
            )

    def test_the_guardian_person_row_is_linked_to_the_login_and_not_duplicated(self) -> None:
        call_command("seed_e2e_data")
        call_command("seed_e2e_data")
        tenant = Tenant.objects.get(slug=E2E_TENANT_SLUG)
        user = User.objects.get(tenant=tenant, email=E2E_GUARDIAN_EMAIL)

        with tenant_context(tenant.id):
            rows = Guardian.objects.filter(user_id=user.id)
            self.assertEqual(rows.count(), 1)
            guardian = rows.get()
            self.assertEqual((guardian.first_name, guardian.last_name), E2E_GUARDIAN_NAME)
            self.assertEqual(guardian.phone, E2E_GUARDIAN_PHONE)

    def test_the_e2e_tenant_works_every_day_so_today_can_always_be_marked(self) -> None:
        call_command("seed_e2e_data")
        tenant = Tenant.objects.get(slug=E2E_TENANT_SLUG)

        with tenant_context(tenant.id):
            academic = TenantSettings.objects.get(tenant=tenant).academic

        self.assertEqual(academic["working_days"], [0, 1, 2, 3, 4, 5, 6])

    def test_seeds_baseline_school_organization_data_on_the_primary_tenant(self) -> None:
        call_command("seed_e2e_data")
        tenant = Tenant.objects.get(slug=E2E_TENANT_SLUG)

        with tenant_context(tenant.id):
            campus = Campus.objects.get(code="MAIN")
            self.assertTrue(campus.is_primary)
            self.assertTrue(campus.is_active)

            school_class = Class.objects.get(name="Grade 1")
            section = Section.objects.get(school_class=school_class, campus=campus)
            self.assertTrue(section.is_active)

            session = AcademicSession.objects.get(name="E2E Baseline")
            self.assertEqual(session.status, SessionStatus.ACTIVE)
            self.assertTrue(session.is_current)

            term = Term.objects.get(academic_session=session)
            self.assertEqual(term.start_date, session.start_date)
            self.assertEqual(term.end_date, session.end_date)

    def test_is_idempotent(self) -> None:
        call_command("seed_e2e_data")
        tenant = Tenant.objects.get(slug=E2E_TENANT_SLUG)
        user_before = User.objects.get(tenant=tenant, email=E2E_ADMIN_EMAIL)
        password_hash_before = user_before.password

        call_command("seed_e2e_data")

        self.assertEqual(Tenant.objects.filter(slug=E2E_TENANT_SLUG).count(), 1)
        user_after = User.objects.get(tenant=tenant, email=E2E_ADMIN_EMAIL)
        self.assertEqual(user_after.pk, user_before.pk)
        # A rerun must never reset an already-seeded admin's password — a locally
        # changed password would otherwise silently stop matching E2E_LIVE_ADMIN_PASSWORD.
        self.assertEqual(user_after.password, password_hash_before)

        with tenant_context(tenant.id):
            self.assertEqual(Campus.objects.filter(code="MAIN").count(), 1)
            self.assertEqual(AcademicSession.objects.filter(name="E2E Baseline").count(), 1)


class SeededTenantMixin:
    """Seeds once per test and reads a role's keys back; shared by the per-lane classes."""

    def setUp(self) -> None:
        super().setUp()
        call_command("seed_e2e_data")
        self.tenant = Tenant.objects.get(slug=E2E_TENANT_SLUG)

    def role_keys(self, slug: str) -> set[str]:
        role = Role.objects.get(tenant=self.tenant, slug=slug)
        return set(
            RolePermission.objects.filter(role=role).values_list("permission__key", flat=True)
        )

    def assert_no_wider_than(self, role: str, keys: set[str]) -> None:
        """Every seeded key is one the real role holds by default (registry)."""
        specs = {spec.key: spec for spec in registry.all()}
        wider = sorted(key for key in keys if role not in specs[key].default_roles)
        self.assertEqual(wider, [], f"{role} seed holds keys the real role does not")


class SeedE2ENoticeGateTests(SeededTenantMixin, TestCase):
    """The identities the live notice approval-gate spec signs in as."""

    def test_the_principal_can_return_a_notice_to_draft(self) -> None:
        """§4's notice approver; the live publishing spec returns a submission as it."""
        keys = {
            key for key in self.role_keys("principal") if key.startswith("communication.notice")
        }

        self.assertEqual(keys, {"communication.notice.view", "communication.notice.publish"})
        self.assert_no_wider_than("principal", keys)

    def test_the_notice_dual_identity_holds_both_halves_of_the_gate(self) -> None:
        """Only a custom role holds notice update and publish together (L57's sequence)."""
        user = User.objects.get(tenant=self.tenant, email=E2E_COMMS_NOTICE_AUTHOR_APPROVER_EMAIL)

        self.assertTrue(user.check_password(E2E_ADMIN_PASSWORD))
        self.assertTrue(
            UserRole.objects.filter(
                user=user, role__slug=E2E_NOTICE_AUTHOR_APPROVER_ROLE_SLUG
            ).exists()
        )
        self.assertLessEqual(
            {"communication.notice.update", "communication.notice.publish"},
            self.role_keys(E2E_NOTICE_AUTHOR_APPROVER_ROLE_SLUG),
        )


class SeedE2ECertificatesTests(SeededTenantMixin, TestCase):
    def test_the_principal_can_approve_a_certificate_and_not_prepare_or_issue_one(self) -> None:
        keys = {key for key in self.role_keys("principal") if key.startswith("certificates.")}

        self.assertEqual(keys, {"certificates.certificate.approve"})
        self.assert_no_wider_than("principal", keys)


class SeedE2ETransportLaneTests(SeededTenantMixin, TestCase):
    """The transport lane: the flag, a driver and a manager, and the module's own fixtures."""

    def test_transport_is_enabled_on_both_tenants(self) -> None:
        for slug in (E2E_TENANT_SLUG, E2E_OTHER_TENANT_SLUG):
            tenant = Tenant.objects.get(slug=slug)
            with self.subTest(tenant=slug), tenant_context(tenant.id):
                self.assertTrue(
                    TenantFeatureOverride.objects.get(
                        tenant=tenant, feature_flag__key="module.transport"
                    ).enabled
                )

    def test_transport_logins_hold_exactly_their_default_role_s_keys(self) -> None:
        for slug, email in (
            ("transport_staff", E2E_DRIVER_EMAIL),
            ("transport_manager", E2E_TRANSPORT_MANAGER_EMAIL),
        ):
            with self.subTest(role=slug):
                user = User.objects.get(tenant=self.tenant, email=email)
                self.assertTrue(user.check_password(E2E_ADMIN_PASSWORD))
                self.assertEqual(self.role_keys(slug), set(registry.keys_for_role(slug)))
                # `all`, as in production: the module narrows a driver to their own routes.
                self.assertEqual(
                    list(UserRole.objects.filter(user=user).values_list("scope", flat=True)),
                    [RecordScope.ALL],
                )
        self.assertNotIn("transport.route.update", self.role_keys("transport_staff"))

    def test_the_driver_login_has_a_route_to_drive(self) -> None:
        driver = User.objects.get(tenant=self.tenant, email=E2E_DRIVER_EMAIL)

        with tenant_context(self.tenant.id):
            self.assertEqual(Route.objects.filter(driver__staff__user_id=driver.pk).count(), 1)


class SeedE2EExaminationsTests(SeededTenantMixin, TestCase):
    """The examinations lane: the flag, two identities, a teacher's Staff row, a scale."""

    def test_examinations_is_enabled_on_both_tenants(self) -> None:
        for slug in (E2E_TENANT_SLUG, E2E_OTHER_TENANT_SLUG):
            tenant = Tenant.objects.get(slug=slug)
            with self.subTest(tenant=slug), tenant_context(tenant.id):
                override = TenantFeatureOverride.objects.get(
                    tenant=tenant, feature_flag__key="module.examinations"
                )
                self.assertTrue(override.enabled)

    def test_finance_logins_hold_exactly_their_default_role_s_keys(self) -> None:
        for slug, emails in (
            ("accountant", (E2E_ACCOUNTANT_EMAIL, E2E_ACCOUNTANT_APPROVER_EMAIL)),
            ("finance_staff", (E2E_FINANCE_STAFF_EMAIL,)),
            ("school_owner", (E2E_FINANCE_OWNER_EMAIL,)),
        ):
            keys = self.role_keys(slug)
            self.assertEqual(keys, set(registry.keys_for_role(slug)))
            self.assertTrue(any(key.startswith("fees.") for key in keys))
            for email in emails:
                with self.subTest(email=email):
                    user = User.objects.get(tenant=self.tenant, email=email)
                    self.assertTrue(user.check_password(E2E_ADMIN_PASSWORD))
                    self.assertTrue(UserRole.objects.filter(user=user, role__slug=slug).exists())
        self.assertEqual(
            UserRole.objects.filter(
                user__email__in=(E2E_ACCOUNTANT_EMAIL, E2E_ACCOUNTANT_APPROVER_EMAIL),
                role__tenant=self.tenant,
                role__slug="accountant",
            )
            .values("role")
            .distinct()
            .count(),
            1,
        )

    def test_the_finance_owner_may_approve_a_purchase_order(self) -> None:
        """The second person `inventory-purchase-to-stock.spec.ts` needs: an order's author may
        not approve it."""
        user = User.objects.get(tenant=self.tenant, email=E2E_FINANCE_OWNER_EMAIL)
        role = UserRole.objects.get(user=user).role
        self.assertIn("inventory.purchase-order.approve", self.role_keys(role.slug))

    def test_the_fees_fixtures_are_seeded_and_the_module_is_enabled(self) -> None:
        with tenant_context(self.tenant.id):
            self.assertTrue(
                TenantFeatureOverride.objects.get(
                    tenant=self.tenant, feature_flag__key="module.fees_finance"
                ).enabled
            )
            self.assertTrue(FeeHead.objects.filter(code=E2E_FINANCE_FEE_HEAD_CODE).exists())
            self.assertEqual(
                FeeStructure.objects.get(name=E2E_FINANCE_DRAFT_STRUCTURE_NAME).status,
                FeeStructureStatus.DRAFT,
            )

    def test_exam_staff_holds_its_role_s_exams_keys_and_its_picker_reads(self) -> None:
        user = User.objects.get(tenant=self.tenant, email=E2E_EXAM_STAFF_EMAIL)
        role = Role.objects.get(tenant=self.tenant, slug="exam_staff")
        keys = self.role_keys("exam_staff")

        self.assertTrue(user.check_password(E2E_ADMIN_PASSWORD))
        self.assertEqual(keys, set(e2e_exam_staff_permissions()))
        self.assertIn("exams.exam.create", keys)
        self.assertIn("timetable.timetable.view", keys)
        self.assertIn("platform.file.view", keys)
        self.assert_no_wider_than("exam_staff", keys)
        self.assertEqual(
            list(UserRole.objects.filter(user=user, role=role).values_list("scope", flat=True)),
            [RecordScope.ALL],
        )

    def test_the_teacher_holds_exactly_its_role_s_exams_keys_assigned_scoped(self) -> None:
        user = User.objects.get(tenant=self.tenant, email=E2E_TEACHER_EMAIL)
        role = Role.objects.get(tenant=self.tenant, slug="teacher")
        keys = self.role_keys("teacher")

        expected = {
            spec.key for spec in registry.for_module("exams") if "teacher" in spec.default_roles
        }
        self.assertEqual(keys, expected)
        self.assertEqual(set(e2e_teacher_permissions()), expected)
        self.assertIn("exams.exam.view", keys)
        self.assertEqual(
            list(UserRole.objects.filter(user=user, role=role).values_list("scope", flat=True)),
            [RecordScope.ASSIGNED],
        )

    def test_the_principal_holds_the_results_approver_s_exams_keys(self) -> None:
        """The approver half of the results journey: approve, publish and principal
        remarks, never processing or generation, and nothing the real role lacks."""
        keys = {key for key in self.role_keys("principal") if key.startswith("exams.")}

        self.assertEqual(
            keys,
            {
                "exams.exam.view",
                "exams.schedule.view",
                "exams.marks.view",
                "exams.result.view",
                "exams.result.approve",
                "exams.result.publish",
                "exams.report-card.view",
                "exams.report-card.publish",
            },
        )
        self.assert_no_wider_than("principal", keys)

    def test_the_teacher_login_has_an_active_teaching_staff_row(self) -> None:
        user = User.objects.get(tenant=self.tenant, email=E2E_TEACHER_EMAIL)

        with tenant_context(self.tenant.id):
            staff = Staff.objects.alive().get(user_id=user.id)
            self.assertEqual(staff.staff_type, StaffType.TEACHING)
            self.assertEqual(staff.employment_status, EmploymentStatus.ACTIVE)

    def test_seeds_one_complete_default_scale(self) -> None:
        with tenant_context(self.tenant.id):
            scale = GradingScale.objects.alive().get(is_default=True)
            self.assertEqual(scale.name, "E2E Percentage")
            assert_scale_usable(scale)

    def test_the_examinations_lane_is_idempotent(self) -> None:
        call_command("seed_e2e_data")

        teacher = User.objects.get(tenant=self.tenant, email=E2E_TEACHER_EMAIL)
        exam_staff = User.objects.get(tenant=self.tenant, email=E2E_EXAM_STAFF_EMAIL)
        self.assertEqual(UserRole.objects.filter(user=teacher).count(), 1)
        self.assertEqual(UserRole.objects.filter(user=exam_staff).count(), 1)
        self.assertEqual(self.role_keys("teacher"), set(e2e_teacher_permissions()))
        self.assertEqual(self.role_keys("exam_staff"), set(e2e_exam_staff_permissions()))
        with tenant_context(self.tenant.id):
            self.assertEqual(Staff.objects.alive().filter(user_id=teacher.id).count(), 1)
            scales = GradingScale.objects.alive().filter(name="E2E Percentage")
            self.assertEqual(scales.count(), 1)
            bands = GradeBand.objects.alive().filter(grading_scale=scales.get())
            self.assertEqual(bands.count(), 5)
