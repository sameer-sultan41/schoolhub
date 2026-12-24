"""`POST /book-titles/{id}:merge`."""

from __future__ import annotations

import uuid

from django.utils import timezone

from apps.library.copies.services import set_copy_status, update_copy
from apps.library.models import BookCopy, BookIssue, BookTitle, CopyStatus
from apps.library.tests.base import LibraryAPITestCase
from apps.library.tests.factories import (
    disable_feature,
    grant,
    make_campus,
    make_copy,
    make_loan,
    make_member,
    make_title,
)
from apps.library.titles.services import merge_titles
from core.api.exceptions import Conflict
from core.audit.models import AuditLog
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

KEYS = ("library.book.view", "library.book.update")


class MergeTitlesTests(LibraryAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.target = make_title(self.tenant, title="Physics", isbn="9780306406157")
        self.source = make_title(self.tenant, title="Physics (dup)", publisher="Oxford")

    def merge(self, source_id, target=None):
        target = target or self.target
        return self.client.post(
            f"/api/v1/book-titles/{target.pk}:merge", {"source_id": str(source_id)}, format="json"
        )

    def stored(self, title: BookTitle) -> BookTitle:
        with tenant_context(self.tenant.id):
            return BookTitle.objects.get(pk=title.pk)

    def title_of(self, copy: BookCopy) -> uuid.UUID:
        with tenant_context(self.tenant.id):
            return BookCopy.objects.values_list("book_title_id", flat=True).get(pk=copy.pk)

    def service_merge(self) -> None:
        with tenant_context(self.tenant.id):
            merge_titles(target_id=self.target.pk, source_id=self.source.pk, actor_id=self.user.pk)

    def test_merge_moves_copies_and_soft_deletes_source(self) -> None:
        self.allow(*KEYS)
        make_copy(self.target)
        moved = [
            make_copy(self.source, status=status)
            for status in (CopyStatus.AVAILABLE, CopyStatus.WITHDRAWN, CopyStatus.LOST)
        ]

        response = self.merge(self.source.pk)

        self.assertEqual(response.status_code, 200, response.content)
        body = response.json()["data"]
        self.assertEqual((body["id"], body["title"]), (str(self.target.pk), "Physics"))
        self.assertEqual((body["total_copies"], body["available_copies"]), (2, 2))
        self.assertEqual({self.title_of(copy) for copy in moved}, {self.target.pk})
        target, source = self.stored(self.target), self.stored(self.source)
        self.assertEqual((target.publisher, target.isbn), ("", "9780306406157"))
        self.assertIsNotNone(source.deleted_at)
        self.assertEqual((source.merged_into_id, source.updated_by), (target.pk, self.user.pk))
        self.assertEqual((source.total_copies, source.available_copies), (0, 0))

    def test_merge_audits_both_titles(self) -> None:
        self.allow(*KEYS)

        self.merge(self.source.pk)

        with tenant_context(self.tenant.id):
            merged = AuditLog.objects.get(resource_id=self.target.pk)
            deleted = AuditLog.objects.get(resource_id=self.source.pk)
        self.assertEqual(merged.action, "merge")
        self.assertEqual(merged.after["merged_from_id"], str(self.source.pk))
        self.assertEqual(deleted.action, "delete")
        self.assertEqual(deleted.before["title"], "Physics (dup)")
        self.assertEqual(deleted.after, {"merged_into_id": str(self.target.pk)})

    def test_an_open_loan_follows_its_copy(self) -> None:
        self.allow(*KEYS, "library.issue.view", "library.member.view")
        copy = make_copy(self.source, status=CopyStatus.ISSUED)
        loan = make_loan(make_member(self.tenant), copy)

        self.assertEqual(self.merge(self.source.pk).status_code, 200)

        with tenant_context(self.tenant.id):
            stored = BookIssue.objects.select_related("book_copy").get(pk=loan.pk)
        self.assertEqual(stored.book_copy.book_title_id, self.target.pk)
        target = self.stored(self.target)
        self.assertEqual((target.total_copies, target.available_copies), (1, 0))

    def test_merge_into_self_refused(self) -> None:
        self.allow(*KEYS)
        copy = make_copy(self.target)

        response = self.merge(self.target.pk)

        self.assertEqual(response.status_code, 422)
        self.assertEqual(self.field_errors(response), {"source_id"})
        self.assertIsNone(self.stored(self.target).deleted_at)
        self.assertEqual(self.title_of(copy), self.target.pk)

    def test_unknown_or_deleted_titles_are_404(self) -> None:
        self.allow(*KEYS)
        with tenant_context(self.tenant.id):
            BookTitle.objects.filter(pk=self.source.pk).update(deleted_at=timezone.now())

        self.assertEqual(self.merge(uuid.uuid4()).status_code, 404)
        self.assertEqual(self.merge(self.source.pk).status_code, 404)
        self.assertEqual(self.merge(self.target.pk, target=self.source).status_code, 404)

    def test_missing_or_malformed_source_is_a_field_error(self) -> None:
        self.allow(*KEYS)
        url = f"/api/v1/book-titles/{self.target.pk}:merge"

        for body in ({}, {"source_id": None}, {"source_id": "x"}):
            with self.subTest(body=body):
                response = self.client.post(url, body, format="json")
                self.assertEqual(response.status_code, 400)
                self.assertEqual(self.field_errors(response), {"source_id"})

    def test_merge_needs_the_update_key(self) -> None:
        self.allow("library.book.view", "library.book.create", "library.book.delete")

        self.assertEqual(self.merge(self.source.pk).status_code, 403)
        self.assertIsNone(self.stored(self.source).deleted_at)

    def test_campus_scoped_editor_merges_titles_as_they_edit_them(self) -> None:
        campus = make_campus(self.tenant)
        grant(self.user, *KEYS, scope=RecordScope.CAMPUS, scope_ref=campus.pk)

        self.assertEqual(self.merge(self.source.pk).status_code, 200)

    def test_module_off(self) -> None:
        self.allow(*KEYS)
        disable_feature(self.tenant, "module.library")

        response = self.merge(self.source.pk)

        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json()["error"]["code"], "module_disabled")

    def test_title_deleted_since_it_was_read_is_a_conflict(self) -> None:
        with tenant_context(self.tenant.id):
            BookTitle.objects.filter(pk=self.source.pk).update(deleted_at=timezone.now())

        with self.assertRaises(Conflict):
            self.service_merge()

    def test_copy_edit_read_before_a_merge_does_not_undo_it(self) -> None:
        stale = make_copy(self.source)
        self.service_merge()

        with tenant_context(self.tenant.id):
            update_copy(
                stale, shelf_location="B-4", book_title=self.source, updated_by=self.user.pk
            )

        self.assertEqual(self.title_of(stale), self.target.pk)

    def test_status_change_read_before_a_merge_recounts_the_kept_title(self) -> None:
        stale = make_copy(self.source)
        self.service_merge()

        with tenant_context(self.tenant.id):
            set_copy_status(copy=stale, status=CopyStatus.LOST, actor_id=self.user.pk)

        target = self.stored(self.target)
        self.assertEqual((target.total_copies, target.available_copies), (0, 0))
