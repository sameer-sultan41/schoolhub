"""Business rules for `book_categories`: the tree has no cycles, and a used category stays."""

from __future__ import annotations

from collections import defaultdict
from uuid import UUID

from rest_framework.exceptions import ValidationError

from apps.library.duplicates import duplicates_as_field_errors
from apps.library.models import BookCategory, BookTitle, StockAudit, StockAuditStatus
from core.api.exceptions import Conflict


def lock_category(category: BookCategory, *, field: str) -> None:
    """Hold a category a new row will point at, so it cannot be deleted before that row exists."""
    if BookCategory.objects.alive().select_for_update().filter(pk=category.pk).first() is None:
        raise ValidationError({field: ["This category no longer exists."]})


def _lock_tree() -> dict[UUID, UUID | None]:
    """Lock every category and map each to its parent. In id order, so two callers queue."""
    tree = BookCategory.objects.alive().select_for_update().order_by("pk")
    return dict(tree.values_list("pk", "parent_id"))


def subtree_ids(category_id: UUID) -> set[UUID]:
    """The category and everything nested under it."""
    children: dict[UUID | None, list[UUID]] = defaultdict(list)
    for pk, parent_id in BookCategory.objects.alive().values_list("pk", "parent_id"):
        children[parent_id].append(pk)
    found = {category_id}
    pending = [category_id]
    while pending:
        nested = children.pop(pending.pop(), [])
        found.update(nested)
        pending.extend(nested)
    return found


def create_category(**fields) -> BookCategory:
    parent = fields.get("parent")
    if parent is not None:
        lock_category(parent, field="parent_id")
    with duplicates_as_field_errors():
        return BookCategory.objects.create(**fields)


def update_category(category: BookCategory, **fields) -> BookCategory:
    parent = fields.get("parent")
    if parent is not None:
        # The whole tree: two moves that are each fine alone can form a cycle together.
        _assert_no_cycle(_lock_tree(), category_id=category.pk, parent_id=parent.pk)
    for name, value in fields.items():
        setattr(category, name, value)
    with duplicates_as_field_errors():
        category.save(update_fields=[*fields, "updated_at"])
    return category


def _assert_no_cycle(
    parents: dict[UUID, UUID | None], *, category_id: UUID, parent_id: UUID
) -> None:
    if parent_id not in parents:
        raise ValidationError({"parent_id": ["This category no longer exists."]})
    ancestor: UUID | None = parent_id
    while ancestor is not None:
        if ancestor == category_id:
            raise ValidationError(
                {"parent_id": ["A category cannot sit under itself or its own subcategory."]}
            )
        ancestor = parents.pop(ancestor, None)


def assert_category_unused(category: BookCategory) -> None:
    """Refuse deleting a category that titles, subcategories or an open stock audit name."""
    lock_category(category, field="non_field")
    if BookCategory.objects.alive().filter(parent=category).exists():
        raise Conflict("This category has subcategories. Move or delete them first.")
    if BookTitle.objects.alive().filter(book_category=category).exists():
        raise Conflict("Titles still use this category. Move them to another one first.")
    # Starting an audit locks the category too, so none can open while this one is deleted.
    audits = StockAudit.objects.alive().filter(book_category=category)
    if audits.filter(status=StockAuditStatus.OPEN).exists():
        raise Conflict("An open stock audit covers this category. Close the audit first.")
