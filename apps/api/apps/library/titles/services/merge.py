"""Merge a duplicate title into the one the library keeps."""

from __future__ import annotations

from uuid import UUID

from django.db import transaction
from django.utils import timezone

from apps.library.models import BookCopy, BookTitle
from apps.library.titles.services.titles import recount_title
from core.api.exceptions import Conflict, DomainRuleViolation

TITLE_CHANGED = "One of these titles was merged or deleted meanwhile. Reload and try again."
COPIES_CHANGED = "A copy was added to one of these titles meanwhile. Try again."


@transaction.atomic
def merge_titles(*, target_id: UUID, source_id: UUID, actor_id: UUID) -> BookTitle:
    """Move every copy of `source_id` to `target_id` and soft-delete the source.

    The target's own fields do not change. Loans and fines name the copy, so they follow it.
    The source keeps a link to the target, which the catalogue import follows.
    """
    if target_id == source_id:
        raise DomainRuleViolation({"source_id": "A title cannot be merged into itself."})
    # The module's lock order: copies, then titles, each in key order. Evaluated for its locks.
    locked = set(
        BookCopy.objects.select_for_update()
        .filter(book_title_id__in=(target_id, source_id))
        .order_by("pk")
        .values_list("pk", flat=True)
    )
    titles = {
        title.pk: title
        for title in BookTitle.objects.alive()
        .select_for_update()
        .filter(pk__in=(target_id, source_id))
        .order_by("pk")
    }
    if len(titles) != 2:
        raise Conflict(TITLE_CHANGED)
    # Adding a copy holds its title, so one added before that lock was granted shows up here.
    moving = BookCopy.objects.filter(book_title_id=source_id)
    if not locked.issuperset(moving.values_list("pk", flat=True)):
        raise Conflict(COPIES_CHANGED)

    now = timezone.now()
    moving.update(book_title_id=target_id, updated_by=actor_id, updated_at=now)
    for title_id in (target_id, source_id):
        recount_title(title_id=title_id)
    source = titles[source_id]
    source.deleted_at = now
    source.merged_into_id = target_id
    source.updated_by = actor_id
    source.save(update_fields=["deleted_at", "merged_into", "updated_by", "updated_at"])
    # Titles merged into the source earlier, so a link never leads to another link.
    BookTitle.objects.filter(merged_into_id=source_id).update(
        merged_into_id=target_id, updated_by=actor_id, updated_at=now
    )
    return BookTitle.objects.select_related("cover_file").get(pk=target_id)
