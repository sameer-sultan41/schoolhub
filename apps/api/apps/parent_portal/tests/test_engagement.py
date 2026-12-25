"""The parent-engagement report (module doc §13)."""

from __future__ import annotations

import datetime
from decimal import Decimal

from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.communication.models import AudienceType
from apps.communication.notices.services.publish import publish_notice
from apps.communication.notices.services.submit import submit_notice
from apps.communication.tests.factories import NoticeFactory
from apps.parent_portal.engagement import parent_engagement
from apps.parent_portal.tests.base import ParentPortalTestCase
from apps.school_organization.tests.factories import (
    CampusFactory,
    ClassFactory,
    SectionFactory,
    TenantFactory,
    UserFactory,
    authenticate,
    grant,
)
from apps.student_management.tests.factories import (
    GuardianFactory,
    StudentEnrollmentFactory,
    StudentFactory,
    StudentGuardianFactory,
    enable_feature,
)
from core.notifications.models import Notification
from core.rbac.models import RecordScope, User
from core.reports.registry import registry
from core.tenancy.context import tenant_context

VIEW = "reports.parent-engagement.view"
RUN_URL = "/api/v1/reports/engagement.parent-engagement:run"


class EngagementTests(ParentPortalTestCase):
    """The base class's Grade 8 (one guardian of two children), and Grade 9 on another campus."""

    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.tenant.id):
            self.there = CampusFactory(tenant=self.tenant)
            self.upper_class = ClassFactory(tenant=self.tenant, name="Grade 9", level=9)
            self.section_there = SectionFactory(
                tenant=self.tenant, school_class=self.upper_class, campus=self.there
            )
        self.upper_student = self.new_upper_student()
        self.reader = self.new_reader()
        # The base class pins the school's date; notices are published at the real time.
        self.today = timezone.now().date()

    def new_upper_student(self):
        with tenant_context(self.tenant.id):
            student = StudentFactory(tenant=self.tenant, campus=self.there)
            StudentEnrollmentFactory(
                tenant=self.tenant,
                student=student,
                academic_session=self.session,
                school_class=self.upper_class,
                section=self.section_there,
            )
        return student

    def new_reader(self, **scope) -> User:
        user = UserFactory(tenant=self.tenant)
        grant(user, VIEW, **scope)
        return user

    def rows(self, user: User | None = None, **filters) -> dict[str, dict]:
        """The report's rows by class, over the last week."""
        week = datetime.timedelta(days=7)
        with tenant_context(self.tenant.id):
            found = parent_engagement(
                user=user or self.reader,
                permission=VIEW,
                tenant=self.tenant,
                start_date=self.today - week,
                end_date=self.today + datetime.timedelta(days=1),
                **filters,
            )
        return {row["class_name"]: row for row in found}

    def column(self, name: str, **filters) -> dict[str, object]:
        return {class_name: row[name] for class_name, row in self.rows(**filters).items()}

    def signed_in(self, user: User, *, days_ago: int) -> None:
        at = timezone.now() - datetime.timedelta(days=days_ago)
        User.objects.filter(pk=user.pk).update(last_login=at)

    def publish_to(self, *users: User):
        """Submit and publish a notice through the module's own services."""
        author, approver = UserFactory(tenant=self.tenant), UserFactory(tenant=self.tenant)
        with tenant_context(self.tenant.id):
            notice = NoticeFactory(
                tenant=self.tenant,
                created_by=author.pk,
                audience_type=AudienceType.CUSTOM,
                audience_filter={"user_ids": [str(user.pk) for user in users]},
            )
            submit_notice(notice, actor_id=author.pk)
            return publish_notice(notice, actor_id=approver.pk)

    def received(self, notice, *users: User):
        return Notification.objects.filter(
            source_id=notice.pk, user_id__in=[user.pk for user in users]
        )

    def test_guardian_of_two_classes_counts_once_in_each(self) -> None:
        self.link(self.guardian_user, self.upper_student)

        self.assertEqual(self.column("guardians_with_access"), {"Grade 8": 1, "Grade 9": 1})

    def test_guardian_without_access_not_counted(self) -> None:
        self.make_guardian(self.students[2], has_portal_access=False)

        self.assertEqual(self.column("guardians_with_access"), {"Grade 8": 1, "Grade 9": 0})

    def test_a_guardian_who_was_never_invited_counts_as_having_access(self) -> None:
        with tenant_context(self.tenant.id):
            StudentGuardianFactory(
                tenant=self.tenant,
                student=self.upper_student,
                guardian=GuardianFactory(tenant=self.tenant),
                has_portal_access=True,
            )

        row = self.rows()["Grade 9"]
        self.assertEqual((row["guardians_with_access"], row["signed_in_since_recorded"]), (1, 0))

    def test_sign_ins_ever_and_in_the_last_30_days(self) -> None:
        self.signed_in(self.guardian_user, days_ago=29)
        self.signed_in(self.make_guardian(self.students[2]), days_ago=31)
        self.make_guardian(self.students[2])

        row = self.rows()["Grade 8"]

        self.assertEqual(
            (
                row["guardians_with_access"],
                row["signed_in_since_recorded"],
                row["signed_in_last_30_days"],
            ),
            (3, 2, 1),
        )

    def test_read_rate_matches_seeded_reads(self) -> None:
        other = self.make_guardian(self.students[2])
        staff = UserFactory(tenant=self.tenant)
        now = timezone.now()
        notices = [self.publish_to(self.guardian_user, other, staff) for _ in range(3)]
        with tenant_context(self.tenant.id):
            self.received(notices[0], self.guardian_user, other, staff).update(read_at=now)
            # Before the period, so its read does not count.
            self.received(notices[2], self.guardian_user, other).update(
                read_at=now, created_at=now - datetime.timedelta(days=20)
            )
            self.received(notices[1], other).update(read_at=now)

        rows = self.rows()

        self.assertEqual(
            [rows["Grade 8"][name] for name in ("notices_sent", "notices_read", "read_rate")],
            [4, 3, Decimal("75.0")],
        )
        self.assertEqual(
            [rows["Grade 9"][name] for name in ("notices_sent", "notices_read", "read_rate")],
            [0, 0, None],
        )

    def test_campus_scope_limits_classes(self) -> None:
        there = self.new_reader(scope=RecordScope.CAMPUS, scope_ref=self.there.pk)

        self.assertEqual(list(self.rows()), ["Grade 8", "Grade 9"])
        self.assertEqual(list(self.rows(there)), ["Grade 9"])
        self.assertEqual(self.rows(UserFactory(tenant=self.tenant)), {})

    def test_campus_and_class_filters_narrow_the_rows(self) -> None:
        self.assertEqual(list(self.rows(campus_id=self.there.pk)), ["Grade 9"])
        self.assertEqual(list(self.rows(class_id=self.school_class.pk)), ["Grade 8"])
        self.assertEqual(list(self.rows(limit=1)), ["Grade 8"])

    def test_another_school_sees_none_of_it(self) -> None:
        other = TenantFactory()
        stranger = UserFactory(tenant=other)
        grant(stranger, VIEW)

        with tenant_context(other.id):
            rows = parent_engagement(
                user=stranger,
                permission=VIEW,
                tenant=other,
                start_date=self.today,
                end_date=self.today,
            )

        self.assertEqual(rows, [])

    def test_constant_number_of_queries(self) -> None:
        self.rows()  # fills the caches of the person's keys
        with CaptureQueriesContext(connection) as few:
            self.rows()
        with tenant_context(self.tenant.id):
            for level in (10, 11):
                school_class = ClassFactory(tenant=self.tenant, name=f"Grade {level}", level=level)
                section = SectionFactory(
                    tenant=self.tenant, school_class=school_class, campus=self.there
                )
                student = StudentFactory(tenant=self.tenant, campus=self.there)
                StudentEnrollmentFactory(
                    tenant=self.tenant,
                    student=student,
                    academic_session=self.session,
                    school_class=school_class,
                    section=section,
                )
                self.link(self.guardian_user, student)
        with CaptureQueriesContext(connection) as many:
            self.assertEqual(len(self.rows()), 4)

        self.assertEqual(len(many), len(few))

    def test_it_runs_from_the_catalog_with_its_declared_columns(self) -> None:
        for feature in ("module.reports", "module.students"):
            enable_feature(self.tenant, feature)
        grant(self.reader, "reports.report.run")
        authenticate(self.client, self.reader)

        response = self.client.post(
            RUN_URL,
            {"period": {"name": "last_30_days"}, "filters": {"campus": str(self.there.pk)}},
            format="json",
        )

        self.assertEqual(response.status_code, 200, response.content)
        (row,) = response.json()["data"]["rows"]
        self.assertEqual(row["class_name"], "Grade 9")
        definition = registry.get("engagement.parent-engagement")
        self.assertEqual(set(row), {column.key for column in definition.columns})
