"""Request handling for `/assets`."""

from __future__ import annotations

import base64
import uuid

from django.db.models import Prefetch
from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import viewsets
from rest_framework.exceptions import NotFound
from rest_framework.request import Request
from rest_framework.response import Response

from apps.inventory_assets.asset_assignments.serializers import (
    AssetAssignmentSerializer,
    AssetAssignSerializer,
    AssetBulkAssignSerializer,
)
from apps.inventory_assets.asset_assignments.services import Handover, assign_asset, assign_assets
from apps.inventory_assets.assets import services
from apps.inventory_assets.assets.disposal import dispose_asset, recover_asset
from apps.inventory_assets.assets.filters import AssetFilterSet
from apps.inventory_assets.assets.import_assets import (
    IMPORT_JOB,
    IMPORT_KEY,
    MAX_IMPORT_BYTES,
    MAX_IMPORT_ROWS,
)
from apps.inventory_assets.assets.labels import LABELS_JOB, UPDATE_KEY
from apps.inventory_assets.assets.serializers import (
    AssetDisposeSerializer,
    AssetImportSerializer,
    AssetLabelsSerializer,
    AssetRecoverSerializer,
    AssetSerializer,
)
from apps.inventory_assets.job_files import finished_job_file
from apps.inventory_assets.models import Asset, AssetAssignment, AssignmentStatus
from apps.inventory_assets.tasks import import_assets_task, print_labels_task
from apps.inventory_assets.views import FEATURE, STAFF_PERMISSIONS
from core.api.exceptions import DomainRuleViolation
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.files.serializers import AttachmentDownloadSerializer
from core.files.services import get_download_url, servable_file
from core.imports.tabular import count_rows
from core.jobs.services import create_job, enqueue_job

CREATE_KEY = "inventory.asset.create"
ASSIGN_KEY = "inventory.asset.assign"
DISPOSE_KEY = "inventory.asset.dispose"

JOB_QUEUED = OpenApiResponse(description="{'data': {'job_id': str, 'status': 'queued'}}")


class AssetViewSet(TenantScopedViewSetMixin, viewsets.ModelViewSet):
    """The school's tagged assets. One leaves the register by disposal, never by deletion."""

    permission_classes = STAFF_PERMISSIONS
    queryset = Asset.objects
    serializer_class = AssetSerializer
    filterset_class = AssetFilterSet
    search_fields = ["asset_tag", "name", "serial_no"]
    pagination_class = PageNumberPagination
    ordering_fields = [
        "asset_tag",
        "name",
        "status",
        "purchase_date",
        "warranty_expiry",
        "created_at",
    ]
    ordering = ["asset_tag", "id"]
    required_feature = FEATURE
    required_permission = "inventory.asset.view"
    required_permission_map = {
        "create": CREATE_KEY,
        "update": UPDATE_KEY,
        "partial_update": UPDATE_KEY,
        "assign": ASSIGN_KEY,
        "bulk_assign": ASSIGN_KEY,
        "dispose": DISPOSE_KEY,
        "recover": DISPOSE_KEY,
        "import_assets": IMPORT_KEY,
        "print_labels": UPDATE_KEY,
        "label_file": UPDATE_KEY,
    }
    http_method_names = ["get", "post", "patch", "head", "options"]

    def get_queryset(self):
        active = AssetAssignment.objects.filter(status=AssignmentStatus.ACTIVE)
        return (
            super()
            .get_queryset()
            .prefetch_related(
                Prefetch(
                    "assignments",
                    queryset=active.select_related("staff", "room"),
                    to_attr="active_assignments",
                )
            )
        )

    def locked_object(self) -> Asset:
        """`get_object`, but locked, so the audit `before` cannot be stale."""
        return services.lock_asset(self.get_queryset(), self.kwargs["pk"])

    def perform_create(self, serializer):
        message = services.prepare_new_asset(
            serializer.validated_data,
            tenant_id=self.request.tenant.pk,
            user=self.request.user,
            permission=CREATE_KEY,
        )
        with services.refuse_duplicate_tag(message):
            super().perform_create(serializer)

    def perform_update(self, serializer):
        # Its status decides a campus move.
        asset = self.locked_object()
        services.assert_references_usable(
            serializer.validated_data,
            tenant_id=asset.tenant_id,
            user=self.request.user,
            permission=UPDATE_KEY,
            asset=asset,
        )
        serializer.instance = asset
        with services.refuse_duplicate_tag():
            super().perform_update(serializer)

    @extend_schema(
        summary="Download an asset's photo",
        request=None,
        responses={
            200: AttachmentDownloadSerializer,
            404: OpenApiResponse(description="No such asset, or it has no photo."),
        },
    )
    def photo(self, request: Request, pk: str | None = None) -> Response:
        """`GET /assets/{id}/photo` — a short-lived link to the asset's photo."""
        file = servable_file(self.get_object().photo_file)
        if file is None:
            raise NotFound("This asset has no photo.")
        return ActionResponse.ok({"download_url": get_download_url(file)})

    @extend_schema(
        summary="Assign an asset to a staff member or a room",
        request=AssetAssignSerializer,
        responses={
            201: AssetAssignmentSerializer,
            422: OpenApiResponse(description="Not in store, or a holder or date is refused."),
        },
    )
    def assign(self, request: Request, pk: str | None = None) -> Response:
        """`POST /assets/{id}:assign` — the holder's custody starts."""
        asset = self.get_object()
        serializer = AssetAssignSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        assignment = assign_asset(
            assets=self.get_queryset(),
            asset_id=asset.pk,
            handover=Handover(**serializer.validated_data),
            actor_id=request.user.pk,
        )
        data = AssetAssignmentSerializer(assignment).data
        record_audit(request, "assign", assignment, after=data)
        return ActionResponse.ok(data, message="Asset assigned.", status=201)

    @extend_schema(
        summary="Assign up to 100 assets to one staff member or room",
        request=AssetBulkAssignSerializer,
        responses={
            201: AssetAssignmentSerializer(many=True),
            422: OpenApiResponse(description="One asset is refused, so none was assigned."),
        },
    )
    def bulk_assign(self, request: Request) -> Response:
        """`POST /assets:bulk-assign` — every asset is assigned, or none is."""
        serializer = AssetBulkAssignSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        fields = dict(serializer.validated_data)
        asset_ids = fields.pop("asset_ids")
        assignments = assign_assets(
            assets=self.get_queryset(),
            asset_ids=asset_ids,
            handover=Handover(**fields),
            actor_id=request.user.pk,
        )
        data = AssetAssignmentSerializer(assignments, many=True).data
        for assignment, after in zip(assignments, data, strict=True):
            record_audit(request, "assign", assignment, after=after)
        return ActionResponse.ok(data, message=f"Assets assigned: {len(data)}.", status=201)

    @extend_schema(
        summary="Dispose of an asset, or record it as lost",
        request=AssetDisposeSerializer,
        responses={
            200: AssetSerializer,
            422: OpenApiResponse(description="Its status does not allow this outcome."),
        },
    )
    def dispose(self, request: Request, pk: str | None = None) -> Response:
        """`POST /assets/{id}:dispose` — disposal is final; a lost asset can be recovered."""
        asset = self.locked_object()
        serializer = AssetDisposeSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        before = self.get_serializer(asset).data
        disposed = dispose_asset(asset=asset, actor_id=request.user.pk, **serializer.validated_data)
        data = self.get_serializer(disposed).data
        record_audit(request, "dispose", disposed, before=before, after=data)
        return ActionResponse.ok(data, message=f"Asset recorded as {disposed.status}.")

    @extend_schema(
        summary="Put a lost asset back in store",
        request=AssetRecoverSerializer,
        responses={
            200: AssetSerializer,
            422: OpenApiResponse(description="The asset is not lost."),
        },
    )
    def recover(self, request: Request, pk: str | None = None) -> Response:
        """`POST /assets/{id}:recover` — the audit entry keeps the reason."""
        asset = self.locked_object()
        serializer = AssetRecoverSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        before = self.get_serializer(asset).data
        recovered = recover_asset(asset=asset, actor_id=request.user.pk)
        data = self.get_serializer(recovered).data
        after = {**data, "recovery_reason": serializer.validated_data["reason"]}
        record_audit(request, "recover", recovered, before=before, after=after)
        return ActionResponse.ok(data, message="Asset recovered.")

    @extend_schema(
        summary="Import assets from a CSV or .xlsx file",
        request=AssetImportSerializer,
        responses={
            202: JOB_QUEUED,
            422: OpenApiResponse(description="The file is too large or has too many rows."),
        },
    )
    def import_assets(self, request: Request) -> Response:
        """`POST /assets:import` — the job's result lists the rows that were refused."""
        serializer = AssetImportSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        upload = serializer.validated_data["file"]
        if upload.size > MAX_IMPORT_BYTES:
            raise DomainRuleViolation(
                {"file": f"Import file exceeds the {MAX_IMPORT_BYTES}-byte limit."}
            )
        content = upload.read()
        if count_rows(filename=upload.name, data=content) > MAX_IMPORT_ROWS:
            raise DomainRuleViolation(
                {"file": f"Import at most {MAX_IMPORT_ROWS} assets at a time; split the file."}
            )
        job = create_job(
            tenant_id=request.tenant.pk,
            job_type=IMPORT_JOB,
            payload={
                "filename": upload.name,
                "content_base64": base64.b64encode(content).decode(),
            },
            actor_id=request.user.pk,
        )
        enqueue_job(job=job, task=import_assets_task)
        record_audit(request, "import", job, after={"job_id": str(job.pk), "filename": upload.name})
        return ActionResponse.accepted(str(job.pk), message="Import queued.")

    @extend_schema(
        summary="Print QR labels for up to 500 assets",
        request=AssetLabelsSerializer,
        responses={202: JOB_QUEUED},
    )
    def print_labels(self, request: Request) -> Response:
        """`POST /assets:print-labels` — the job skips and counts ids the caller cannot reach."""
        serializer = AssetLabelsSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        asset_ids = [str(asset_id) for asset_id in serializer.validated_data["asset_ids"]]
        job = create_job(
            tenant_id=request.tenant.pk,
            job_type=LABELS_JOB,
            payload={"asset_ids": asset_ids},
            actor_id=request.user.pk,
        )
        enqueue_job(job=job, task=print_labels_task)
        record_audit(
            request, "print_labels", job, after={"job_id": str(job.pk), "count": len(asset_ids)}
        )
        return ActionResponse.accepted(str(job.pk), message="Labels queued.")

    @extend_schema(
        summary="Download a finished label sheet",
        request=None,
        responses={
            200: AttachmentDownloadSerializer,
            404: OpenApiResponse(description="Not a label job of yours, or not finished."),
        },
    )
    def label_file(self, request: Request, job_id: uuid.UUID) -> Response:
        """`GET /assets/label-jobs/{job_id}/file` — only for the user who printed the labels."""
        found = finished_job_file(job_id=job_id, job_type=LABELS_JOB, owner_id=request.user.pk)
        if found is None:
            raise NotFound("No finished label sheet of yours has this job.")
        return ActionResponse.ok({"download_url": get_download_url(found.file)})
