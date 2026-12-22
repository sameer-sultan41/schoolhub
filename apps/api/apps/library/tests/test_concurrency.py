"""Two transactions writing one catalogue at the same moment (L30, L52).

`TransactionTestCase`: one transaction stays open on this connection while a second one runs on
another thread, and `pg_locks` shows when the second is waiting.
"""

from __future__ import annotations

import time
from collections.abc import Callable
from concurrent.futures import Future, ThreadPoolExecutor

from django.db import connection, connections
from django.test import TransactionTestCase
from rest_framework.exceptions import APIException, ValidationError

from apps.library.categories.services import update_category
from apps.library.copies.services import create_copy, set_copy_status
from apps.library.models import BookCategory, BookCopy, BookTitle, CopyStatus
from apps.library.tests.factories import (
    TenantFactory,
    UserFactory,
    make_category,
    make_copy,
    make_title,
)
from apps.library.titles.services import assert_title_has_no_copies, create_title
from core.api.exceptions import Conflict
from core.tenancy.context import tenant_atomic

LOCK_WAIT_SECONDS = 10
LOCK_POLL_SECONDS = 0.05


class CatalogueConcurrencyTests(TransactionTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        self.user = UserFactory(tenant=self.tenant)
        with tenant_atomic(self.tenant.id):
            self.title = make_title(self.tenant)

    def race(self, first: Callable[[], object], second: Callable[[], object]) -> object:
        """Run `second` while `first` is uncommitted; return its result, or the refusal it got."""

        def contender() -> object:
            try:
                with tenant_atomic(self.tenant.id):
                    return second()
            except APIException as refusal:
                return refusal
            finally:
                connections.close_all()  # this thread's own connection

        with ThreadPoolExecutor(max_workers=1) as pool:
            with tenant_atomic(self.tenant.id):
                first()
                contending = pool.submit(contender)
                self.wait_until_blocked(contending)
            return contending.result(timeout=LOCK_WAIT_SECONDS)

    def wait_until_blocked(self, contending: Future) -> None:
        deadline = time.monotonic() + LOCK_WAIT_SECONDS
        while time.monotonic() < deadline:
            with connection.cursor() as cursor:
                cursor.execute("SELECT count(*) FROM pg_locks WHERE NOT granted")
                (waiting,) = cursor.fetchone()
            if waiting:
                return
            self.assertFalse(contending.done(), "the second transaction never waited")
            time.sleep(LOCK_POLL_SECONDS)
        self.fail("the second transaction never waited on a lock")

    def assert_field_refused(self, outcome: object, field: str) -> None:
        self.assertIsInstance(outcome, ValidationError)
        self.assertEqual(set(outcome.detail), {field})

    def add_copy(self, title: BookTitle | None = None, **fields) -> BookCopy:
        return create_copy(book_title=title or self.title, tenant=self.tenant, **fields)

    def test_concurrent_duplicates_are_field_errors(self) -> None:
        with tenant_atomic(self.tenant.id):
            other = make_title(self.tenant)

        isbn = {"tenant": self.tenant, "title": "T", "authors": "A", "isbn": "0306406152"}
        self.assert_field_refused(
            self.race(lambda: create_title(**isbn), lambda: create_title(**isbn)), "isbn"
        )
        self.assert_field_refused(
            self.race(
                lambda: self.add_copy(accession_no="OLD 17"),
                lambda: self.add_copy(other, accession_no="old 17"),
            ),
            "accession_no",
        )
        self.assert_field_refused(
            self.race(
                lambda: self.add_copy(accession_no="X1", barcode="BC"),
                lambda: self.add_copy(other, accession_no="X2", barcode="bc"),
            ),
            "barcode",
        )

    def test_generated_number_typed_by_a_concurrent_request_is_replaced(self) -> None:
        with tenant_atomic(self.tenant.id):
            other = make_title(self.tenant)

        copy = self.race(
            lambda: self.add_copy(accession_no="ACC-000001"),
            lambda: self.add_copy(other),
        )

        self.assertIsInstance(copy, BookCopy)
        self.assertEqual(copy.accession_no, "ACC-000002")

    def test_concurrent_status_changes_are_both_counted(self) -> None:
        with tenant_atomic(self.tenant.id):
            copies = [make_copy(self.title) for _ in range(3)]

        def lose(copy: BookCopy) -> Callable[[], object]:
            return lambda: set_copy_status(copy=copy, status=CopyStatus.LOST, actor_id=self.user.pk)

        self.race(lose(copies[0]), lose(copies[1]))

        with tenant_atomic(self.tenant.id):
            title = BookTitle.objects.get(pk=self.title.pk)
        self.assertEqual((title.total_copies, title.available_copies), (1, 1))

    def test_title_delete_waits_for_a_copy_being_added(self) -> None:
        outcome = self.race(self.add_copy, lambda: assert_title_has_no_copies(self.title))

        self.assertIsInstance(outcome, Conflict)

    def test_two_moves_cannot_form_a_cycle(self) -> None:
        with tenant_atomic(self.tenant.id):
            one = make_category(self.tenant)
            two = make_category(self.tenant)

        def move(category: BookCategory, parent: BookCategory) -> Callable[[], object]:
            return lambda: update_category(category, parent=parent)

        self.assert_field_refused(self.race(move(one, two), move(two, one)), "parent_id")
