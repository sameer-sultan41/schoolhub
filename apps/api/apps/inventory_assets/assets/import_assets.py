"""Creating assets from the rows of an uploaded spreadsheet (inventory-assets.md §20)."""

from __future__ import annotations

import uuid
from collections import defaultdict
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass
from typing import Any

from django.db import DataError, IntegrityError

from apps.inventory_assets.assets.serializers import AssetSerializer
from apps.inventory_assets.assets.services import prepare_new_asset, refuse_duplicate_tag
from apps.inventory_assets.models import AssetCategory
from apps.inventory_assets.references import UNKNOWN_CAMPUS
from apps.school_organization.models import Campus
from apps.school_organization.services import campuses_by_code
from core.api.exceptions import DomainRuleViolation
from core.audit.services import record_system_audit
from core.imports.tabular import ROW_NUMBER_KEY
from core.rbac.models import User
from core.rbac.permissions import scope_queryset
from core.tenancy.context import tenant_atomic

IMPORT_KEY = "inventory.asset.import"
IMPORT_JOB = "import.assets"
MAX_IMPORT_BYTES = 5 * 1024 * 1024
MAX_IMPORT_ROWS = 1000

REQUIRED_COLUMNS = ("name", "category", "campus_code")
# Read as they are: the serializer field of the same name checks each one.
PLAIN_COLUMNS = (
    "asset_tag",
    "name",
    "serial_no",
    "condition",
    "purchase_date",
    "purchase_cost",
    "warranty_expiry",
)
COLUMNS = (*PLAIN_COLUMNS, "category", "campus_code")
# PostgreSQL stores it in neither text nor jsonb, so no issue may repeat a cell that holds one.
NUL = "\x00"
UNREADABLE_CELL = "This cell holds a character that cannot be saved. Type the value again."
# The columns a refusal names, where the serializer's or a rule's field is called otherwise.
COLUMN_OF = {"asset_category_id": "category", "campus_id": "campus_code"}

type Row = Mapping[str, str]
type Issues = dict[str, str]


def _path_key(value: str) -> str:
    """`Parent / Child` however it is spaced and capitalised."""
    return "/".join(part.strip() for part in value.lower().split("/"))


class CategoryLookup:
    """The school's live categories by name, and by parent and name; loaded once per file."""

    def __init__(self) -> None:
        self._ids: dict[str, set[uuid.UUID]] = defaultdict(set)
        categories = AssetCategory.objects.alive().values_list("pk", "name", "parent__name")
        for pk, name, parent_name in categories:
            self._ids[_path_key(name)].add(pk)
            if parent_name is not None:
                self._ids[_path_key(f"{parent_name}/{name}")].add(pk)

    def resolve(self, value: str) -> uuid.UUID:
        """The one category ``value`` names; `ValueError` says why there is not one."""
        matches = self._ids.get(_path_key(value), set())
        if not matches:
            raise ValueError(f"No asset category is called '{value}'.")
        if len(matches) > 1:
            raise ValueError(
                f"More than one asset category is called '{value}'. Write it as 'Parent / Child'."
            )
        (category_id,) = matches
        return category_id


@dataclass(frozen=True)
class _Importer:
    tenant_id: uuid.UUID
    user: User
    categories: CategoryLookup
    campus_ids: Mapping[str, uuid.UUID]
    # Every tag the file gives, in upper case, whether or not its row is saved.
    typed_tags: frozenset[str]

    def create(self, row: Row) -> Issues:
        """Create the row's asset, or say what is wrong with each column.

        Its own transaction, so a refused row leaves neither an asset nor a used tag number.
        """
        try:
            with tenant_atomic(self.tenant_id):
                fields, issues = self._read(row)
                serializer = AssetSerializer(data=fields)
                if not serializer.is_valid():
                    for field, messages in serializer.errors.items():
                        # An unresolved campus has its own, more exact issue already.
                        issues.setdefault(COLUMN_OF.get(field, field), str(messages[0]))
                if issues:
                    return issues
                message = prepare_new_asset(
                    serializer.validated_data,
                    tenant_id=self.tenant_id,
                    user=self.user,
                    permission=IMPORT_KEY,
                    reserved_tags=self.typed_tags,
                )
                with refuse_duplicate_tag(message):
                    asset = serializer.save(
                        tenant_id=self.tenant_id, created_by=self.user.pk, updated_by=self.user.pk
                    )
                record_system_audit(
                    self.tenant_id,
                    "create",
                    asset,
                    context=serializer.data,
                    actor_id=self.user.pk,
                )
        except DomainRuleViolation as exc:
            return _rule_issues(exc)
        except DataError, IntegrityError:
            return {"non_field": "This row could not be saved. Check its values."}
        return {}

    def _read(self, row: Row) -> tuple[dict[str, Any], Issues]:
        cells = {column: _cell(row, column) for column in COLUMNS}
        issues = {column: "Enter a value." for column in REQUIRED_COLUMNS if not cells[column]}
        unreadable = [column for column, value in cells.items() if NUL in value]
        issues |= dict.fromkeys(unreadable, UNREADABLE_CELL)
        cells |= dict.fromkeys(unreadable, "")
        fields: dict[str, Any] = {
            column: value for column in PLAIN_COLUMNS if (value := cells[column])
        }
        if category := cells["category"]:
            try:
                fields["asset_category_id"] = self.categories.resolve(category)
            except ValueError as exc:
                issues["category"] = str(exc)
        if campus_code := cells["campus_code"]:
            if campus_id := self.campus_ids.get(campus_code):
                fields["campus_id"] = campus_id
            else:
                issues["campus_code"] = UNKNOWN_CAMPUS
        return fields, issues


def _cell(row: Row, column: str) -> str:
    return row.get(column, "").strip()


def _tag_key(row: Row) -> str:
    """The row's tag as the unique constraint compares it."""
    return _cell(row, "asset_tag").upper()


def _rule_issues(exc: DomainRuleViolation) -> Issues:
    if not isinstance(exc.detail, dict):
        return {"non_field": str(exc.detail)}
    return {
        COLUMN_OF.get(str(field), str(field)): str(detail) for field, detail in exc.detail.items()
    }


def _split_repeated_tags(rows: Iterable[Row]) -> tuple[list[Row], list[Row]]:
    """The rows to create, and those whose tag an earlier row of the file has."""
    seen: set[str] = set()
    kept: list[Row] = []
    repeated: list[Row] = []
    for row in rows:
        tag = _tag_key(row)
        if tag and tag in seen:
            repeated.append(row)
            continue
        seen.add(tag)
        kept.append(row)
    return kept, repeated


def _campus_ids(codes: Iterable[str], *, tenant_id: uuid.UUID, user: User) -> dict[str, uuid.UUID]:
    """The campuses the user may import to, by code; one out of reach is left out, as unknown."""
    found = campuses_by_code(codes, tenant_id=tenant_id).values()
    campuses = Campus.objects.filter(pk__in=[campus.pk for campus in found])
    in_reach = scope_queryset(campuses, user, permission=IMPORT_KEY, campus_field="id")
    return dict(in_reach.values_list("code", "pk"))


def import_rows(
    rows: list[dict[str, str]],
    *,
    tenant_id: uuid.UUID,
    actor_id: uuid.UUID,
    on_row: Callable[[int], None],
) -> dict[str, Any]:
    """Create an asset for each good row; the result lists what is wrong with the others."""
    codes = {code for row in rows if (code := _cell(row, "campus_code")) and NUL not in code}
    with tenant_atomic(tenant_id):
        user = User.objects.get(pk=actor_id)
        importer = _Importer(
            tenant_id=tenant_id,
            user=user,
            categories=CategoryLookup(),
            campus_ids=_campus_ids(codes, tenant_id=tenant_id, user=user),
            typed_tags=frozenset(tag for row in rows if (tag := _tag_key(row))),
        )
    kept, repeated = _split_repeated_tags(rows)
    refused = [
        (row, {"asset_tag": "An earlier row of this file has the same tag."}) for row in repeated
    ]
    for done, row in enumerate(kept, start=len(repeated) + 1):
        if issues := importer.create(row):
            refused.append((row, issues))
        on_row(done)
    refused.sort(key=lambda item: int(item[0][ROW_NUMBER_KEY]))
    return {
        "total": len(rows),
        "succeeded": len(rows) - len(refused),
        "failed": len(refused),
        "errors": [
            {"row": row[ROW_NUMBER_KEY], "field": field, "issue": issue}
            for row, issues in refused
            for field, issue in issues.items()
        ],
    }
