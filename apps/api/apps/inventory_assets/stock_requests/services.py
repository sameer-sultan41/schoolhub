"""Staff stock requests: a staff member asks, the school may approve, the store issues.

Lock order: the requester's staff row, the request, then its stock items by id. A new request is
inserted under its items' locks; nobody else can wait for a row they cannot see.
"""

from __future__ import annotations

import datetime
import logging
import uuid
from collections.abc import Iterable, Sequence
from decimal import Decimal
from typing import NamedTuple

from django.contrib.auth.base_user import AbstractBaseUser
from django.db import transaction
from django.db.models import Prefetch, Q, QuerySet, prefetch_related_objects
from django.shortcuts import get_object_or_404
from django.utils import timezone

from apps.inventory_assets import notifications
from apps.inventory_assets.models import (
    StockItemStatus,
    StockMovement,
    StockMovementType,
    StockRequest,
    StockRequestItem,
    StockRequestStatus,
)
from apps.inventory_assets.notices import log_failed_notice
from apps.inventory_assets.references import (
    assert_active_campus_in,
    assert_can_receive,
    lock_staff_if_exists,
)
from apps.inventory_assets.settings.services import inventory_settings
from apps.inventory_assets.stock_movements.services import (
    LISTED_TWICE,
    MALFORMED_QUANTITY,
    UNKNOWN_ITEM,
    Posting,
    lock_items,
    record_posting,
)
from apps.inventory_assets.versions import assert_version
from apps.school_organization.models import Campus
from apps.staff_management.models import Staff
from core.api.exceptions import DomainRuleViolation
from core.idempotency.services import IdempotencyKeyReused
from core.money import quantize_money
from core.notifications.services import Recipient, notify
from core.rbac.permissions import holders_reaching_campus, own_or_wider_scope

logger = logging.getLogger(__name__)

VIEW_KEY = "inventory.stock-request.view"
CREATE_KEY = "inventory.stock-request.create"
FULFIL_KEY = "inventory.stock-request.fulfil"
APPROVE_KEY = "inventory.stock-request.approve"

MAX_LINES = 100

NOT_REQUESTED = "This item is not on the request."


class Line(NamedTuple):
    item_id: uuid.UUID
    quantity: Decimal


def request_lines() -> Prefetch:
    """What a response needs of a request's lines, in two queries for any number of requests."""
    return Prefetch("items", queryset=StockRequestItem.objects.select_related("stock_item"))


def own_requests(user: AbstractBaseUser) -> Q:
    """The requests of the caller's own live staff record."""
    return Q(requested_by_staff__user_id=user.pk, requested_by_staff__deleted_at__isnull=True)


def request_campuses(user: AbstractBaseUser, *, permission: str) -> QuerySet[Campus]:
    """Where the caller can request: their own staff campus, plus those the key reaches.

    An `own` or `assigned` role reaches no campus, yet its holder still works at one.
    """
    own = Staff.objects.alive().filter(user_id=user.pk).values("campus_id")
    return own_or_wider_scope(
        Campus.objects.alive(), user, own=Q(pk__in=own), wider=permission, campus_field="id"
    )


@transaction.atomic
def submit_request(
    *,
    user: AbstractBaseUser,
    campus_id: uuid.UUID,
    lines: Sequence[Line],
    needed_by: datetime.date | None = None,
    purpose: str = "",
) -> StockRequest:
    """Record what the caller's own staff record asks for. It reserves no stock."""
    staff = Staff.objects.alive().select_for_update(no_key=True).filter(user_id=user.pk).first()
    if staff is None:
        raise DomainRuleViolation(
            {"requested_by_staff_id": "Your account is not linked to a staff record."}
        )
    assert_can_receive(staff, field="requested_by_staff_id")
    assert_active_campus_in(request_campuses(user, permission=CREATE_KEY), campus_id)
    _assert_can_request(lines, campus_id=campus_id)
    request = StockRequest.objects.create(
        tenant_id=staff.tenant_id,
        requested_by_staff=staff,
        campus_id=campus_id,
        needed_by=needed_by,
        purpose=purpose,
        created_by=user.pk,
        updated_by=user.pk,
    )
    StockRequestItem.objects.bulk_create(
        StockRequestItem(
            tenant_id=staff.tenant_id,
            stock_request=request,
            stock_item_id=line.item_id,
            quantity=line.quantity,
            created_by=user.pk,
            updated_by=user.pk,
        )
        for line in lines
    )
    prefetch_related_objects([request], request_lines())
    if inventory_settings().stock_requests_need_approval:
        _notify(notifications.STOCK_REQUEST_SUBMITTED, request, holders_of=APPROVE_KEY)
    else:
        _notify(notifications.STOCK_REQUEST_TO_ISSUE, request, holders_of=FULFIL_KEY)
    return request


def lock_request(requests: QuerySet[StockRequest], request_id: uuid.UUID) -> StockRequest:
    """The row as it is once locked; 404 when it is not in ``requests``."""
    locked = requests.select_for_update(of=("self",), no_key=True)
    return get_object_or_404(locked, pk=request_id)


def lock_request_to_issue(requests: QuerySet[StockRequest], request_id: uuid.UUID) -> StockRequest:
    """`lock_request` after the requester's staff row, which the stock ledger also locks."""
    unlocked = get_object_or_404(requests.prefetch_related(None), pk=request_id)
    lock_staff_if_exists(unlocked.requested_by_staff_id)
    return lock_request(requests, request_id)


@transaction.atomic
def approve_request(request: StockRequest, *, actor_id: uuid.UUID) -> StockRequest:
    """Let the store issue a locked request."""
    _assert_decidable(request, actor_id=actor_id)
    _decide(request, StockRequestStatus.APPROVED, actor_id=actor_id)
    _notify(notifications.STOCK_REQUEST_DECISION, request)
    _notify(notifications.STOCK_REQUEST_TO_ISSUE, request, holders_of=FULFIL_KEY)
    return request


@transaction.atomic
def reject_request(request: StockRequest, *, actor_id: uuid.UUID, note: str) -> StockRequest:
    """Close a locked request without issuing anything."""
    _assert_decidable(request, actor_id=actor_id)
    if not note.strip():
        raise DomainRuleViolation({"decision_note": "Say why it is rejected."})
    request.decision_note = note
    _decide(request, StockRequestStatus.REJECTED, actor_id=actor_id)
    _notify(notifications.STOCK_REQUEST_DECISION, request)
    return request


@transaction.atomic
def cancel_request(request: StockRequest, *, actor_id: uuid.UUID) -> StockRequest:
    """Withdraw a locked request. The caller checks that it is the requester's own."""
    if request.status in (StockRequestStatus.PARTIALLY_ISSUED, StockRequestStatus.ISSUED):
        raise DomainRuleViolation({"status": "Items of this request were already issued."})
    if request.status not in (StockRequestStatus.SUBMITTED, StockRequestStatus.APPROVED):
        raise _already(request)
    request.status = StockRequestStatus.CANCELED
    request.updated_by = actor_id
    request.save(update_fields=["status", "updated_by", "updated_at"])
    return request


@transaction.atomic
def issue_request(
    request: StockRequest,
    *,
    lines: Sequence[Line],
    seen: datetime.datetime,
    actor_id: uuid.UUID,
    request_key: str,
) -> list[StockMovement]:
    """Hand over some or all of a request locked by `lock_request_to_issue`.

    ``seen`` is the request's ``updated_at`` as the user saw it; a request that changed since is
    a conflict. Every line is issued or none is. Returns the movements it posted: none when
    ``request_key`` already issued these lines, and the request is then unchanged.
    """
    # First: a movement posting now with this key on one of these items must be seen below.
    lock_items(*(line.item_id for line in lines))
    if _was_issued(request, lines, request_key=request_key):
        return []
    assert_version(seen, request)
    _assert_issuable(request)
    requested = {line.stock_item_id: line for line in request.items.all()}
    _assert_remaining(lines, requested)
    movements = []
    # By item id, the order every multi-item posting locks stock in.
    for index, (item_id, quantity) in sorted(enumerate(lines), key=lambda row: row[1].item_id):
        movements.append(
            _issue_line(
                index,
                Posting(
                    item_id=item_id,
                    movement_type=StockMovementType.ISSUE_OUT,
                    quantity=quantity,
                    actor_id=actor_id,
                    issued_to_staff_id=request.requested_by_staff_id,
                    reference=str(request.pk),
                    request_key=request_key,
                ),
            )
        )
        line = requested[item_id]
        line.issued_quantity += quantity
        line.updated_by = actor_id
        line.save(update_fields=["issued_quantity", "updated_by", "updated_at"])
    is_complete = all(line.issued_quantity == line.quantity for line in requested.values())
    request.status = (
        StockRequestStatus.ISSUED if is_complete else StockRequestStatus.PARTIALLY_ISSUED
    )
    request.updated_by = actor_id
    request.save(update_fields=["status", "updated_by", "updated_at"])
    _notify(notifications.STOCK_REQUEST_ISSUED, request)
    return movements


def _assert_can_request(lines: Sequence[Line], *, campus_id: uuid.UUID) -> None:
    """Refuse lines that cannot be requested; their items stay locked."""
    if not lines:
        raise DomainRuleViolation({"items": "List at least one item."})
    # Locked, so that no unit edit passes between this check and the insert.
    items = lock_items(*(line.item_id for line in lines))
    known = {
        pk
        for pk, item in items.items()
        if item.campus_id == campus_id and item.status == StockItemStatus.ACTIVE
    }
    seen: set[uuid.UUID] = set()
    for index, (item_id, quantity) in enumerate(lines):
        if item_id not in known:
            raise DomainRuleViolation({f"items.{index}.item_id": UNKNOWN_ITEM})
        if item_id in seen:
            raise DomainRuleViolation({f"items.{index}.item_id": LISTED_TWICE})
        seen.add(item_id)
        if quantity <= 0 or quantity != quantize_money(quantity):
            raise DomainRuleViolation({f"items.{index}.quantity": MALFORMED_QUANTITY})


def _was_issued(request: StockRequest, lines: Iterable[Line], *, request_key: str) -> bool:
    """Whether this key already issued exactly these lines of this request.

    The ledger's own unique index includes the item, so it cannot see the key reused with
    other items or on another request.
    """
    earlier = list(
        StockMovement.objects.filter(tenant_id=request.tenant_id, request_key=request_key)
    )
    if not earlier:
        return False
    is_same = all(
        movement.movement_type == StockMovementType.ISSUE_OUT
        and movement.reference == str(request.pk)
        for movement in earlier
    ) and sorted((row.stock_item_id, row.quantity) for row in earlier) == sorted(lines)
    if not is_same:
        raise IdempotencyKeyReused()
    return True


def _assert_issuable(request: StockRequest) -> None:
    if request.status in (StockRequestStatus.APPROVED, StockRequestStatus.PARTIALLY_ISSUED):
        return
    if request.status != StockRequestStatus.SUBMITTED:
        raise _already(request)
    # Read now, not at submission: turning approval off must not strand open requests.
    if inventory_settings().stock_requests_need_approval:
        raise DomainRuleViolation({"status": "This request is waiting for approval."})


def _assert_remaining(lines: Sequence[Line], requested: dict[uuid.UUID, StockRequestItem]) -> None:
    if not lines:
        raise DomainRuleViolation({"items": "List at least one item."})
    seen: set[uuid.UUID] = set()
    for index, (item_id, quantity) in enumerate(lines):
        line = requested.get(item_id)
        if line is None:
            raise DomainRuleViolation({f"items.{index}.item_id": NOT_REQUESTED})
        if item_id in seen:
            raise DomainRuleViolation({f"items.{index}.item_id": LISTED_TWICE})
        seen.add(item_id)
        remaining = line.quantity - line.issued_quantity
        if quantity > remaining:
            left = f"Only {remaining} {line.stock_item.unit} left to issue."
            raise DomainRuleViolation({f"items.{index}.quantity": left})


def _issue_line(index: int, posting: Posting) -> StockMovement:
    """Post one line, naming the line in the ledger's refusal."""
    paths = {"quantity": f"items.{index}.quantity", "stock_item_id": f"items.{index}.item_id"}
    try:
        movement, _ = record_posting(posting)
    except IdempotencyKeyReused:
        raise
    except DomainRuleViolation as refusal:
        if not isinstance(refusal.detail, dict):
            raise
        raise DomainRuleViolation(
            {paths.get(field, field): message for field, message in refusal.detail.items()}
        ) from refusal
    return movement


def _assert_decidable(request: StockRequest, *, actor_id: uuid.UUID) -> None:
    if request.status != StockRequestStatus.SUBMITTED:
        raise _already(request)
    if request.requested_by_staff.user_id == actor_id:
        raise DomainRuleViolation({"decided_by": "The requester cannot decide their own request."})


def _already(request: StockRequest) -> DomainRuleViolation:
    return DomainRuleViolation({"status": f"This request is already {_status_label(request)}."})


def _status_label(request: StockRequest) -> str:
    return str(StockRequestStatus(request.status).label).lower()


def _decide(request: StockRequest, status: str, *, actor_id: uuid.UUID) -> None:
    request.status = status
    request.decided_by = request.updated_by = actor_id
    request.decided_at = timezone.now()
    request.save(
        update_fields=[
            "status",
            "decided_by",
            "decided_at",
            "decision_note",
            "updated_by",
            "updated_at",
        ]
    )


def _notify(event: str, request: StockRequest, *, holders_of: str | None = None) -> None:
    """Tell the requester, or everyone else whose ``holders_of`` key reaches the campus.

    A failed notice never undoes the change.
    """
    requester = request.requested_by_staff.user_id
    with log_failed_notice(logger, event, request.pk):
        user_ids = [requester] if requester is not None else []
        if holders_of is not None:
            holders = holders_reaching_campus(
                holders_of, tenant_id=request.tenant_id, campus_id=request.campus_id
            )
            user_ids = [pk for pk in holders if pk != requester]
        if not user_ids:
            return
        notify(
            event,
            tenant_id=request.tenant_id,
            recipients=[Recipient(user_id=pk) for pk in user_ids],
            context={
                "campus.name": request.campus.name,
                "request.item_count": len(request.items.all()),
                "request.status": _status_label(request),
            },
            source_type="stock_request",
            source_id=request.pk,
        )
