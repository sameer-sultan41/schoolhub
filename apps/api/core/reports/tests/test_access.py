"""`assert_can_run` and `runnable`: the one check every use of a report goes through."""

from __future__ import annotations

from typing import Any

from django.test import TestCase
from rest_framework.exceptions import PermissionDenied

from apps.fees_finance.tests.factories import disable_feature, enable_feature
from apps.school_organization.tests.factories import TenantFactory, UserFactory, grant
from core.api.exceptions import ModuleDisabled
from core.rbac.models import User
from core.reports.access import assert_can_run, runnable
from core.reports.tests.support import (
    ALSO_KEY,
    SOURCE_EXPORT_KEY,
    SOURCE_FEATURE,
    VIEW_KEY,
    fake_report,
    only_reports,
)
from core.reports.types import Mode
from core.tenancy.context import tenant_context

RUN = "reports.report.run"
EXPORT = "reports.report.export"
# Written out rather than read from `required_keys`, which is what is under test.
NEEDED: dict[Mode, set[str]] = {
    "view": {RUN, VIEW_KEY, ALSO_KEY},
    "export": {EXPORT, VIEW_KEY, SOURCE_EXPORT_KEY, ALSO_KEY},
}
ALL_KEYS = NEEDED["view"] | NEEDED["export"]


class ReportAccessTests(TestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        enable_feature(self.tenant, "module.reports")
        enable_feature(self.tenant, SOURCE_FEATURE)
        self.definition = fake_report(also_keys=(ALSO_KEY,))
        self.enterContext(only_reports(self.definition))

    def _user(self, *keys: str, restricted: bool = False, **fields: Any) -> User:
        user = UserFactory(tenant=self.tenant, **fields)
        grant(user, *keys, is_restricted_principal=restricted)
        return user

    def _check(self, user: User, mode: Mode = "view") -> None:
        with tenant_context(self.tenant.id):
            assert_can_run(
                user=user, tenant_id=self.tenant.pk, definition=self.definition, mode=mode
            )

    def _runnable(self, user: User) -> list[str]:
        with tenant_context(self.tenant.id):
            return [item.key for item in runnable(user, self.tenant.pk)]

    def test_exactly_the_needed_keys_are_enough(self) -> None:
        for mode, keys in NEEDED.items():
            with self.subTest(mode):
                self._check(self._user(*keys), mode)

    def test_missing_any_source_key_is_refused(self) -> None:
        for mode, keys in NEEDED.items():
            for missing in keys - {RUN, EXPORT}:
                with self.subTest(mode=mode, missing=missing):
                    user = self._user(*(ALL_KEYS - {missing}))
                    with self.assertRaises(PermissionDenied):
                        self._check(user, mode)

    def test_reports_key_alone_grants_nothing(self) -> None:
        user = self._user(RUN, EXPORT)

        for mode in NEEDED:
            with self.subTest(mode), self.assertRaises(PermissionDenied):
                self._check(user, mode)
        self.assertEqual(self._runnable(user), [])

    def test_source_key_alone_grants_nothing(self) -> None:
        user = self._user(VIEW_KEY, SOURCE_EXPORT_KEY, ALSO_KEY)

        for mode in NEEDED:
            with self.subTest(mode), self.assertRaises(PermissionDenied):
                self._check(user, mode)
        self.assertEqual(self._runnable(user), [])

    def test_run_key_does_not_export(self) -> None:
        with self.assertRaises(PermissionDenied):
            self._check(self._user(*(ALL_KEYS - {EXPORT})), "export")

    def test_module_off_hides_report_and_refuses_direct_run(self) -> None:
        user = self._user(*ALL_KEYS)
        self.assertEqual(self._runnable(user), [self.definition.key])

        for feature in (SOURCE_FEATURE, "module.reports"):
            with self.subTest(feature):
                disable_feature(self.tenant, feature)
                with self.assertRaises(ModuleDisabled):
                    self._check(user)
                self.assertEqual(self._runnable(user), [])
                enable_feature(self.tenant, feature)

    def test_student_with_result_key_is_refused(self) -> None:
        user = self._user(*ALL_KEYS, restricted=True)

        with self.assertRaises(PermissionDenied):
            self._check(user)
        self.assertEqual(self._runnable(user), [])

    def test_inactive_user_is_refused(self) -> None:
        user = self._user(*ALL_KEYS, is_active=False)

        with self.assertRaises(PermissionDenied):
            self._check(user)
        self.assertEqual(self._runnable(user), [])

    def test_user_of_another_school_is_refused(self) -> None:
        stranger = UserFactory()
        grant(stranger, *ALL_KEYS)

        with self.assertRaises(PermissionDenied):
            self._check(stranger)
        self.assertEqual(self._runnable(stranger), [])
