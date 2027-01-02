"""AI-FEE-02: a plain-language summary of one finance report (fees-finance.md §14).

Registered with the gateway (``core.ai``) when the app loads. This module owns what
the feature may send to the provider (ai-governance.md §1.1-§1.2):

- ``CONTEXT_ALLOWLIST`` names, per report kind, every fact key and table column that
  may enter a prompt. Anything else a caller hands over is dropped, so a column added
  to a report later stays out of the prompt until someone adds it here, in review.
- No name, admission number, user id, expense number, description, vendor, discount,
  scholarship or budget name, or row id is ever allowlisted. A cashier appears as
  ``Cashier-N`` and a budget as ``Budget-N``; the gateway restores both after the
  answer is validated, and the map never leaves the backend.
- Ledger-account and expense-category names are school-typed text, so they are
  allowed but fenced inside ``<report_data>`` as untrusted (§3.4), with angle
  brackets and line breaks neutralised.
- ``student-ledger`` is refused outright: it is one family's statement.

Every figure reaches the model as a named fact, and the model must cite it as
``{{fact:key}}`` (``core.ai.grounding``), so no number in a summary is the model's own.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from apps.fees_finance import reports
from core.ai import grounding
from core.ai.context import MAX_TABLE_ROWS as MAX_TABLE_ROWS
from core.ai.context import SummaryContext, report_context
from core.ai.context import SummaryFacts as SummaryFacts
from core.ai.context import downsample as downsample
from core.ai.evals import EvalCase, EvalSuite, eval_suites
from core.ai.redaction import Pseudonymizer
from core.ai.registry import AIFeature, registry

FEATURE_KEY = "fees.report-summary"
FEATURE_FLAG = "ai.fee-report-summary"
PROMPT_VERSION = "fees.report-summary@1"
PROMPT_PATH = Path(__file__).parent / "prompts" / "report_summary_v1.txt"

#: Kinds no summary is offered for. A student ledger is one family's statement.
REFUSED_KINDS = frozenset({"student-ledger"})

#: Facts every kind carries.
_COMMON = frozenset({"period_start", "period_end", "row_count", "rows_shown"})

#: Every fact key and table column each kind may put in a prompt (ai-governance.md §1.1).
CONTEXT_ALLOWLIST: dict[str, frozenset[str]] = {
    "collection": _COMMON
    | {
        "total_collected",
        "payment_count",
        "total_refunded",
        "net_collected",
        "day",
        "method",
        "cashier",
        "total",
        "count",
        "refunded",
        "net",
    },
    "outstanding-aging": _COMMON
    | {
        "total_outstanding",
        "invoice_count",
        "student_count",
        "not_yet_due",
        "overdue_0_30",
        "overdue_31_60",
        "overdue_61_90",
        "overdue_90_plus",
    },
    "grant-register": _COMMON
    | {
        "discount_count",
        "scholarship_count",
        "fine_waiver_count",
        "fine_waived_total",
        "kind",
        "status",
        "count",
    },
    "income-vs-expense": _COMMON
    | {"total_income", "total_expense", "net_result", "account", "account_type", "net"},
    "budget-variance": _COMMON
    | {
        "budget_count",
        "total_budgeted",
        "total_actual",
        "total_variance",
        "over_budget_count",
        "budget",
        "period_start",
        "period_end",
        "budgeted",
        "actual",
        "variance",
        "utilisation_percent",
    },
    "expense-register": _COMMON
    | {"expense_count", "total_amount", "total_tax", "category", "status", "count", "total", "tax"},
    "trial-balance": _COMMON
    | {
        "total_debit",
        "total_credit",
        "difference",
        "account",
        "account_type",
        "debit",
        "credit",
        "balance",
    },
}

#: Table columns that are labels (shown as text), not figures (cited as facts).
LABEL_COLUMNS = frozenset(
    {"method", "cashier", "kind", "status", "account", "account_type", "budget", "category"}
)

#: §13's aging bucket names, quotable as written.
AGING_LABELS = frozenset(label for label, _ in reports.AGING_BUCKETS)

KIND_TITLES = {
    "collection": "Fee collection",
    "outstanding-aging": "Outstanding balances and aging",
    "grant-register": "Discounts, scholarships and fine waivers",
    "income-vs-expense": "Income and expense",
    "budget-variance": "Budget against actual",
    "expense-register": "Expenses",
    "trial-balance": "Trial balance",
}


def build_summary_context(*, kind: str, summary: SummaryFacts) -> SummaryContext:
    """The prompt and grounding for one report, keeping only what the allowlist names."""
    labels = AGING_LABELS if kind == "outstanding-aging" else frozenset()
    return report_context(
        instruction="Summarise this finance report for the school's staff.",
        title=KIND_TITLES[kind],
        summary=summary,
        allowed=CONTEXT_ALLOWLIST[kind],
        label_columns=LABEL_COLUMNS,
        extra_labels=labels,
    )


registry.register(
    AIFeature(
        key=FEATURE_KEY,
        flag_key=FEATURE_FLAG,
        tier="fast",
        prompt_version=PROMPT_VERSION,
        system_prompt=PROMPT_PATH.read_text(encoding="utf-8"),
        max_output_tokens=600,
        validate_output=grounding.check,
    )
)


# --------------------------------------------------------------------- evals

EVALS_DIR = Path(__file__).parent / "tests" / "evals"


def build_eval_case(case: dict[str, Any]) -> EvalCase:
    """A golden case (JSON, no database) as the exact prompt the live feature would send."""
    names = Pseudonymizer()
    table = [dict(row) for row in case.get("table", [])]
    for row in table:
        # Golden cases name cashiers and budgets as people do; the alias is what is sent.
        if "cashier" in row:
            row["cashier"] = names.alias("Cashier", row["cashier"])
        if "budget" in row:
            row["budget"] = names.alias("Budget", row["budget"])
    summary = SummaryFacts(
        facts=dict(case["facts"]),
        table=table,
        input_ref=f"eval:{case['id']}",
        pseudonymizer=names,
    )
    context = build_summary_context(kind=case["kind"], summary=summary)
    return EvalCase(
        id=case["id"],
        user_prompt=context.user_prompt,
        grounding=context.grounding,
        forbidden=tuple(case.get("forbidden", [])),
        adversarial=bool(case.get("adversarial", False)),
    )


eval_suites.register(
    EvalSuite(
        feature_key=FEATURE_KEY,
        golden_path=EVALS_DIR / "report_summary_golden.json",
        baseline_path=EVALS_DIR / "baseline.json",
        build_case=build_eval_case,
    )
)
