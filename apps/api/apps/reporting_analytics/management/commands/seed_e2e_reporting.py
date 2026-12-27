"""Seed the live lane's scheduled report: one delivery to the e2e school's admin.

Run by `seed_e2e_data`, after it has seeded the admin and turned `module.reports` on. A command of
this app because `core` imports no app (ADR-0013).

A delivery exists only after the scheduler has sent a report, which no spec can wait for. Its id is
fixed because a recipient reaches it from their notice: no endpoint lists deliveries. The schedule
stays paused, so the scheduler never sends it.

Idempotent: each row is found by its natural key, and the delivery by its id.
"""

from __future__ import annotations

import datetime
import uuid

from django.core.management.base import BaseCommand
from django.db import transaction

from apps.reporting_analytics.models import (
    ReportDelivery,
    ReportDeliveryStatus,
    ReportSchedule,
    ReportScheduleRun,
    SavedReport,
    ScheduleFrequency,
    SchedulePausedReason,
    ScheduleRunStatus,
)
from core.rbac.management.commands.seed_e2e_data import E2E_ADMIN_EMAIL, E2E_TENANT_SLUG
from core.rbac.models import User
from core.tenancy.context import tenant_context
from core.tenancy.models import Tenant

# Mirrored in e2e/src/lib/seed-constants.ts.
E2E_REPORT_DELIVERY_ID = uuid.UUID("5e2e0000-0000-4000-8000-000000000001")
E2E_REPORT_NAME = "E2E Monthly Collection"
E2E_REPORT_KEY = "fees.collection-by-method"
E2E_REPORT_DUE = datetime.datetime(2026, 9, 1, 2, 30, tzinfo=datetime.UTC)
E2E_REPORT_PERIOD = {"name": "custom", "start_date": "2026-08-01", "end_date": "2026-08-31"}


class Command(BaseCommand):
    help = "Seed a paused report schedule and one delivery to the e2e admin. Run by seed_e2e_data."

    @transaction.atomic
    def handle(self, *args, **options):
        tenant = Tenant.objects.get(slug=E2E_TENANT_SLUG)
        with tenant_context(tenant.id):
            admin = User.objects.get(tenant=tenant, email=E2E_ADMIN_EMAIL, deleted_at__isnull=True)
            report, _ = SavedReport.objects.alive().get_or_create(
                tenant=tenant,
                created_by=admin.pk,
                name=E2E_REPORT_NAME,
                defaults={
                    "report_key": E2E_REPORT_KEY,
                    "config": {"filters": {}, "period": {"name": "last_month"}, "compare": None},
                },
            )
            schedule, _ = ReportSchedule.objects.alive().get_or_create(
                tenant=tenant,
                created_by=admin.pk,
                saved_report=report,
                defaults={
                    "frequency": ScheduleFrequency.MONTHLY,
                    "run_at": {"time": "07:30", "day": 1},
                    "recipients": {"user_ids": [str(admin.pk)], "role_ids": []},
                    "timezone": tenant.timezone,
                    "is_active": False,
                    "paused_reason": SchedulePausedReason.BY_USER,
                    "last_run_at": E2E_REPORT_DUE,
                    "last_run_status": ScheduleRunStatus.SUCCEEDED,
                },
            )
            run, _ = ReportScheduleRun.objects.alive().get_or_create(
                tenant=tenant,
                schedule=schedule,
                local_date=E2E_REPORT_DUE.date(),
                defaults={
                    "scheduled_for": E2E_REPORT_DUE,
                    "status": ScheduleRunStatus.SUCCEEDED,
                },
            )
            ReportDelivery.objects.update_or_create(
                pk=E2E_REPORT_DELIVERY_ID,
                defaults={
                    "tenant": tenant,
                    "run": run,
                    "user": admin,
                    "report_key": E2E_REPORT_KEY,
                    "config": {"filters": {}, "period": E2E_REPORT_PERIOD, "format": "pdf"},
                    "status": ReportDeliveryStatus.DELIVERED,
                    "delivered_at": E2E_REPORT_DUE,
                    "deleted_at": None,
                },
            )

        self.stdout.write(
            self.style.SUCCESS(f"Seeded a report delivery for tenant '{tenant.slug}'")
        )
