"""The rules of the asset register: tags, the records an asset names, and campus moves."""

from __future__ import annotations

import uuid
from collections.abc import Collection, Mapping
from contextlib import AbstractContextManager
from typing import Any

from django.db.models import QuerySet, Value
from django.db.models.functions import Upper
from django.shortcuts import get_object_or_404

from apps.inventory_assets.constraints import refuse_duplicate
from apps.inventory_assets.models import Asset, AssetCategory, AssetStatus
from apps.inventory_assets.numbering import allocate_from_pattern
from apps.inventory_assets.services import resolve_supplier
from apps.inventory_assets.settings.services import inventory_settings
from apps.inventory_assets.uploads import ASSET_PHOTO
from apps.school_organization.models import Campus
from core.api.exceptions import DomainRuleViolation
from core.files.models import File
from core.files.services import assert_file_usable
from core.rbac.permissions import RbacUser, scope_queryset
from core.tenancy.models import Tenant

MAX_EXTRA_TAGS = 1000

TAG_EXISTS = "An asset with this tag already exists."
# The caller typed no tag, so it is not theirs to correct.
ALLOCATED_TAG_TAKEN = "The next tag was just taken by another asset. Try again."
UNKNOWN_CAMPUS = "Choose a campus you can manage."


def allocate_asset_tags(
    *, tenant_id: uuid.UUID, count: int, reserved: Collection[str] = ()
) -> list[str]:
    """``count`` unused tags of the school's pattern; the caller holds the transaction.

    A tag entered by hand or by import is skipped, and so is one in ``reserved``, given in upper
    case. The batch grows with the collisions, so a long run of taken tags costs few queries but
    may leave a gap in the numbers.
    """
    pattern = inventory_settings().asset_tag_pattern
    on_date = Tenant.objects.get(pk=tenant_id).local_date()
    tags: list[str] = []
    batch = count
    while len(tags) < count:
        candidates = allocate_from_pattern(
            scope="asset_tag", pattern=pattern, tenant_id=tenant_id, on_date=on_date, count=batch
        )
        # As the unique constraint does: deleted assets count, letter case does not.
        used = (
            Asset.objects.filter(tenant_id=tenant_id)
            .alias(tag_key=Upper("asset_tag"))
            .filter(tag_key__in=[Upper(Value(tag)) for tag in candidates])
            .values_list("asset_tag", flat=True)
        )
        taken = {tag.upper() for tag in used}
        taken |= {tag.upper() for tag in candidates if tag.upper() in reserved}
        tags.extend(tag for tag in candidates if tag.upper() not in taken)
        batch = count - len(tags) + min(2 * len(taken), MAX_EXTRA_TAGS)
    return tags[:count]


def refuse_duplicate_tag(message: str = TAG_EXISTS) -> AbstractContextManager[None]:
    return refuse_duplicate("assets_tag_unique", field="asset_tag", message=message)


def prepare_new_asset(
    fields: dict[str, Any],
    *,
    tenant_id: uuid.UUID,
    user: RbacUser,
    permission: str,
    reserved_tags: Collection[str] = (),
) -> str:
    """Check what a new asset names and give it a tag, not a reserved one, if it has none.

    Returns the refusal for `refuse_duplicate_tag`, which the caller wraps around its insert.
    """
    assert_references_usable(
        fields, tenant_id=tenant_id, user=user, permission=permission, asset=None
    )
    if fields.get("asset_tag"):
        return TAG_EXISTS
    (fields["asset_tag"],) = allocate_asset_tags(
        tenant_id=tenant_id, count=1, reserved=reserved_tags
    )
    return ALLOCATED_TAG_TAKEN


def lock_assets(assets: QuerySet[Asset]) -> QuerySet[Asset]:
    """``assets`` by id, locked when read. One that a concurrent change moved out is left out."""
    return assets.order_by("id").select_for_update(no_key=True)


def lock_asset(assets: QuerySet[Asset], asset_id: uuid.UUID) -> Asset:
    """The locked asset; 404 once it is no longer in ``assets``, the caller's scope."""
    return get_object_or_404(lock_assets(assets), pk=asset_id)


def asset_state(asset: Asset) -> dict[str, str]:
    """What custody and maintenance change on an asset, with its tag: for the audit log."""
    return {"asset_tag": asset.asset_tag, "condition": asset.condition, "status": asset.status}


def assert_references_usable(
    changes: Mapping[str, Any],
    *,
    tenant_id: uuid.UUID,
    user: RbacUser,
    permission: str,
    asset: Asset | None,
) -> None:
    """Refuse a category, supplier, photo or campus this write may not name.

    With ``asset``, only a reference that differs from its row is checked: one whose supplier
    has since become inactive can still be edited.
    """

    def new_value(field: str) -> uuid.UUID | None:
        value: uuid.UUID | None = changes.get(field)
        return None if asset is not None and value == getattr(asset, field) else value

    if (category_id := new_value("asset_category_id")) is not None:
        _assert_category_usable(category_id)
    if (supplier_id := new_value("supplier_id")) is not None:
        resolve_supplier(tenant_id=tenant_id, supplier_id=supplier_id)
    if (photo_file_id := new_value("photo_file_id")) is not None:
        _assert_photo_usable(photo_file_id)
    if (campus_id := new_value("campus_id")) is not None:
        if asset is not None and asset.status != AssetStatus.IN_STORE:
            raise DomainRuleViolation(
                {"campus_id": "An asset can change campus only while it is in store."}
            )
        _assert_campus_usable(campus_id, user=user, permission=permission)


def _assert_category_usable(category_id: uuid.UUID) -> None:
    if not AssetCategory.objects.alive().filter(pk=category_id).exists():
        raise DomainRuleViolation({"asset_category_id": "Choose an existing category."})


def _assert_photo_usable(photo_file_id: uuid.UUID) -> None:
    file = File.objects.alive().filter(pk=photo_file_id).first()
    if file is None:
        raise DomainRuleViolation({"photo_file_id": "Choose an uploaded photo."})
    assert_file_usable(file=file, purpose=ASSET_PHOTO.key, field="photo_file_id")


def _assert_campus_usable(campus_id: uuid.UUID, *, user: RbacUser, permission: str) -> None:
    """An active campus the caller's role reaches; one out of reach answers as unknown."""
    campuses = Campus.objects.alive().filter(pk=campus_id)
    campus = scope_queryset(campuses, user, permission=permission, campus_field="id").first()
    if campus is None:
        raise DomainRuleViolation({"campus_id": UNKNOWN_CAMPUS})
    if not campus.is_active:
        raise DomainRuleViolation({"campus_id": f"Campus '{campus.name}' is inactive."})
