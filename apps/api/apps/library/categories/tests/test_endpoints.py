from __future__ import annotations

from apps.library.categories.viewset import BookCategoryViewSet
from apps.library.models import BookCategory
from apps.library.tests.base import LibraryAPITestCase
from apps.library.tests.factories import make_audit, make_category, make_title
from core.audit.models import AuditLog
from core.tenancy.context import tenant_context

CATEGORIES = "/api/v1/book-categories"


def detail(category) -> str:
    return f"{CATEGORIES}/{category.pk}"


class BookCategoryTests(LibraryAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()

    def post(self, **body):
        return self.client.post(CATEGORIES, body, format="json")

    def move(self, category, parent):
        body = {"parent_id": str(parent.pk) if parent else None}
        return self.client.patch(detail(category), body, format="json")

    def test_create_stores_the_school_the_actor_and_an_audit_row(self) -> None:
        parent = make_category(self.tenant)

        response = self.post(name="  Science   fiction ", parent_id=str(parent.pk))

        self.assertEqual(response.status_code, 201)
        with tenant_context(self.tenant.id):
            category = BookCategory.objects.get(pk=response.json()["data"]["id"])
            audited = AuditLog.objects.filter(resource_id=category.pk, action="create").count()
        self.assertEqual(category.name, "Science fiction")
        self.assertEqual(category.parent_id, parent.pk)
        self.assertEqual(category.tenant_id, self.tenant.pk)
        self.assertEqual(category.created_by, self.user.pk)
        self.assertEqual(audited, 1)

    def test_unset_description_is_empty_and_null_is_refused(self) -> None:
        unset = self.post(name="Science")
        refused = self.post(name="Physics", description=None)

        self.assertEqual(unset.json()["data"]["description"], "")
        self.assertEqual(refused.status_code, 400)
        self.assertEqual(self.field_errors(refused), {"description"})

    def test_duplicate_name_is_refused_under_one_parent_only(self) -> None:
        top = make_category(self.tenant, name="Science")
        make_category(self.tenant, name="Physics", parent=top)

        at_top = self.post(name="Science")
        beside = self.post(name="Physics", parent_id=str(top.pk))
        elsewhere = self.post(name="Physics")

        for refused in (at_top, beside):
            self.assertEqual(refused.status_code, 400)
            self.assertEqual(self.field_errors(refused), {"name"})
        self.assertEqual(elsewhere.status_code, 201)

    def test_deleted_name_can_be_used_again(self) -> None:
        category = make_category(self.tenant, name="Science")

        self.assertEqual(self.client.delete(detail(category)).status_code, 204)

        self.assertEqual(self.post(name="Science").status_code, 201)

    def test_category_cycle_refused(self) -> None:
        top = make_category(self.tenant)
        middle = make_category(self.tenant, parent=top)
        bottom = make_category(self.tenant, parent=middle)

        for parent in (top, middle, bottom):
            response = self.move(top, parent)
            self.assertEqual(response.status_code, 400)
            self.assertEqual(self.field_errors(response), {"parent_id"})

        with tenant_context(self.tenant.id):
            self.assertIsNone(BookCategory.objects.get(pk=top.pk).parent_id)
        self.assertEqual(self.move(bottom, top).status_code, 200)
        self.assertEqual(self.move(bottom, None).status_code, 200)

    def test_deleted_parent_is_refused(self) -> None:
        parent = make_category(self.tenant)
        child = make_category(self.tenant)
        self.client.delete(detail(parent))

        for response in (self.post(name="New", parent_id=str(parent.pk)), self.move(child, parent)):
            self.assertEqual(response.status_code, 400)
            self.assertEqual(self.field_errors(response), {"parent_id"})

    def test_category_of_an_open_stock_audit_cannot_be_deleted(self) -> None:
        category = make_category(self.tenant)
        audit = make_audit(self.tenant, book_category=category)

        self.assertEqual(self.client.delete(detail(category)).status_code, 409)

        response = self.client.post(f"/api/v1/stock-audits/{audit.pk}:close", {}, format="json")
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(self.client.delete(detail(category)).status_code, 204)

    def test_delete_category_in_use_returns_409(self) -> None:
        parent = make_category(self.tenant)
        child = make_category(self.tenant, parent=parent)
        title = make_title(self.tenant, book_category=child)

        self.assertEqual(self.client.delete(detail(parent)).status_code, 409)
        self.assertEqual(self.client.delete(detail(child)).status_code, 409)

        self.client.delete(f"/api/v1/book-titles/{title.pk}")
        self.assertEqual(self.client.delete(detail(child)).status_code, 204)
        self.assertEqual(self.client.delete(detail(parent)).status_code, 204)

    def test_categories_with_the_same_name_page_apart(self) -> None:
        top = make_category(self.tenant, name="Physics")
        nested = make_category(self.tenant, name="Physics", parent=top)

        self.assert_ties_page_apart(CATEGORIES, BookCategoryViewSet, [top, nested])

    def test_list_filters_by_parent_and_searches_by_name(self) -> None:
        parent = make_category(self.tenant, name="Science")
        child = make_category(self.tenant, name="Physics", parent=parent)

        for query in ({"parent_id": str(parent.pk)}, {"search": "phys"}):
            rows = self.client.get(CATEGORIES, query).json()["data"]
            self.assertEqual([row["id"] for row in rows], [str(child.pk)])


class BookCategoryPermissionTests(LibraryAPITestCase):
    def test_each_method_needs_its_own_key(self) -> None:
        category = make_category(self.tenant)
        self.assertEqual(self.client.get(CATEGORIES).status_code, 403)

        self.allow("library.book.view")

        self.assertEqual(self.client.get(CATEGORIES).status_code, 200)
        body = {"name": "New"}
        self.assertEqual(self.client.post(CATEGORIES, body, format="json").status_code, 403)
        self.assertEqual(self.client.patch(detail(category), body, format="json").status_code, 403)
        self.assertEqual(self.client.delete(detail(category)).status_code, 403)

        self.allow("library.book.create")
        self.assertEqual(self.client.post(CATEGORIES, body, format="json").status_code, 201)
        self.assertEqual(self.client.delete(detail(category)).status_code, 403)
