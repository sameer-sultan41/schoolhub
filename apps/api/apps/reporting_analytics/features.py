from core.reports.access import REPORTS_FEATURE
from core.tenancy.features import registry

#: Declared in `core.reports.access`, whose check reads it on every run.
FEATURE = REPORTS_FEATURE

registry.register(
    FEATURE,
    "Reporting & analytics (report catalog, saved and scheduled reports, home-page figures).",
    default_enabled=False,
)
