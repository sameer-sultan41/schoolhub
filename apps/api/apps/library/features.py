from core.tenancy.features import registry

#: The one definition; every viewset's `required_feature` and every service gate imports it.
FEATURE = "module.library"

registry.register(
    FEATURE,
    "Library (catalogue, members, circulation, fines, stock audits).",
    default_enabled=False,
)

# AI-LIB-02 (`ai.py`). Off until a school opts in; `ai.gateway` sits above it.
CATALOGUE_SEARCH_FEATURE = registry.register(
    "ai.library_catalogue_search",
    "Catalogue search from a question in everyday words, for staff (AI-LIB-02, AI-generated).",
    default_enabled=False,
).key
