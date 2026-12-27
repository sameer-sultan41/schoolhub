"""Saved reports: whose they are, who else sees them, and whose rows they show."""

from __future__ import annotations

import datetime
import json
from typing import Any
from unittest import mock

from django.utils import timezone

from apps.reporting_analytics.models import SavedReport
from apps.reporting_analytics.saved_reports.viewset import SavedReportViewSet
from apps.reporting_analytics.tests.base import RUN, SAVED, SAVED_KEYS, ReportingTestCase
from apps.reporting_analytics.tests.factories import RecordingBuilder
from apps.school_organization.models import Campus
from apps.school_organization.tests.factories import CampusFactory, TenantFactory, grant
from core.audit.models import AuditLog
from core.rbac.models import RecordScope, Role
from core.reports.tests.support import VIEW_KEY, fake_report, only_reports
from core.reports.types import Column, FilterSpec, ReportContext, ReportRows
from core.tenancy.context import tenant_context
from core.tenancy.tests.clock import school_clock

VIEWER_KEYS = (RUN, VIEW_KEY, *SAVED_KEYS)
CAMPUS_FILTER = FilterSpec("campus", "reference", options="campus")
TENANT_WIDE = {"visibility": "tenant"}


def _who_asks(context: ReportContext) -> ReportRows:
    return ReportRows(rows=[{"name": str(context.user.pk)}])


class SavedReportTestCase(ReportingTestCase):
    def setUp(self) -> None:
        super().setUp()
        grant(self.user, *SAVED_KEYS)

    def listed(self, client=None, query: str = "") -> list[str]:
        response = (client or self.client).get(f"{SAVED}{query}")
        self.assertEqual(response.status_code, 200, response.content)
        return [row["name"] for row in response.json()["data"]]

    def change(self, report: dict[str, Any], client=None, **body: Any):
        return (client or self.client).patch(f"{SAVED}/{report['id']}", body, format="json")

    def act(self, report: dict[str, Any], action: str, client=None, **body: Any):
        return (client or self.client).post(f"{SAVED}/{report['id']}:{action}", body, format="json")


class SavingTests(SavedReportTestCase):
    def test_a_named_period_is_kept_as_a_name(self) -> None:
        builder = RecordingBuilder()
        self.register(period="range", build=builder)
        report = self.save_report(config={"period": {"name": "last_month"}})
        self.assertEqual(
            report["config"], {"filters": {}, "period": {"name": "last_month"}, "compare": None}
        )

        for month, start in ((5, datetime.date(2026, 4, 1)), (6, datetime.date(2026, 5, 1))):
            with school_clock(self.tenant, datetime.datetime(2026, month, 10, 12, 0)):
                self.assertEqual(self.act(report, "run").status_code, 200)
            self.assertEqual(builder.contexts[-1].filters["start_date"], start)

    def test_saved_config_with_unknown_filter_is_refused(self) -> None:
        builder = RecordingBuilder()
        with only_reports(fake_report(filters=(FilterSpec("since", "date"),), build=builder)):
            report = self.save_report(config={"filters": {"since": "2026-01-01"}})
            refused = self.client.post(
                SAVED,
                {"name": "B", "report_key": "library.fake", "config": {"filters": {"x": "1"}}},
                format="json",
            )
            self.assert_refused(refused, "filters.x")

        # The report has lost the filter since.
        with only_reports(fake_report(build=builder)):
            self.assert_refused(self.act(report, "run"), "filters.since")
        self.assertEqual(builder.contexts, [])

    def test_saved_config_with_deleted_exam_is_refused(self) -> None:
        # A deleted campus: every reference filter is looked up again the same way.
        with tenant_context(self.tenant.id):
            campus = CampusFactory(tenant=self.tenant)
        builder = RecordingBuilder()
        self.register(filters=(CAMPUS_FILTER,), build=builder)
        report = self.save_report(config={"filters": {"campus": str(campus.pk)}})
        self.assertEqual(self.act(report, "run").status_code, 200)

        with tenant_context(self.tenant.id):
            Campus.objects.filter(pk=campus.pk).update(deleted_at=timezone.now())
        self.assert_refused(self.act(report, "run"), "filters.campus")
        self.assertEqual(len(builder.contexts), 1)

    def test_name_unique_per_owner(self) -> None:
        self.register()
        first = self.save_report(name="Month end")
        _, colleague = self.staff(*VIEWER_KEYS)
        self.save_report(colleague, name="Month end")

        body = {"name": " Month  end ", "report_key": "library.fake", "config": {}}
        again = self.client.post(SAVED, body, format="json")
        self.assertEqual(again.status_code, 400, again.content)
        self.assertEqual(again.json()["error"]["details"][0]["field"], "name")

        # A deleted report frees its name.
        self.assertEqual(self.client.delete(f"{SAVED}/{first['id']}").status_code, 204)
        self.save_report(name="Month end")

    def test_a_report_you_cannot_run_cannot_be_saved(self) -> None:
        self.register(view_key="library.fine-report.view")
        body = {"name": "A", "report_key": "library.fake", "config": {}}
        self.assertEqual(self.client.post(SAVED, body, format="json").status_code, 403)
        body["report_key"] = "library.nothing"
        self.assert_refused(self.client.post(SAVED, body, format="json"), "report_key")

    def test_changes_are_audited(self) -> None:
        self.register(filters=(FilterSpec("since", "date"),))
        report = self.save_report(name="Fees of Ayesha")
        copied = self.act(report, "copy").json()["data"]
        renamed = self.change(report, name="Ayesha", config={"filters": {"since": "2026-01-01"}})
        self.assertEqual(renamed.json()["data"]["name"], "Ayesha")
        self.client.delete(f"{SAVED}/{report['id']}")

        rows = AuditLog.objects.filter(resource_id=report["id"])
        self.assertEqual(set(rows.values_list("action", flat=True)), {"create", "update", "delete"})
        self.assertEqual(rows.get(action="update").after["changed_fields"], ["name", "config"])
        rows = AuditLog.objects.filter(resource_id__in=[report["id"], copied["id"]])
        written = json.dumps(list(rows.values_list("before", "after")))
        self.assertIn(f'"copied_from": "{report["id"]}"', written)
        for private in ("Ayesha", "Test Staff", "2026-01-01"):
            self.assertNotIn(private, written)

    def test_the_audited_state_is_the_one_read_under_the_lock(self) -> None:
        self.register()
        report = self.save_report()
        with tenant_context(self.tenant.id):
            stale = SavedReport.objects.get(pk=report["id"])
        self.change(report, **TENANT_WIDE)

        # A request that read the row before it was shared.
        with mock.patch.object(SavedReportViewSet, "get_object", return_value=stale):
            self.assertEqual(self.change(report, name="Renamed").status_code, 200)

        entry = AuditLog.objects.get(resource_id=report["id"], after__changed_fields=["name"])
        self.assertEqual(entry.before["visibility"], "tenant")


class SharingTests(SavedReportTestCase):
    def test_shared_report_runs_with_viewers_rows_not_owners(self) -> None:
        self.register(build=_who_asks)
        report = self.save_report(**TENANT_WIDE)
        viewer, client = self.staff(*VIEWER_KEYS)

        rows = self.act(report, "run", client).json()["data"]["rows"]

        self.assertEqual(rows, [{"name": str(viewer.pk)}])

    def test_shared_report_hidden_from_viewer_without_source_key(self) -> None:
        self.register()
        report = self.save_report(name="Shared", **TENANT_WIDE)
        _, allowed = self.staff(*VIEWER_KEYS)
        _, without_source = self.staff(RUN, *SAVED_KEYS)

        self.assertEqual(self.listed(allowed), ["Shared"])
        self.assertEqual(self.listed(without_source), [])
        self.assertEqual(without_source.get(f"{SAVED}/{report['id']}").status_code, 403)

    def test_viewer_who_loses_key_gets_403_on_run(self) -> None:
        self.register()
        report = self.save_report(**TENANT_WIDE)
        viewer, client = self.staff(*VIEWER_KEYS)
        self.assertEqual(self.act(report, "run", client).status_code, 200)

        self.lose_all_keys(viewer)
        grant(viewer, RUN, *SAVED_KEYS)

        self.assertEqual(self.act(report, "run", client).status_code, 403)

    def test_cannot_share_without_source_key(self) -> None:
        self.register()
        report = self.save_report()
        self.lose_all_keys(self.user)
        grant(self.user, RUN, *SAVED_KEYS)

        self.assertEqual(self.change(report, **TENANT_WIDE).status_code, 403)
        # Renaming shows nobody anything, so it stays possible.
        self.assertEqual(self.change(report, name="Other").status_code, 200)
        with tenant_context(self.tenant.id):
            self.assertEqual(SavedReport.objects.get().visibility, "private")

    def test_an_owner_who_lost_the_key_can_stop_sharing(self) -> None:
        self.register()
        report = self.save_report(**TENANT_WIDE)
        self.lose_all_keys(self.user)
        grant(self.user, RUN, *SAVED_KEYS)

        response = self.change(report, visibility="private")

        self.assertEqual(response.json()["data"]["visibility"], "private")

    def test_role_shared_visible_only_to_that_role(self) -> None:
        self.register()
        member, member_client = self.staff(*VIEWER_KEYS)
        role = grant(member, "library.book.view")
        _, other_client = self.staff(*VIEWER_KEYS)
        report = self.save_report(name="R", visibility="role", shared_role_id=str(role.pk))

        self.assertEqual(self.listed(member_client), ["R"])
        self.assertEqual(self.listed(other_client), [])
        self.assertEqual(self.act(report, "run", other_client).status_code, 404)

        # The role is taken away.
        member.user_roles.filter(role=role).update(deleted_at=timezone.now())
        self.assertEqual(self.listed(member_client), [])

    def test_sharing_with_everyone_after_a_role_forgets_the_role(self) -> None:
        self.register()
        role = grant(self.user, "library.book.view")
        report = self.save_report(visibility="role", shared_role_id=str(role.pk))

        data = self.change(report, **TENANT_WIDE).json()["data"]

        self.assertEqual((data["visibility"], data["shared_role_id"]), ("tenant", None))
        self.assert_refused(self.change(report, visibility="role"), "shared_role_id")

    def test_private_report_is_404_to_others(self) -> None:
        self.register()
        report = self.save_report()
        # The widest role of the module does not open it either.
        _, client = self.staff(*VIEWER_KEYS, "reports.report-schedule.oversee")

        self.assertEqual(self.listed(client), [])
        for name, response in {
            "read": client.get(f"{SAVED}/{report['id']}"),
            "change": self.change(report, client, name="x"),
            "delete": client.delete(f"{SAVED}/{report['id']}"),
            "run": self.act(report, "run", client),
            "copy": self.act(report, "copy", client),
        }.items():
            with self.subTest(name):
                self.assertEqual(response.status_code, 404)

    def test_only_the_owner_changes_a_shared_report(self) -> None:
        self.register()
        report = self.save_report(**TENANT_WIDE)
        _, client = self.staff(*VIEWER_KEYS)

        self.assertFalse(client.get(f"{SAVED}/{report['id']}").json()["data"]["is_own"])
        self.assertEqual(self.change(report, client, name="x").status_code, 404)
        self.assertEqual(client.delete(f"{SAVED}/{report['id']}").status_code, 404)

    def test_shared_report_with_a_campus_the_viewer_cannot_reach_is_refused(self) -> None:
        with tenant_context(self.tenant.id):
            north = CampusFactory(tenant=self.tenant)
            south = CampusFactory(tenant=self.tenant)
        builder = RecordingBuilder()
        self.register(filters=(CAMPUS_FILTER,), build=builder)
        report = self.save_report(config={"filters": {"campus": str(north.pk)}}, **TENANT_WIDE)
        _, client = self.staff(*VIEWER_KEYS, scope=RecordScope.CAMPUS, scope_ref=south.pk)

        self.assert_refused(self.act(report, "run", client), "filters.campus")
        self.assert_refused(self.act(report, "copy", client), "filters.campus")
        self.assertEqual(builder.contexts, [])

    def test_an_assigned_scope_still_reaches_your_own_reports(self) -> None:
        self.register()
        _, client = self.staff(*VIEWER_KEYS, scope=RecordScope.ASSIGNED)
        self.save_report(client, name="Teacher's")
        self.assertEqual(self.listed(client), ["Teacher's"])

    def test_cannot_share_with_another_schools_role(self) -> None:
        self.register()
        other = TenantFactory()
        roles = {
            "other school": Role.objects.create(tenant=other, slug="theirs", name="Theirs"),
            "platform": Role.objects.create(slug="ops-test", name="Ops", is_platform=True),
            "guardian": Role.objects.create(
                tenant=self.tenant, slug="family", name="Family", is_restricted_principal=True
            ),
            "deleted": Role.objects.create(
                tenant=self.tenant,
                slug="gone",
                name="Gone",
                deleted_at=timezone.now(),
            ),
        }
        body = {"name": "A", "report_key": "library.fake", "config": {}, "visibility": "role"}
        for kind, role in roles.items():
            with self.subTest(kind):
                sent = body | {"shared_role_id": str(role.pk)}
                self.assert_refused(self.client.post(SAVED, sent, format="json"), "shared_role_id")
        offered = self.client.get(f"{SAVED}/role-options").json()["data"]
        self.assertTrue(offered)
        self.assertFalse({row["id"] for row in offered} & {str(r.pk) for r in roles.values()})

    def test_mine_leaves_out_shared_reports(self) -> None:
        self.register()
        self.save_report(name="Mine")
        _, client = self.staff(*VIEWER_KEYS)
        self.save_report(client, name="Theirs", **TENANT_WIDE)

        self.assertEqual(self.listed(), ["Mine", "Theirs"])
        self.assertEqual(self.listed(query="?mine=true"), ["Mine"])
        self.assertEqual(self.listed(query="?mine=false"), ["Theirs"])


class CopyTests(SavedReportTestCase):
    def test_a_copy_is_private_and_the_viewers_own(self) -> None:
        self.register(filters=(FilterSpec("since", "date"),), columns=(Column("name", "text"),))
        config = {"filters": {"since": "2026-01-01"}}
        report = self.save_report(name="Shared", config=config, **TENANT_WIDE)
        _, client = self.staff(*VIEWER_KEYS)

        names = []
        for _ in range(2):
            response = self.act(report, "copy", client)
            self.assertEqual(response.status_code, 201, response.content)
            data = response.json()["data"]
            names.append(data["name"])
            self.assertEqual((data["visibility"], data["is_own"]), ("private", True))
            self.assertEqual(data["config"], report["config"])

        self.assertEqual(names, ["Shared", "Shared (2)"])

    def test_every_action_needs_its_own_key(self) -> None:
        self.register()
        report = self.save_report(**TENANT_WIDE)
        _, reader = self.staff(RUN, VIEW_KEY, "reports.saved-report.view")
        _, runner = self.staff(RUN, VIEW_KEY)

        self.assertEqual(self.act(report, "run", reader).status_code, 200)
        self.assertEqual(self.act(report, "copy", reader).status_code, 403)
        self.assertEqual(self.change(report, reader, name="x").status_code, 403)
        self.assertEqual(reader.delete(f"{SAVED}/{report['id']}").status_code, 403)
        # Running it also needs the key that reads it.
        self.assertEqual(self.act(report, "run", runner).status_code, 404)
