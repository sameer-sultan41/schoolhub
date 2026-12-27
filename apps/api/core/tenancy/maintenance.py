"""Running a periodic job across every tenant, one bound transaction at a time.

Scheduled maintenance has no request and therefore no tenant, but it still has
to touch tenant-owned tables — and it cannot shortcut that with the
``all_tenants`` manager. The RLS policy every tenant-owned table carries reads
``NULLIF(current_setting('app.tenant_id', true), '')::uuid``, which is NULL when
nothing is bound, so ``tenant_id = NULL`` is NULL, so *no row is visible*. An
unbound `all_tenants.delete()` would not raise; it would report deleting zero
rows and the operator would believe the job ran. Failing silently is worse than
failing loudly, so the only correct shape is to bind each tenant in turn.

Cost is one small transaction per tenant per tick, which is the right trade at
this scale: these jobs run hourly or daily over indexed, narrow deletes, and a
slow tenant delays only itself.
"""

from __future__ import annotations

import logging
import uuid
from collections.abc import Callable, Iterable, Iterator

from core.tenancy.context import tenant_atomic

logger = logging.getLogger(__name__)


def active_tenant_ids() -> Iterator[uuid.UUID]:
    """Every tenant a maintenance job should visit.

    Suspended and archived tenants are included deliberately: retention is a
    legal obligation that does not pause when a school stops paying, and
    skipping them would let pruning silently stall on exactly the tenants whose
    data should be shrinking. Hard-deleted tenants have no rows left to visit.

    A job that messages people passes ``tenant_ids=operational_tenant_ids()`` instead.
    """
    from core.tenancy.models import Tenant

    return iter(Tenant.objects.filter(deleted_at__isnull=True).values_list("pk", flat=True))


def operational_tenant_ids() -> Iterator[uuid.UUID]:
    """The tenants in use, for a job that messages people or chases them for work.

    Nobody at a suspended school can sign in to act on a reminder. After it is reinstated, the
    next run handles what is still due; a reminder tied to a date that has passed is not sent.
    """
    from core.tenancy.models import OPERATIONAL_STATUSES, Tenant

    return iter(
        Tenant.objects.filter(deleted_at__isnull=True, status__in=OPERATIONAL_STATUSES).values_list(
            "pk", flat=True
        )
    )


def for_each_tenant(
    step: Callable[[uuid.UUID], int],
    *,
    job: str,
    atomic: bool = True,
    tenant_ids: Iterable[uuid.UUID] | None = None,
) -> dict[str, int]:
    """Run ``step`` once per tenant inside that tenant's own transaction.

    ``step`` returns the number of rows it acted on. One tenant raising does not
    abort the sweep — it is logged and the next tenant still runs, because a
    single tenant's bad data must not stop retention platform-wide.

    ``atomic=False`` calls ``step`` with no transaction and no tenant bound, for a
    step that must call out over the network (a payment provider) between its
    units of work: it opens ``tenant_atomic(tenant_id)`` itself around each one,
    so no lock or transaction is held across the call.

    ``tenant_ids`` narrows the sweep to the tenants a caller already knows have work (read
    from a platform-scope table); the default is every tenant `active_tenant_ids` yields.
    """
    visited = affected = failed = 0

    for tenant_id in active_tenant_ids() if tenant_ids is None else tenant_ids:
        visited += 1
        try:
            if atomic:
                with tenant_atomic(tenant_id):
                    affected += step(tenant_id)
            else:
                affected += step(tenant_id)
        except Exception:
            failed += 1
            logger.exception("%s failed for tenant %s", job, tenant_id)

    logger.info(
        "%s swept %d tenant(s): %d row(s) affected, %d failure(s)", job, visited, affected, failed
    )
    return {"tenants": visited, "affected": affected, "failed": failed}
