"""The rules of the category tree: a live parent of the same school, and no cycles."""

from __future__ import annotations

import uuid

from apps.inventory_assets.models import AssetCategory
from core.api.exceptions import DomainRuleViolation


def assert_parent_usable(parent_id: uuid.UUID) -> None:
    """Refuse a parent that is missing, deleted or another school's, all with one answer."""
    if not AssetCategory.objects.alive().filter(pk=parent_id).exists():
        raise DomainRuleViolation({"parent_id": "Choose an existing category."})


def _assert_not_below(parent_id: uuid.UUID, category_id: uuid.UUID) -> None:
    """Refuse ``parent_id`` when it is ``category_id`` or one of its descendants."""
    parents = dict(AssetCategory.objects.values_list("pk", "parent_id"))
    ancestor: uuid.UUID | None = parent_id
    seen: set[uuid.UUID] = set()
    while ancestor is not None and ancestor not in seen:
        if ancestor == category_id:
            raise DomainRuleViolation(
                {"parent_id": "A category cannot sit under itself or one of its subcategories."}
            )
        seen.add(ancestor)
        ancestor = parents.get(ancestor)


def lock_for_update(category_id: uuid.UUID, changes: dict) -> AssetCategory:
    """Lock every category of the school, since a cycle takes two moves on different rows.

    The tree is read after the lock, so a move committed meanwhile is seen.
    """
    # `no_key`: a plain FOR UPDATE would block, and could deadlock with, creating a subcategory.
    list(
        AssetCategory.objects.select_for_update(no_key=True)
        .order_by("pk")
        .values_list("pk", flat=True)
    )
    parent_id = changes.get("parent_id")
    if parent_id is not None:
        assert_parent_usable(parent_id)
        _assert_not_below(parent_id, category_id)
    return AssetCategory.objects.get(pk=category_id)
