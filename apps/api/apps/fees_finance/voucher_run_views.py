"""HTTP layer of the voucher run (ADR-0086)."""

from __future__ import annotations

from django.db import transaction
from django.shortcuts import get_object_or_404
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, OpenApiResponse, extend_schema
from rest_framework import viewsets
from rest_framework.request import Request
from rest_framework.response import Response

from apps.fees_finance import services, uploads, voucher_runs
from apps.fees_finance.models import FeeInvoice
from apps.fees_finance.tasks import print_voucher_run_task
from apps.fees_finance.views import FEATURE, STAFF_PERMISSIONS
from apps.fees_finance.voucher_run_serializers import (
    IssueVoucherRunSerializer,
    VoucherRunPeriodQuerySerializer,
    VoucherRunPeriodSerializer,
)
from apps.school_organization.models import AcademicSession, Class, Section
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.idempotency.services import (
    IDEMPOTENCY_HEADER,
    replay_or_execute,
    require_idempotency_key,
)
from core.jobs.downloads import JobFileDownloadViewSet
from core.jobs.services import create_job, enqueue_job
from core.rbac.impersonation import get_current_impersonation


class VoucherRunViewSet(TenantScopedViewSetMixin, viewsets.GenericViewSet):
    """`POST /vouchers:issue-run` and the periods it can be asked for."""

    permission_classes = STAFF_PERMISSIONS
    queryset = FeeInvoice.objects
    serializer_class = IssueVoucherRunSerializer
    scope_campus_field = services.INVOICE_CAMPUS_FIELD
    pagination_class = None
    filter_backends: list = []
    required_feature = FEATURE
    required_permission = voucher_runs.COLLECT_KEY
    required_permission_map = {
        "issue_run": voucher_runs.COLLECT_KEY,
        "periods": voucher_runs.COLLECT_KEY,
    }
    http_method_names = ["get", "post", "head", "options"]

    @extend_schema(
        summary="List what a voucher run can print: periods, and the Bill now invoices",
        parameters=[VoucherRunPeriodQuerySerializer],
        responses={200: VoucherRunPeriodSerializer(many=True)},
    )
    def periods(self, request: Request) -> Response:
        """`GET /voucher-run-periods`: each label, and how many invoices of it the caller can
        issue a voucher for."""
        query = VoucherRunPeriodQuerySerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        session = get_object_or_404(
            AcademicSession.objects.alive(), pk=query.validated_data["academic_session_id"]
        )
        rows = voucher_runs.run_periods(request.user, session.pk)
        return ActionResponse.ok(VoucherRunPeriodSerializer(rows, many=True).data)

    @extend_schema(
        summary="Issue and print the bank vouchers of one period or of the Bill now invoices",
        parameters=[
            OpenApiParameter(
                IDEMPOTENCY_HEADER, OpenApiTypes.STR, OpenApiParameter.HEADER, required=True
            )
        ],
        request=IssueVoucherRunSerializer,
        responses={202: OpenApiResponse(description="A job resource; poll GET /jobs/{id}.")},
    )
    def issue_run(self, request: Request) -> Response:
        """⚿ `POST /vouchers:issue-run`: 202 + job. The job reads the invoices again with the
        requester's access at that time."""
        key = require_idempotency_key(request)
        body = IssueVoucherRunSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        run = voucher_runs.RunRequest(**body.validated_data)
        if run.class_id:
            get_object_or_404(Class.objects.alive(), pk=run.class_id)
        if run.section_id:
            get_object_or_404(Section.objects.alive(), pk=run.section_id)

        impersonation = get_current_impersonation()
        operator_id = str(impersonation.operator_id) if impersonation else None

        def execute() -> Response:
            voucher_runs.assert_run_fits(request.user, run)
            job = create_job(
                tenant_id=request.tenant.pk,
                job_type=voucher_runs.VOUCHER_RUN_JOB,
                payload={**run.to_payload(), voucher_runs.OPERATOR_KEY: operator_id},
                actor_id=request.user.pk,
            )
            record_audit(request, "create", job, after={"job_type": job.job_type})
            enqueue_job(job=job, task=print_voucher_run_task)
            return ActionResponse.accepted(str(job.pk), message="The vouchers are being printed.")

        with transaction.atomic():
            # Locked before the key is looked up, so a double click finds the first one's answer.
            get_object_or_404(
                AcademicSession.objects.alive().select_for_update(no_key=True),
                pk=run.academic_session_id,
            )
            return replay_or_execute(
                tenant_id=request.tenant.pk,
                key=key,
                endpoint="vouchers:issue-run",
                request_data=request.data,
                execute=execute,
            )


class VoucherRunDownloadViewSet(JobFileDownloadViewSet):
    """`POST /voucher-runs/{job_id}:download`."""

    permission_classes = STAFF_PERMISSIONS
    job_type = voucher_runs.VOUCHER_RUN_JOB
    file_purpose = uploads.VOUCHER_RUN.key
    required_feature = FEATURE
    required_permission = voucher_runs.COLLECT_KEY
    required_permission_map = {"download": voucher_runs.COLLECT_KEY}
