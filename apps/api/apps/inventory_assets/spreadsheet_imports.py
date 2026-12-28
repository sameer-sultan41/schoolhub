"""What the asset and the stock item import share: the upload, and one record per good row."""

from __future__ import annotations

import base64
import uuid
from abc import ABC, abstractmethod
from collections import defaultdict
from collections.abc import Callable, Iterable, Mapping
from typing import Any, ClassVar

from django.db import DataError, IntegrityError
from rest_framework import serializers
from rest_framework.request import Request
from rest_framework.response import Response

from apps.inventory_assets.models import AssetCategory
from apps.inventory_assets.references import UNKNOWN_CAMPUS
from apps.school_organization.models import Campus
from apps.school_organization.services import campuses_by_code
from core.api.exceptions import DomainRuleViolation
from core.api.viewsets import ActionResponse
from core.audit.services import record_audit
from core.imports.tabular import (
    ROW_NUMBER_KEY,
    ImportFileError,
    TooManyRowsError,
    parse_rows,
    read_import_file,
)
from core.jobs.services import create_job, enqueue_job
from core.rbac.models import User
from core.rbac.permissions import scope_queryset
from core.tenancy.context import tenant_atomic

MAX_IMPORT_ROWS = 1000

# PostgreSQL stores it in neither text nor jsonb, so no issue may repeat a cell that holds one.
NUL = "\x00"
UNREADABLE_CELL = "This cell holds a character that cannot be saved. Type the value again."
# The columns a refusal names, where the serializer's or a rule's field is called otherwise.
COLUMN_OF = {"asset_category_id": "category", "campus_id": "campus_code"}

type Row = Mapping[str, str]
type Issues = dict[str, str]


class ImportFileSerializer(serializers.Serializer):
    """An import's multipart body: the file is read once, by the job, and not stored."""

    file = serializers.FileField(help_text="CSV (UTF-8) or .xlsx, at most 1,000 rows.")


def queue_import(request: Request, *, job_type: str, task: Any) -> Response:
    """Start ``task`` on the request's file, and answer 202 with its job."""
    serializer = ImportFileSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    upload = serializer.validated_data["file"]
    content = read_import_file(upload)
    _refuse_too_many_rows(filename=upload.name, content=content)
    job = create_job(
        tenant_id=request.tenant.pk,
        job_type=job_type,
        payload={
            "filename": upload.name,
            "content_base64": base64.b64encode(content).decode(),
        },
        actor_id=request.user.pk,
    )
    enqueue_job(job=job, task=task)
    record_audit(request, "import", job, after={"job_id": str(job.pk), "filename": upload.name})
    return ActionResponse.accepted(str(job.pk), message="Import queued.")


def _refuse_too_many_rows(*, filename: str, content: bytes) -> None:
    """Reads no further than the limit: a small .xlsx can unpack to millions of rows."""
    try:
        parse_rows(filename=filename, data=content, max_rows=MAX_IMPORT_ROWS)
    except TooManyRowsError as exc:
        raise DomainRuleViolation(
            {"file": f"Import at most {MAX_IMPORT_ROWS} rows at a time; split the file."}
        ) from exc
    except ImportFileError:
        # The job reports why the file cannot be read.
        return


def cell(row: Row, column: str) -> str:
    return row.get(column, "").strip()


class RowImporter(ABC):
    """Creates one record per row, each in its own transaction, so good rows stay."""

    permission: ClassVar[str]
    serializer_class: ClassVar[type[serializers.ModelSerializer]]
    required_columns: ClassVar[tuple[str, ...]]
    # Read as they are: the serializer field of the same name checks each one.
    plain_columns: ClassVar[tuple[str, ...]]
    # The column no two rows may share a value in, by `repeat_key`.
    unique_column: ClassVar[str]
    repeated_message: ClassVar[str]

    def __init__(
        self, rows: list[dict[str, str]], *, tenant_id: uuid.UUID, actor_id: uuid.UUID
    ) -> None:
        self.rows = rows
        self.tenant_id = tenant_id
        with tenant_atomic(tenant_id):
            self.user = User.objects.get(pk=actor_id)
            self.categories = CategoryLookup()
            self.campus_ids = _campuses_in_reach(
                rows, tenant_id=tenant_id, user=self.user, permission=self.permission
            )

    @classmethod
    def columns(cls) -> tuple[str, ...]:
        return (*cls.plain_columns, "category", "campus_code")

    @abstractmethod
    def repeat_key(self, row: Row) -> str | tuple[str, ...]:
        """The row's value as its unique constraint compares it; blank when it has none."""

    @abstractmethod
    def save(self, serializer: serializers.ModelSerializer) -> None:
        """Check the module's rules, then create and audit the record of a valid row."""

    def run(self, on_row: Callable[[int], None]) -> dict[str, Any]:
        """Create a record for each good row; the result lists what is wrong with the others."""
        kept, repeated = self._split_repeated()
        refused = [(row, {self.unique_column: self.repeated_message}) for row in repeated]
        for done, row in enumerate(kept, start=len(repeated) + 1):
            if issues := self._create(row):
                refused.append((row, issues))
            on_row(done)
        refused.sort(key=lambda item: int(item[0][ROW_NUMBER_KEY]))
        return {
            "total": len(self.rows),
            "succeeded": len(self.rows) - len(refused),
            "failed": len(refused),
            "errors": [
                {"row": row[ROW_NUMBER_KEY], "field": field, "issue": issue}
                for row, issues in refused
                for field, issue in issues.items()
            ],
        }

    def _create(self, row: Row) -> Issues:
        """Create the row's record, or say what is wrong with each column.

        Its own transaction, so a refused row leaves nothing behind, a used number included.
        """
        try:
            with tenant_atomic(self.tenant_id):
                fields, issues = self._read(row)
                serializer = self.serializer_class(data=fields)
                if not serializer.is_valid():
                    for field, messages in serializer.errors.items():
                        # An unresolved campus has its own, more exact issue already.
                        issues.setdefault(COLUMN_OF.get(field, field), str(messages[0]))
                if issues:
                    return issues
                self.save(serializer)
        except DomainRuleViolation as exc:
            return _rule_issues(exc)
        except DataError, IntegrityError:
            return {"non_field": "This row could not be saved. Check its values."}
        return {}

    def _read(self, row: Row) -> tuple[dict[str, Any], Issues]:
        cells = {column: cell(row, column) for column in self.columns()}
        issues = {column: "Enter a value." for column in self.required_columns if not cells[column]}
        unreadable = [column for column, value in cells.items() if NUL in value]
        issues |= dict.fromkeys(unreadable, UNREADABLE_CELL)
        cells |= dict.fromkeys(unreadable, "")
        fields: dict[str, Any] = {
            column: value for column in self.plain_columns if (value := cells[column])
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

    def _split_repeated(self) -> tuple[list[Row], list[Row]]:
        """The rows to create, and those whose unique value an earlier row of the file has."""
        seen: set[str | tuple[str, ...]] = set()
        kept: list[Row] = []
        repeated: list[Row] = []
        for row in self.rows:
            key = self.repeat_key(row)
            if key and key in seen:
                repeated.append(row)
                continue
            seen.add(key)
            kept.append(row)
        return kept, repeated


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


def _campuses_in_reach(
    rows: Iterable[Row], *, tenant_id: uuid.UUID, user: User, permission: str
) -> dict[str, uuid.UUID]:
    """The file's campuses the user may import to, by code. Any other counts as unknown."""
    codes = {code for row in rows if (code := cell(row, "campus_code")) and NUL not in code}
    found = campuses_by_code(codes, tenant_id=tenant_id).values()
    campuses = Campus.objects.filter(pk__in=[campus.pk for campus in found])
    in_reach = scope_queryset(campuses, user, permission=permission, campus_field="id")
    return dict(in_reach.values_list("code", "pk"))


def _path_key(value: str) -> str:
    """`Parent / Child` however it is spaced and capitalised."""
    return "/".join(part.strip() for part in value.lower().split("/"))


def _rule_issues(exc: DomainRuleViolation) -> Issues:
    if not isinstance(exc.detail, dict):
        return {"non_field": str(exc.detail)}
    return {
        COLUMN_OF.get(str(field), str(field)): str(detail) for field, detail in exc.detail.items()
    }
