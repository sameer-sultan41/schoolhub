from core.tenancy.features import registry

#: The one definition: every viewset's `required_feature` and every service gate imports it.
FEATURE = "module.examinations"

registry.register(
    FEATURE,
    "Examinations (exam setup, grading scales, marks, results, report cards).",
    default_enabled=False,
)
