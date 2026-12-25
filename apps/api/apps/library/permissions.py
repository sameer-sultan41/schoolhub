"""Permission keys for the library module — docs/03-modules/library.md §4."""

from core.rbac.registry import registry
from core.rbac.roles import ALL_TENANT_ROLES, PORTAL_ROLES

LIBRARIAN = ("librarian",)
CATALOGUE_IMPORTERS = ("librarian", "it_admin")
SETTINGS_ADMINS = ("librarian", "school_admin")
OVERSIGHT = ("librarian", "school_admin", "principal")
WAIVERS = ("school_admin", "principal")
FINE_REPORT_READERS = (*OVERSIGHT, "accountant")
ALL_STAFF = tuple(role for role in ALL_TENANT_ROLES if role not in PORTAL_ROLES)

registry.register(
    "library.book.view", "Search the catalogue and see availability.", ALL_TENANT_ROLES
)
registry.register("library.book.create", "Add titles, copies and categories.", LIBRARIAN)
registry.register("library.book.update", "Edit titles, copies and categories.", LIBRARIAN)
registry.register("library.book.delete", "Delete titles, copies and categories.", LIBRARIAN)
registry.register("library.book.import", "Import the catalogue in bulk.", CATALOGUE_IMPORTERS)
registry.register("library.book.export", "Export the catalogue.", CATALOGUE_IMPORTERS)
registry.register("library.book.issue", "Issue a copy to a member.", LIBRARIAN)
registry.register("library.book.return", "Return a loaned copy.", LIBRARIAN)
registry.register("library.book.renew", "Renew a loan.", LIBRARIAN)

registry.register("library.member.view", "View library members.", LIBRARIAN)
registry.register("library.member.create", "Add library members.", LIBRARIAN)
registry.register("library.member.update", "Edit or suspend library members.", LIBRARIAN)

registry.register(
    "library.issue.view",
    "View loans; without library.member.view, only the caller's own.",
    ALL_TENANT_ROLES,
)

registry.register(
    "library.fine.view",
    "View library fines (students and guardians: their own).",
    (*FINE_REPORT_READERS, *PORTAL_ROLES),
)
registry.register("library.fine.create", "Assess and post library fines.", LIBRARIAN)
registry.register("library.fine.update", "Adjust a fine before it is posted.", LIBRARIAN)
registry.register("library.fine.waive", "Waive a pending library fine.", WAIVERS)

registry.register("library.settings.view", "View the library policy.", SETTINGS_ADMINS)
registry.register("library.settings.update", "Change the library policy.", SETTINGS_ADMINS)

registry.register("library.stock-audit.view", "View stock audits.", OVERSIGHT)
registry.register("library.stock-audit.create", "Start a stock audit.", LIBRARIAN)
registry.register("library.stock-audit.update", "Scan into and close a stock audit.", LIBRARIAN)

registry.register("library.report.view", "View library reports.", OVERSIGHT)
registry.register("library.report.export", "Export library reports.", OVERSIGHT)
registry.register("library.fine-report.view", "View library fine reports.", FINE_REPORT_READERS)
registry.register("library.fine-report.export", "Export library fine reports.", FINE_REPORT_READERS)

registry.register(
    "library.catalogue.query", "Search the catalogue in natural language (AI-LIB-02).", ALL_STAFF
)
