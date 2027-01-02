"""Building a report summary's prompt: the pieces every report-summary feature shares.

A feature's own ``ai.py`` owns its allowlist, its labels and its facts (ai-governance.md
§1.1); this module only fences, cuts and cites them the same way for every one, so a fix
to the fence reaches every feature (AI-FEE-02, AI-HRL-03).
"""

from __future__ import annotations

import datetime
import hashlib
import heapq
import json
from dataclasses import dataclass, field
from decimal import Decimal, InvalidOperation

from core.ai.grounding import GroundingContext
from core.ai.redaction import Pseudonymizer

#: The table a prompt carries is cut to this many rows; the facts always span every row.
MAX_TABLE_ROWS = 50

#: How much of one label from the school's records a prompt carries.
MAX_LABEL_LENGTH = 80


@dataclass
class SummaryFacts:
    """What one report contributes to a summary.

    ``facts`` are the headline figures over the whole scoped set; ``table`` holds at
    most ``MAX_TABLE_ROWS`` rows. ``input_ref`` is a hash of both, for the audit row.
    """

    facts: dict[str, str]
    table: list[dict[str, str]]
    input_ref: str
    is_empty: bool = False
    pseudonymizer: Pseudonymizer = field(default_factory=Pseudonymizer)


@dataclass(frozen=True)
class SummaryContext:
    user_prompt: str
    grounding: GroundingContext


def neutralise(value: str, *, limit: int | None = MAX_LABEL_LENGTH) -> str:
    """Record text cannot close the fence or start a new line of instructions."""
    cleaned = " ".join(value.split()).replace("<", "‹").replace(">", "›").replace('"', "'")
    return cleaned.replace("{{", "{ {").replace("}}", "} }")[:limit]


def period_years(facts: dict[str, str]) -> frozenset[str]:
    """The years the period covers, quotable as written ("in 2026")."""
    try:
        start = datetime.date.fromisoformat(facts["period_start"]).year
        end = datetime.date.fromisoformat(facts["period_end"]).year
    except KeyError, ValueError:
        return frozenset()
    if end - start > 10:
        return frozenset()
    return frozenset(str(year) for year in range(start, end + 1))


def _size(value: str) -> Decimal:
    """A row's magnitude for downsampling: the number in a figure string, else 0."""
    digits = "".join(ch for ch in value if ch.isdigit() or ch in ".-")
    try:
        return abs(Decimal(digits))
    except InvalidOperation:
        return Decimal(0)


def downsample(
    rows: list[dict[str, str]], *, size_key: str | tuple[str, ...]
) -> list[dict[str, str]]:
    """At most ``MAX_TABLE_ROWS`` rows, in their original order: the first, the last,
    and the largest by ``size_key`` in between; given several, by the largest of them."""
    if len(rows) <= MAX_TABLE_ROWS:
        return rows
    keys = (size_key,) if isinstance(size_key, str) else size_key
    middle = range(1, len(rows) - 1)
    largest = heapq.nlargest(
        MAX_TABLE_ROWS - 2, middle, key=lambda i: max(_size(rows[i][key]) for key in keys)
    )
    keep = sorted({0, len(rows) - 1, *largest})
    return [rows[i] for i in keep]


def input_digest(kind: str, facts: dict[str, str], table: list[dict[str, str]]) -> str:
    """The audit row's ``input_ref``: a hash of what the prompt was built from."""
    digest = hashlib.sha256(
        json.dumps({"kind": kind, "facts": facts, "table": table}, sort_keys=True).encode()
    ).hexdigest()
    return f"sha256:{digest}"


def report_context(
    *,
    instruction: str,
    title: str,
    summary: SummaryFacts,
    allowed: frozenset[str],
    label_columns: frozenset[str],
    extra_labels: frozenset[str] = frozenset(),
) -> SummaryContext:
    """The prompt and grounding for one report, keeping only what ``allowed`` names.

    A label column is text: neutralised, only ever inside the fence, and never a source
    of quotable digits. Every other column becomes a fact the model must cite.
    """
    facts = {key: value for key, value in summary.facts.items() if key in allowed}
    labels = set(period_years(facts)) | extra_labels

    row_lines: list[str] = []
    for number, row in enumerate(summary.table, start=1):
        parts: list[str] = []
        for column in sorted(row):
            if column not in allowed:
                continue
            if column in label_columns:
                parts.append(f'{column} "{neutralise(row[column])}"')
            else:
                key = f"row_{number}_{column}"
                facts[key] = row[column]
                parts.append(f"{column} {{{{fact:{key}}}}}")
        row_lines.append(f"- row {number}: " + "; ".join(parts))

    fact_lines = [f"- {key} = {value}" for key, value in sorted(facts.items())]
    body = [f"report: {title}", "facts (cite each as {{fact:<key>}}):", *fact_lines]
    if row_lines:
        body += ["rows:", *row_lines]
    prompt = "\n".join([instruction, "<report_data>", *body, "</report_data>"])
    return SummaryContext(
        user_prompt=prompt,
        grounding=GroundingContext(
            facts=facts, allowed_labels=frozenset(labels) | summary.pseudonymizer.aliases
        ),
    )
