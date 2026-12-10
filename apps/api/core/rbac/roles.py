"""Role slugs shared across apps, declared once.

Source: docs/00-overview/users-and-roles.md §2 (platform) and §3 (tenant). A platform role
is never a tenant role: it holds platform-scope keys only, and only a platform user may hold
it (ADR-0036).
"""

# The platform console's operators (platform-admin.md §3). Named, so a rule about one of them
# never depends on the tuple's order.
PLATFORM_SUPER_ADMIN = "platform_super_admin"
PLATFORM_SUPPORT = "platform_support"
PLATFORM_ROLES = (PLATFORM_SUPER_ADMIN, PLATFORM_SUPPORT)

# Holds every tenant-scope key rather than a registry list (users-and-roles.md §3).
SCHOOL_OWNER = "school_owner"

# Named for the rules that notify them (hr-leave escalation and coverage notices).
HR_STAFF = "hr_staff"
SCHOOL_ADMIN = "school_admin"

# Restricted principals: a student or a guardian reads their own records only.
PORTAL_ROLES = ("student", "guardian")

# Every tenant role, so a key meant for "any signed-in member of a school" has one list.
ALL_TENANT_ROLES = (
    SCHOOL_OWNER,
    SCHOOL_ADMIN,
    "principal",
    "vice_principal",
    "teacher",
    "class_teacher",
    "accountant",
    "finance_staff",
    HR_STAFF,
    "reception",
    "admission_staff",
    "exam_staff",
    "librarian",
    "transport_manager",
    "transport_staff",
    "store_keeper",
    "it_admin",
    *PORTAL_ROLES,
)
