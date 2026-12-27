"""Celery tasks for the admissions module.

Thin, as student-management's are: each task loads its rows and delegates the rules to
the resource services.
"""

from __future__ import annotations

import base64
import hmac
import logging
import uuid

from celery import shared_task

from core.imports.tabular import ImportFileError, parse_rows
from core.jobs.models import BackgroundJob
from core.jobs.services import mark_failed, mark_running, mark_succeeded, update_progress_if_due
from core.tenancy.context import tenant_atomic
from core.tenancy.maintenance import for_each_tenant, operational_tenant_ids
from core.tenancy.tasks import TenantAwareTask

logger = logging.getLogger(__name__)

#: A job's error is shown to the user, so an unexpected failure's own text never is.
IMPORT_FAILED_MESSAGE = "The import stopped unexpectedly. Rows already imported are kept."


@shared_task(base=TenantAwareTask)
def notify_enquiry_received(*, tenant_id: str, enquiry_id: str) -> None:
    """`admissions.enquiry-received`, queued on commit by `create_enquiry`."""
    from apps.admissions import notifications
    from apps.admissions.models import Enquiry

    with tenant_atomic(uuid.UUID(tenant_id)):
        enquiry = Enquiry.objects.alive().select_related("tenant").filter(pk=enquiry_id).first()
        if enquiry is not None and not notifications.enquiry_already_notified(enquiry):
            notifications.notify_enquiry_received(enquiry)


@shared_task(base=TenantAwareTask)
def notify_application_submitted(*, tenant_id: str, application_id: str) -> None:
    """`admissions.application-submitted` and `-received`, queued on commit by the submit."""
    from apps.admissions import notifications
    from apps.admissions.models import Application

    with tenant_atomic(uuid.UUID(tenant_id)):
        application = (
            Application.objects.alive()
            .select_related("tenant", "admission_campaign")
            .filter(pk=application_id)
            .first()
        )
        if application is not None and not notifications.application_already_notified(application):
            notifications.notify_application_submitted(application)


@shared_task(base=TenantAwareTask)
def notify_document_rejected(*, tenant_id: str, document_id: str) -> None:
    """`admissions.document-rejected`, queued on commit by `reject_document`."""
    from apps.admissions import notifications
    from apps.admissions.models import ApplicationDocument

    with tenant_atomic(uuid.UUID(tenant_id)):
        document = (
            ApplicationDocument.objects.alive()
            .select_related("application__tenant")
            .filter(pk=document_id, application__deleted_at__isnull=True)
            .first()
        )
        if document is None or notifications.document_rejection_already_notified(document):
            return
        notifications.notify_document_rejected(document)


@shared_task(base=TenantAwareTask)
def notify_interview_scheduled(*, tenant_id: str, interview_id: str) -> None:
    """`admissions.interview-scheduled`, queued on commit by a schedule or reschedule.

    Only a booking still `scheduled` on a live application is announced: one cancelled or
    moved before the task ran is not.
    """
    from apps.admissions import notifications
    from apps.admissions.models import Interview, InterviewStatus

    with tenant_atomic(uuid.UUID(tenant_id)):
        interview = (
            Interview.objects.alive()
            .select_related("application__tenant", "interviewer")
            .filter(
                pk=interview_id,
                status=InterviewStatus.SCHEDULED,
                application__deleted_at__isnull=True,
            )
            .first()
        )
        if interview is None or notifications.interview_already_notified(interview):
            return
        notifications.notify_interview_scheduled(interview)


@shared_task(base=TenantAwareTask)
def send_tracking_link(*, tenant_id: str, application_no: str, email_digest: str) -> None:
    """`admissions.tracking-link`, when ``email_digest`` is the application's email (D5).

    `POST application:request-link` queues this for every request, matched or not, so its
    response time says nothing about whether the application exists. The arguments carry a
    keyed digest of the address, never the address or a token; the single-use link token is
    minted here.
    """
    from apps.admissions import notifications
    from apps.admissions.applications.services import guardian_email_digest, issue_tracking_link
    from apps.admissions.constants import TRACKING_LINK_TTL
    from apps.admissions.models import Application
    from apps.website_cms.urls_builder import platform_site_url

    with tenant_atomic(uuid.UUID(tenant_id)):
        application = (
            Application.objects.alive()
            .select_related("tenant")
            .filter(application_no=application_no)
            .first()
        )
        if application is None or not application.guardian_email.strip():
            return
        expected = guardian_email_digest(application.guardian_email)
        if not hmac.compare_digest(expected, email_digest):
            return
        raw = issue_tracking_link(application)
        link = platform_site_url(application.tenant, f"/admissions/track#l={raw}")
        minutes = int(TRACKING_LINK_TTL.total_seconds() // 60)
        notifications.notify_tracking_link(application, link=link, minutes=minutes)


def _decision(decision_id: str, status: str):
    from apps.admissions.models import AdmissionDecision

    return (
        AdmissionDecision.objects.alive()
        .select_related("application__tenant", "application__admission_campaign")
        .filter(pk=decision_id, status=status, application__deleted_at__isnull=True)
        .first()
    )


@shared_task(base=TenantAwareTask)
def notify_decision_pending(*, tenant_id: str, decision_id: str) -> None:
    """`admissions.decision-pending`, queued on commit by `draft_decision`.

    Only a decision still waiting is announced: one approved or returned first is not.
    """
    from apps.admissions import notifications
    from apps.admissions.models import DecisionStatus

    with tenant_atomic(uuid.UUID(tenant_id)):
        decision = _decision(decision_id, DecisionStatus.PENDING_APPROVAL)
        if decision is None or notifications.decision_already_notified(
            decision, notifications.DECISION_PENDING
        ):
            return
        notifications.notify_decision_pending(decision)


@shared_task(base=TenantAwareTask)
def notify_decision_outcome(*, tenant_id: str, decision_id: str) -> None:
    """`admissions.decision-outcome`, queued on commit by `approve_decision`.

    Only the decision still standing is announced: one superseded first is not.
    """
    from apps.admissions import notifications
    from apps.admissions.models import DecisionStatus

    with tenant_atomic(uuid.UUID(tenant_id)):
        decision = _decision(decision_id, DecisionStatus.APPROVED)
        if decision is None or notifications.decision_already_notified(
            decision, notifications.DECISION_OUTCOME
        ):
            return
        notifications.notify_decision_outcome(decision)


@shared_task(base=TenantAwareTask, bind=True)
def import_leads_task(self, *, tenant_id: str, job_id: str, actor_id: str) -> None:
    """`POST /leads:import`'s job: one lead per row, a row-level error report at the end."""
    from apps.admissions.leads.importing import (
        REQUIRED_IMPORT_COLUMNS,
        existing_phones,
        import_lead_row,
    )

    tenant = uuid.UUID(tenant_id)
    with tenant_atomic(tenant):
        job = BackgroundJob.objects.get(pk=job_id)
    mark_running(job=job)
    try:
        data = base64.b64decode(job.payload["content_base64"])
        rows = parse_rows(
            filename=job.payload["filename"], data=data, required_columns=REQUIRED_IMPORT_COLUMNS
        )
        with tenant_atomic(tenant):
            seen_phones = existing_phones()
        errors: list[dict[str, str]] = []
        succeeded = 0
        last_progress = 0
        for index, row in enumerate(rows, start=1):
            error = import_lead_row(
                row=row, tenant_id=tenant, actor_id=uuid.UUID(actor_id), seen_phones=seen_phones
            )
            if error:
                errors.append(error)
            else:
                succeeded += 1
            last_progress = update_progress_if_due(
                job=job, done=index, total=len(rows), last_written=last_progress
            )
        mark_succeeded(
            job=job,
            result={
                "total": len(rows),
                "succeeded": succeeded,
                "failed": len(errors),
                "errors": errors,
            },
        )
    except ImportFileError as exc:
        mark_failed(job=job, error=str(exc))
    except Exception:
        # Not re-raised, as in student-management's import: each row and each progress
        # write committed on its own, so a re-raise would only discard this failure state.
        logger.exception("lead import failed for job %s", job_id)
        mark_failed(job=job, error=IMPORT_FAILED_MESSAGE)


#: Shown to the requester when a build fails for a reason the job's own error should not name.
EXPORT_FAILED_MESSAGE = "The export could not be built. Request it again."


@shared_task(base=TenantAwareTask, bind=True)
def export_admissions_report_task(self, *, tenant_id: str, job_id: str, actor_id: str) -> None:
    """§13's export: the rows `GET` would return, rebuilt here and rendered to a file.

    The rows are rebuilt under the requester's record scope and the key the request was
    admitted on (`scope_permission`, core/exports/scope.py), so the file never holds more
    than the requester could read inline. A job without that key fails closed.
    `core.exports.tabular.render` neutralises formula-leading cells in CSV and XLSX.
    """
    from apps.admissions import uploads
    from apps.admissions.reports import services
    from core.exports import tabular
    from core.exports.scope import MISSING_SCOPE_PERMISSION, job_scope_permission
    from core.files.services import create_ready_file
    from core.rbac.models import User

    tenant = uuid.UUID(tenant_id)
    with tenant_atomic(tenant):
        job = BackgroundJob.objects.get(pk=job_id)
    mark_running(job=job)

    permission = job_scope_permission(job.payload)
    if permission is None:
        mark_failed(job=job, error=MISSING_SCOPE_PERMISSION)
        return

    payload = job.payload
    try:
        with tenant_atomic(tenant):
            rows = services.build_report_rows(
                kind=payload["kind"],
                filters=services.AdmissionReportFilters.from_payload(payload["filters"]),
                user=User.objects.get(pk=payload["requested_by"]),
                permission=permission,
            )
            fmt = payload.get("format", "csv")
            title = f"Admissions {payload['kind'].replace('-', ' ')}"
            data, mime_type, extension = tabular.render(rows, fmt=fmt, title=title)
            file = create_ready_file(
                tenant_id=tenant,
                purpose=uploads.REPORT_EXPORT.key,
                original_name=f"admissions-{payload['kind']}.{extension}",
                mime_type=mime_type,
                data=data,
                actor_id=uuid.UUID(actor_id),
            )
        mark_succeeded(
            job=job, result={"result_file_id": str(file.pk), "rows": len(rows), "format": fmt}
        )
    except tabular.ReportTooLargeForFormat as exc:
        mark_failed(job=job, error=str(exc))
    except Exception:
        logger.exception("admissions report export failed for job %s", job_id)
        mark_failed(job=job, error=EXPORT_FAILED_MESSAGE)


@shared_task
def remind_follow_ups() -> dict[str, int]:
    """Hourly: one `admissions.followup-due` per due follow-up, school by school (D10).

    Tenant by tenant through `for_each_tenant`: under RLS an unbound read matches no
    rows, so a cross-tenant query would silently remind nobody.
    """
    from apps.admissions.leads.services import remind_tenant_follow_ups

    return for_each_tenant(
        remind_tenant_follow_ups, job="admissions-follow-ups", tenant_ids=operational_tenant_ids()
    )


@shared_task
def sweep_offers() -> dict[str, int]:
    """Daily: lapse expired unconfirmed offers and send T-3/T-1 reminders, school by school (D9).

    A suspended school's offers that expire meanwhile lapse on the first run after reinstatement.
    """
    from apps.admissions.admission_decisions.services import lapse_and_remind_offers

    return for_each_tenant(
        lapse_and_remind_offers, job="admissions-offers", tenant_ids=operational_tenant_ids()
    )


@shared_task
def remind_interviews() -> dict[str, int]:
    """Daily: remind the applicant and interviewer of tomorrow's interviews, school by school."""
    from apps.admissions.interviews.services import remind_interviews as remind_tenant

    return for_each_tenant(
        remind_tenant, job="admissions-interview-reminders", tenant_ids=operational_tenant_ids()
    )
