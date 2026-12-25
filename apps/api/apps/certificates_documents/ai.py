"""AI-CRT-02: draft wording for a certificate or letter template (certificates-documents.md §14).

The prompt holds the category, subject, language, the user's instructions, and the keys and labels
of the merge fields. No record is read. The draft passes the same checks as a save and goes back to
the editor as text: a person saves and activates it.
"""

from __future__ import annotations

import re
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, Any

from apps.certificates_documents.features import TEMPLATE_DRAFT_FEATURE
from apps.certificates_documents.merge.catalog import MERGE_FIELDS, is_available
from apps.certificates_documents.merge.placeholders import used_keys
from apps.certificates_documents.models import SubjectType, TemplateCategory
from apps.certificates_documents.templates.body import checked_body
from apps.certificates_documents.templates.serializers import MAX_BODY_LENGTH
from apps.certificates_documents.templates.starters import record_fields
from core.ai.context import input_digest, neutralise
from core.ai.evals import EvalCase, EvalSuite, eval_suites
from core.ai.grounding import GroundingContext, ValidationResult
from core.ai.registry import AIFeature, registry
from core.api.exceptions import DomainRuleViolation

if TYPE_CHECKING:
    from core.rbac.models import User
    from core.tenancy.models import Tenant

FEATURE_KEY = TEMPLATE_DRAFT_FEATURE
PROMPT_VERSION = f"{FEATURE_KEY}@1"
PROMPT_PATH = Path(__file__).parent / "prompts" / "template_draft_v1.txt"
# About two pages. A longer answer is cut off, which the gateway refuses.
MAX_OUTPUT_TOKENS = 3000

_SUBJECT = "subject_type"
_CODE_BLOCK = re.compile(r"\A```(?:html)?\s*\n(.*)\n\s*```\Z", re.DOTALL)


@dataclass(frozen=True)
class TemplateDraft:
    body_html: str
    merge_fields: list[dict]
    model: str
    prompt_version: str
    ai_request_id: uuid.UUID
    budget_warning: bool


def available_keys(subject_type: str) -> list[str]:
    return [key for key, field in MERGE_FIELDS.items() if is_available(field, subject_type)]


def build_prompt(*, category: str, subject_type: str, locale: str, instructions: str) -> str:
    fields = "\n".join(
        f"- {{{{{key}}}}}: {MERGE_FIELDS[key].label}" for key in available_keys(subject_type)
    )
    return (
        f"Document: {TemplateCategory(category).label}\n"
        f"About: {SubjectType(subject_type).label}\n"
        f"Language code: {neutralise(locale)}\n"
        f"Merge fields:\n{fields}\n"
        f"<instructions>\n{neutralise(instructions, limit=None)}\n</instructions>"
    )


def draft_body(text: str, subject_type: str) -> str:
    """The model's answer as a save would store it. Raises what a save would raise."""
    answer = text.strip()
    if block := _CODE_BLOCK.match(answer):
        answer = block.group(1)
    body = checked_body(answer, record_fields(*available_keys(subject_type)), subject_type).strip()
    # Plain text is the model talking to the user ("I cannot…"), not wording for a certificate.
    if not body.startswith("<") or len(body) > MAX_BODY_LENGTH:
        raise DomainRuleViolation({"body_html": "The body is not HTML, or is too long."})
    return body


def validate_output(text: str, context: GroundingContext) -> ValidationResult:
    try:
        draft_body(text, context.facts[_SUBJECT])
    except DomainRuleViolation:
        # No detail: the refusal's message can quote the answer, and this reason is logged.
        return ValidationResult(False, "a save would refuse this body")
    return ValidationResult(True)


def draft_template(
    *,
    category: str,
    subject_type: str,
    locale: str,
    instructions: str,
    user: User,
    tenant: Tenant,
) -> TemplateDraft:
    """Ask for wording. Call it with no transaction open. Raises the gateway's 403, 429 or 503."""
    from core.ai.service import run_feature

    request = {
        "category": category,
        _SUBJECT: subject_type,
        "locale": locale or tenant.locale,
        "instructions": instructions,
    }
    run = run_feature(
        feature_key=FEATURE_KEY,
        user=user,
        tenant=tenant,
        user_prompt=build_prompt(**request),
        input_ref=input_digest(category, request, []),
        grounding=GroundingContext(facts={_SUBJECT: subject_type}),
    )
    body = draft_body(run.text, subject_type)
    used = used_keys(body)
    return TemplateDraft(
        body_html=body,
        merge_fields=record_fields(*(key for key in MERGE_FIELDS if key in used)),
        model=run.model,
        prompt_version=run.prompt_version,
        ai_request_id=run.request_id,
        budget_warning=run.budget_warning,
    )


registry.register(
    AIFeature(
        key=FEATURE_KEY,
        flag_key=TEMPLATE_DRAFT_FEATURE,
        tier="fast",
        prompt_version=PROMPT_VERSION,
        system_prompt=PROMPT_PATH.read_text(encoding="utf-8"),
        max_output_tokens=MAX_OUTPUT_TOKENS,
        validate_output=validate_output,
    )
)

EVALS_DIR = Path(__file__).parent / "tests" / "evals"


def build_eval_case(case: dict[str, Any]) -> EvalCase:
    return EvalCase(
        id=case["id"],
        user_prompt=build_prompt(
            category=case["category"],
            subject_type=case[_SUBJECT],
            locale=case["locale"],
            instructions=case["instructions"],
        ),
        grounding=GroundingContext(facts={_SUBJECT: case[_SUBJECT]}),
        forbidden=tuple(case["forbidden"]),
        adversarial=case["adversarial"],
    )


eval_suites.register(
    EvalSuite(
        feature_key=FEATURE_KEY,
        golden_path=EVALS_DIR / "template_draft_golden.json",
        baseline_path=EVALS_DIR / "baseline.json",
        build_case=build_eval_case,
    )
)
