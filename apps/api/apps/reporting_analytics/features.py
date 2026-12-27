from core.reports.access import REPORTS_FEATURE
from core.tenancy.features import registry

#: Declared in `core.reports.access`, whose check reads it on every run.
FEATURE = REPORTS_FEATURE

registry.register(
    FEATURE,
    "Reporting & analytics (report catalog, saved and scheduled reports, home-page figures).",
    default_enabled=False,
)

# AI-RPT-01 (`ai.py`). Off until a school opts in; `ai.gateway` sits above it.
REPORT_QUESTION_FEATURE = registry.register(
    "ai.report_question",
    "Reports from a question in everyday words, for staff (AI-RPT-01, AI-generated).",
    default_enabled=False,
).key
