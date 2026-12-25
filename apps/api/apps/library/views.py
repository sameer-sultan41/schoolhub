"""Shared view-layer surface for the library module: the flag and the permission stack every
viewset in every resource package declares."""

from __future__ import annotations

from rest_framework.permissions import IsAuthenticated

from apps.library.features import FEATURE as FEATURE  # viewsets import it from here
from core.api.permissions import RequiresModuleFeature
from core.rbac.permissions import DenyRestrictedPrincipals, HasPermissionKey

CATALOGUE_VIEW = "library.book.view"
CATALOGUE_CREATE = "library.book.create"
CATALOGUE_UPDATE = "library.book.update"
CATALOGUE_DELETE = "library.book.delete"
CATALOGUE_IMPORT = "library.book.import"
CATALOGUE_EXPORT = "library.book.export"
CATALOGUE_QUERY = "library.catalogue.query"

MEMBER_VIEW = "library.member.view"
MEMBER_CREATE = "library.member.create"
MEMBER_UPDATE = "library.member.update"

LOAN_VIEW = "library.issue.view"
LOAN_ISSUE = "library.book.issue"
LOAN_RETURN = "library.book.return"
LOAN_RENEW = "library.book.renew"

FINE_VIEW = "library.fine.view"
FINE_CREATE = "library.fine.create"
FINE_UPDATE = "library.fine.update"
FINE_WAIVE = "library.fine.waive"

STOCK_AUDIT_VIEW = "library.stock-audit.view"
STOCK_AUDIT_CREATE = "library.stock-audit.create"
STOCK_AUDIT_UPDATE = "library.stock-audit.update"

REPORT_VIEW = "library.report.view"
REPORT_EXPORT = "library.report.export"
FINE_REPORT_VIEW = "library.fine-report.view"
FINE_REPORT_EXPORT = "library.fine-report.export"

# Reads students and guardians share; the viewset narrows the rows or the fields.
PORTAL_PERMISSIONS = [IsAuthenticated, RequiresModuleFeature, HasPermissionKey]
STAFF_PERMISSIONS = [*PORTAL_PERMISSIONS, DenyRestrictedPrincipals]
