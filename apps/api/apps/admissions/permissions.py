"""Permission keys for the admissions module — docs/03-modules/admissions.md §4.

`admissions.application.enroll` is the one key §4 did not list: enrolling an
accepted applicant is a student-management handoff, and §17 runs it under the
acting user's own permissions, so it needs a key of its own (D11).

`admissions.campaign.view` is the read key §4 left implicit: the campaign list and
seat-fill progress serve both the campaign managers and the report readers.

`admissions.interview.view` is the interview list's read key, also left implicit: the
interview roles and the report readers (the principal reviews scores before approving).

`admissions.decision.view` is the decision list's read key, also left implicit: the
drafters, the approvers (it is their queue) and the report readers.

`admissions.decision.approve` defaults to the roles that do not draft: the CHECK on
`admission_decisions` refuses an approver who drafted the decision anyway.
"""

from core.rbac.registry import registry

CAMPAIGN_MANAGERS = ("school_admin", "admission_staff")
FRONT_DESK = ("reception", "admission_staff")
ADMISSION_STAFF = ("admission_staff",)
APPROVERS = ("principal", "school_admin")
ENROLLERS = ("school_admin", "admission_staff")
# An approver reads the application they decide on, and its documents.
APPLICATION_READERS = ADMISSION_STAFF + APPROVERS
REPORT_READERS = ("admission_staff", "school_admin", "school_owner", "principal")
CAMPAIGN_READERS = tuple(dict.fromkeys(CAMPAIGN_MANAGERS + REPORT_READERS))
INTERVIEW_READERS = tuple(dict.fromkeys(ADMISSION_STAFF + REPORT_READERS))
DECISION_READERS = tuple(dict.fromkeys(ADMISSION_STAFF + APPROVERS + REPORT_READERS))

registry.register(
    "admissions.campaign.view", "View admission campaigns and seat fill.", CAMPAIGN_READERS
)

registry.register("admissions.campaign.create", "Create admission campaigns.", CAMPAIGN_MANAGERS)
registry.register("admissions.campaign.update", "Edit or close a campaign.", CAMPAIGN_MANAGERS)
registry.register(
    "admissions.campaign.publish", "Publish a campaign to the public website.", CAMPAIGN_MANAGERS
)

registry.register("admissions.enquiry.create", "Capture an enquiry.", FRONT_DESK)
registry.register("admissions.enquiry.view", "View enquiries.", FRONT_DESK)
registry.register("admissions.enquiry.update", "Work or close an enquiry.", FRONT_DESK)

registry.register("admissions.lead.create", "Create a lead.", FRONT_DESK)
registry.register("admissions.lead.view", "View leads and the follow-up queue.", FRONT_DESK)
registry.register(
    "admissions.lead.update", "Move a lead through stages and follow-ups.", ADMISSION_STAFF
)
registry.register("admissions.lead.convert", "Convert a lead to an application.", ADMISSION_STAFF)

registry.register("admissions.application.create", "Enter an application.", ADMISSION_STAFF)
registry.register("admissions.application.view", "View applications.", APPLICATION_READERS)
registry.register(
    "admissions.application.update",
    "Manage an application: review, submit, withdraw, reissue its tracking link.",
    ADMISSION_STAFF,
)
registry.register(
    "admissions.application.enroll",
    "Enroll an accepted applicant as a student (student-management handoff).",
    ENROLLERS,
)

registry.register(
    "admissions.application-document.verify",
    "Verify or reject an applicant's documents.",
    ADMISSION_STAFF,
)

registry.register(
    "admissions.interview.view", "View interviews and their results.", INTERVIEW_READERS
)
registry.register("admissions.interview.create", "Schedule an interview.", ADMISSION_STAFF)
registry.register(
    "admissions.interview.update", "Reschedule an interview or record its result.", ADMISSION_STAFF
)

registry.register(
    "admissions.decision.view", "View admission decisions and the approval queue.", DECISION_READERS
)
registry.register("admissions.decision.create", "Draft an admission decision.", ADMISSION_STAFF)
registry.register(
    "admissions.decision.approve",
    "Approve or return an accept, reject or waitlist decision.",
    APPROVERS,
)

registry.register("admissions.report.view", "View funnel and campaign reports.", REPORT_READERS)
registry.register("admissions.report.export", "Export funnel and campaign reports.", REPORT_READERS)
