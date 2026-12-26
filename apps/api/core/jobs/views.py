from __future__ import annotations

from rest_framework import mixins, viewsets

from core.api.viewsets import TenantScopedViewSetMixin
from core.jobs.models import BackgroundJob
from core.jobs.serializers import BackgroundJobSerializer
from core.jobs.services import own_jobs


class JobViewSet(TenantScopedViewSetMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    """`GET /api/v1/jobs/{id}` (api-architecture.md §2.7).

    No list — jobs are discovered from the `job_id` a `202` response returns,
    never browsed. Restricted to jobs the caller themselves created,
    regardless of their record scope elsewhere: "permission context is the
    initiator's" (entities/tenancy.md), not a role-wide grant.
    """

    # A background job belongs to a tenant and an actor, not a campus.
    scope_campus_field = None
    queryset = BackgroundJob.objects
    serializer_class = BackgroundJobSerializer
    required_permission = "platform.job.view"

    def get_queryset(self):
        return own_jobs(self.request.user)
