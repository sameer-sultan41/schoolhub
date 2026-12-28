"""Seed the tenants and admin the e2e `live` lane's E2E_LIVE_* defaults expect.

Idempotent — safe to run on every ``seed-dev.sh`` invocation and every CI run of
the e2e-live workflow. Never runs against anything but a local/CI dev database:
it hardcodes dummy credentials that must never reach staging or production, so it
refuses to start unless ``E2E_SEED_ALLOWED`` is on (``prod.py`` forces it off). Kept
alongside ``seed_dev_data`` (same app, same imports) rather than under
``apps.school_organization``, even though most of the data it creates lives
there, so both seed commands stay discoverable together.

Password comes from ``E2E_LIVE_ADMIN_PASSWORD`` so it can never drift from
``e2e/src/env.ts``'s zod default, which reads the same env var.
"""

import base64
import os
import uuid
from datetime import time, timedelta

from django.conf import settings
from django.core.management import call_command
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from apps.academics.models import TeacherSubjectAllocation
from apps.attendance.models import LeaveAppliesTo, LeaveType
from apps.school_organization.models import (
    AcademicSession,
    Campus,
    Class,
    ClassSubject,
    Section,
    SessionStatus,
    Subject,
    Term,
)
from apps.staff_management.models import EmploymentStatus, Staff, StaffType
from apps.student_management.models import (
    EnrollmentStatus,
    Gender,
    Guardian,
    Relationship,
    Student,
    StudentEnrollment,
    StudentGuardian,
)
from apps.timetable.models import (
    Period,
    Room,
    RoomType,
    SlotStatus,
    SubstitutionStatus,
    TeacherSubstitution,
    TimetableSlot,
)
from core.integrations import crypto
from core.notifications.permissions import NOTIFICATION_VIEW
from core.rbac import mfa
from core.rbac.models import RecordScope, Role, User, UserRole
from core.rbac.registry import registry
from core.rbac.seeding import (
    ensure_role_with_permissions,
    ensure_school_owner_role,
    ensure_seed_user,
    ensure_tenant,
)
from core.tenancy.context import tenant_context
from core.tenancy.models import FeatureFlag, Tenant, TenantFeatureOverride, TenantSettings

E2E_TENANT_SLUG = "e2e-school"
E2E_OTHER_TENANT_SLUG = "e2e-other-school"
# A third school holding nothing but its owner and the system ledger accounts (seeded here, as
# `provision_tenant` does for a console-provisioned school):
# `e2e/tests/live/onboarding-journey.spec.ts` sets it up from nothing and takes it live. Going
# live is permanent, so that journey needs a fresh database. The owner's email is used nowhere
# else, so signing in by email lands in this school.
E2E_FRESH_TENANT_SLUG = "fresh-school"
E2E_FRESH_TENANT_NAME = "E2E Fresh School"
E2E_FRESH_OWNER_EMAIL = "e2e-fresh-owner@schoolhub.test"
# The modules the journey's optional steps live in, all default off.
E2E_FRESH_MODULES = ("module.fees_finance", "module.staff", "module.students")
E2E_ADMIN_EMAIL = "e2e-admin@schoolhub.test"
# A distinct email, not the same one disambiguated by `school`: the dashboard's login
# form never sends `school` (it derives it from the subdomain, and the dashboard itself
# has no tenant subdomain — see apps/dashboard/src/features/auth/login-form.tsx), so two
# accounts sharing one email across tenants make every browser-driven live-lane login
# genuinely ambiguous, not just theoretically. Confirmed against the real API, not assumed.
E2E_OTHER_ADMIN_EMAIL = "e2e-admin-other@schoolhub.test"
# Dev/CI-only seed data, matches e2e/src/env.ts's own fallback. `or`, not
# `.get(key, default)`: an unset CI secret still sets the env var to an empty
# string via `-e VAR` in the workflow, which `.get` would happily return.
E2E_ADMIN_PASSWORD = os.environ.get("E2E_LIVE_ADMIN_PASSWORD") or "e2e-not-a-real-password"  # noqa: TID251

# The live lane's console operator (platform-admin.md §4). Its TOTP key is RFC 6238's own test
# key, a dummy for dev and CI only; the stored secret is its base32 form, as pyotp reads it.
# e2e/src/lib/seed-constants.ts mirrors the email and the key.
E2E_PLATFORM_OPERATOR_EMAIL = "e2e-platform-operator@schoolhub.test"
E2E_PLATFORM_TOTP_KEY = b"12345678901234567890"
E2E_PLATFORM_TOTP_SECRET = base64.b32encode(E2E_PLATFORM_TOTP_KEY).decode()

# An owner only the two-factor journey signs in as: it turns the factor on and off, which would
# lock any other spec out of a shared login. Every seed turns it off. The staff row is what lets
# the journey clear a failed attempt through `POST /staff/{id}:reset-mfa`. Mirrored in
# e2e/src/lib/seed-constants.ts.
E2E_MFA_OWNER_EMAIL = "e2e-mfa-owner@schoolhub.test"
E2E_MFA_OWNER_NAME = ("E2E", "Two-Factor Owner")
E2E_MFA_OWNER_EMPLOYEE_NUMBER = "E2E-MFA-OWNER"

E2E_CAMPUS_CODE = "MAIN"
E2E_CLASS_NAME = "Grade 1"
E2E_SECTION_NAME = "A"
E2E_SESSION_NAME = "E2E Baseline"
# Phase 3's inter-campus transfer-completion journey needs a genuine second campus with
# a section in the same class — the destination the completed transfer reallocates the
# student into. Capacity is deliberately generous (not the baseline section's 30): the
# live lane re-runs this seed against a shared backing database, and a tightly-capped
# section would accumulate enrollments across repeated runs and eventually fail the
# happy path on capacity alone, not on a real bug.
E2E_SECOND_CAMPUS_CODE = "NORTH"
E2E_SECOND_CAMPUS_NAME = "North Campus"
E2E_SECOND_CAMPUS_SECTION_NAME = "B"
E2E_SECOND_CAMPUS_SECTION_CAPACITY = 500

# Academics baseline (academics.md §5.1/§5.3): one subject, one curriculum row mapping it
# to the baseline class for the baseline session, and one active *teaching* staff member.
# A teacher allocation is only creatable where all three already exist —
# `services.assert_subject_in_class_curriculum` refuses a subject that is not in the
# section's class curriculum, and `assert_staff_is_active_teacher` refuses anyone who is
# not active teaching staff — so an allocation spec with no seeded curriculum/teacher can
# only ever assert its own setup, never the module's rules.
E2E_SUBJECT_NAME = "E2E Mathematics"
E2E_SUBJECT_CODE = "E2E-MATH"
E2E_TEACHER_EMPLOYEE_NUMBER = "E2E-TEACHER-1"
E2E_TEACHER_NAME = ("E2E", "Teacher")

# Timetable baseline — timetable.md §5.1 (bell schedule), §5.2 (the weekly grid),
# §5.4 (rooms) and §7.2 (substitutions).
#
# A *second* teaching staff member exists only for the substitution: §11 refuses a
# substitute who is the absentee, and the check constraint
# `substitutions_substitute_differs_from_absentee` refuses it again at the database.
# One seeded teacher can therefore only ever demonstrate the refusal, never a real
# proposal — the same reason the academics lane needed a second *identity* to prove
# an approval rather than only bounce off it.
E2E_SUBSTITUTE_EMPLOYEE_NUMBER = "E2E-TEACHER-2"
E2E_SUBSTITUTE_NAME = ("E2E", "Substitute")

# The bell schedule is seeded **tenant-wide** (`campus=None`, which Period's own help
# text defines as "every campus") rather than pinned to the seeded campus, and that is
# load-bearing rather than a shortcut: `period_wrong_campus` is a *hard* conflict
# whenever a slot's period names a campus its section is not on, so a campus-pinned
# schedule would make every live spec that builds a grid on its own run-unique campus
# fail on a rule it is not testing.
#
# The flip side, which a spec author has to know: `assert_period_does_not_overlap`
# compares a new period against the campus's own rows *and* the tenant-wide ones, so
# these five occupy 08:00-11:20 for every campus in this tenant. A spec creating its
# own periods picks a window clear of that (see e2e/tests/live/api/timetable.spec.ts).
#
# (name, sequence, start, end, is_break, weekdays)
E2E_PERIODS = (
    ("Period 1", 1, time(8, 0), time(8, 45), False, None),
    ("Period 2", 2, time(8, 45), time(9, 30), False, None),
    ("Recess", 3, time(9, 30), time(9, 50), True, None),
    ("Period 3", 4, time(9, 50), time(10, 35), False, None),
    # §5.1's per-weekday day templates — a short Friday. This is the only fixture that
    # makes `Period.weekdays` *read* rather than merely written: `period_not_on_weekday`
    # is hard, so the seeded grid deliberately leaves this period empty on Fridays and a
    # grid screen renders it as "not scheduled" there.
    ("Period 4", 5, time(10, 35), time(11, 20), False, [0, 1, 2, 3]),
)

# (code, name, room_type, capacity). Capacities sit comfortably above the seeded
# section's roll (no baseline enrollments exist), so `room_over_capacity` — the one
# soft finding these rooms could produce — stays quiet.
E2E_ROOMS = (
    ("R-101", "Room 101", RoomType.CLASSROOM, 35),
    ("LAB-1", "Science Lab", RoomType.LAB, 30),
    ("HALL", "Assembly Hall", RoomType.AUDITORIUM, 200),
)

# The published week for the seeded section, as (day_of_week, period sequence) cells.
# 0-4 is Monday-Friday; `day_of_week` and `date.weekday()` coincide while every seeded
# tenant starts its week on Monday (services._slot_weekday says the same).
#
# The shape is dictated by the conflict engine, not by taste. There is exactly one
# seeded subject, and `subject_repeated_in_day` warns above one occurrence of a subject
# per section per day — so the taught period runs once a day across five days rather
# than twice on any one of them. The other two blocks carry no subject at all (a
# homeroom and an assembly, which models.TimetableSlot's nullable `subject`/`staff`
# exist for), which is also what keeps them clear of `teacher_not_allocated`: that
# detector only fires when a slot has both a teacher and a subject.
E2E_GRID_WEEKDAYS = (0, 1, 2, 3, 4)
E2E_TAUGHT_PERIOD_SEQUENCE = 1
E2E_HOMEROOM_PERIOD_SEQUENCE = 4
E2E_ASSEMBLY_PERIOD_SEQUENCE = 5

# Role-based CUJ identities (student-management). `school_owner` holds every permission,
# which can't prove a narrower role/scope actually gates anything — these two exist so a
# live spec can log in as a real, minimally-privileged identity instead.
#
# `school_admin`, not `admission_staff`: confirmed against the real API that the
# admission->enrollment journey's emergency-contact step needs `students.student.update`
# (apps/student_management/views.py's EmergencyContactViewSet reuses that key, not a
# distinct one), which RECORD_MANAGERS grants to `school_admin` only — `admission_staff`
# holds `students.student.create`/`.view` but genuinely cannot complete this journey
# alone per the shipped permission model. A single `school_admin` doing the whole
# admission->enrollment flow is the more realistic single-actor journey, not a
# simplification of it.
#
# `principal` is the second half of the academics promotion journey and exists for one
# reason the first identity cannot cover: academics.md §7.2 / auth-and-rbac.md §2.4 say
# the approver may not be the preparer, and `services.approve_batch` enforces it against
# the rows' own `created_by`. Proving that rule needs two *real* identities — a single
# all-permissions admin can only ever prove the refusal, never the successful approval.
E2E_SCHOOL_ADMIN_EMAIL = "e2e-school-admin@schoolhub.test"
E2E_PRINCIPAL_EMAIL = "e2e-principal@schoolhub.test"
E2E_STUDENT_EMAIL = "e2e-student@schoolhub.test"
E2E_CLASS_TEACHER_EMAIL = "e2e-class-teacher@schoolhub.test"
E2E_GUARDIAN_EMAIL = "e2e-guardian@schoolhub.test"
# The exact keys apps/student_management/permissions.py grants `school_admin` for this
# journey — not the full registry. Plus the school_organization *.view keys `school_admin`
# also holds via ALL_STAFF there (apps/school_organization/permissions.py) — confirmed
# needed against the real API: the create-student form's Campus select and the Enroll
# dialog's session/class/section selects all call GET on these, and 403 without them, not
# just render empty.
E2E_SCHOOL_ADMIN_PERMISSIONS = [
    "students.student.view",
    "students.student.create",
    "students.student.update",
    "students.enrollment.enroll",
    "students.enrollment.update",
    # Phase 3 (student-management): request + complete a transfer — `complete` reuses
    # this same key (an operational step for the requesting role, not a second decision;
    # confirmed from StudentTransferViewSet.required_permission_map).
    "students.transfer.create",
    "students.guardian.view",
    "students.guardian.create",
    "students.document.view",
    "students.document.create",
    "school.campus.view",
    "school.house.view",
    "school.academic-session.view",
    "school.class.view",
    "school.section.view",
    # Academics (apps/academics/permissions.py) — exactly the keys that file grants
    # `school_admin`, no more: CURRICULUM_MANAGERS and ALLOCATION_MANAGERS both include
    # it, PROMOTION_PREPARERS gives it create/update, and `execute` is `school_admin`-only
    # by §4. Deliberately NOT `academics.promotion.approve` (PROMOTION_APPROVERS is
    # `principal`/`school_owner`): granting it here would let this identity approve its own
    # batch and quietly turn the segregation-of-duties journey into a single-actor one.
    "academics.curriculum.view",
    "academics.curriculum.create",
    "academics.curriculum.update",
    "academics.curriculum.delete",
    "academics.teacher-allocation.view",
    "academics.teacher-allocation.create",
    "academics.teacher-allocation.update",
    "academics.teacher-allocation.delete",
    "academics.promotion.view",
    "academics.promotion.create",
    "academics.promotion.update",
    "academics.promotion.execute",
    # `:execute` (and every other `202` + job this identity starts) is polled at
    # `GET /jobs/{id}`, which needs this key; the real `school_admin` holds it through
    # core/jobs/permissions.py's ALL_STAFF. Without it the poll is a 403 and the batch
    # screen reports a job that succeeded as one that failed.
    "platform.job.view",
    # Timetable (apps/timetable/permissions.py) — again exactly the keys that file grants
    # `school_admin`, and no more. It is in BUILDERS (the four slot keys), GRID_ADMINS
    # (period and room writes) and PUBLISHERS (`timetable.timetable.publish`), and
    # `timetable.timetable.view` is the key §4 reuses for reading the scaffolding —
    # `/periods` and `/rooms` declare no view key of their own (views.py's header).
    #
    # Deliberately NOT `timetable.substitution.approve`: SUBSTITUTION_APPROVERS is
    # `vice_principal`/`principal`, so granting it here would let the proposer confirm
    # their own cover — the same segregation-of-duties point as promotion.approve above.
    # Deliberately NOT `timetable.timetable.export` either: no endpoint reads that key
    # yet, and this list is the keys a journey needs, not the registry.
    "timetable.timetable.view",
    "timetable.timetable.publish",
    "timetable.slot.view",
    "timetable.slot.create",
    "timetable.slot.update",
    "timetable.slot.delete",
    "timetable.period.create",
    "timetable.period.update",
    "timetable.period.delete",
    "timetable.room.create",
    "timetable.room.update",
    "timetable.room.delete",
    "timetable.substitution.create",
    # Attendance (apps/attendance/permissions.py) — the keys that file grants
    # `school_admin`, and no more. It is in STUDENT_ATTENDANCE_VIEWERS, LEADERSHIP
    # (correction.approve) and REPORT_READERS.
    #
    # Deliberately NOT `attendance.student-attendance.mark`: §4 grants marking to
    # `teacher`/`class_teacher` only, and granting it here would let the live lane
    # assert a permission the module does not actually give this role. The live
    # marking spec runs as this identity and *does* need it — which is why it is
    # granted below on the teacher identity instead, not widened here.
    #
    # Deliberately NOT `attendance.leave-request.create` or `.approve` either: §4 grants
    # `create` to `student`/`guardian` only (own scope), and the requester must be the
    # student or a linked guardian (§11), so a school admin may not submit leave at all.
    # The live lane submits as the seeded guardian below and decides as the class
    # teacher and principal.
    "attendance.student-attendance.view",
    "attendance.correction.create",
    "attendance.correction.approve",
    "attendance.leave-request.view",
    "attendance.report.view",
    "attendance.report.export",
    # Staff attendance is `hr_staff`/`school_admin` in §4, and the live lane's
    # admin identity is the one that records a day and checks a teacher out.
    "attendance.staff-attendance.view",
    "attendance.staff-attendance.mark",
    # HR configuration (apps/hr_leave/permissions.py): `school_admin` is a CONFIGURER there.
    "hr.leave-type.create",
    "hr.leave-type.update",
    "hr.leave-type.delete",
    "hr.leave-policy.create",
    "hr.leave-policy.update",
    # The curriculum editor's Subject select and the allocation grid's Teacher select are
    # plain `GET /subjects` / `GET /staff` calls, each behind its own module's view key —
    # same reason the school_organization *.view keys above are here rather than assumed.
    # The week grid's Subject and Teacher selects are the same two calls.
    "school.subject.view",
    "staff.staff.view",
    # Every tenant role reads its own inbox (`ALL_TENANT_ROLES`); without it the bell's
    # `GET /notifications` is a 403 for this identity.
    NOTIFICATION_VIEW,
]
# The approver half of §7.2. `principal` holds `academics.promotion.approve` (and, per §4,
# does NOT hold `.execute` — execution is `school_admin`'s), plus the read keys the review
# screen needs to render a batch at all: the decision rows carry ids, so names come from
# `GET /students`, and the batch header from the session/class endpoints.
E2E_PRINCIPAL_PERMISSIONS = [
    "academics.promotion.view",
    "academics.promotion.approve",
    "academics.curriculum.view",
    "academics.teacher-allocation.view",
    "students.student.view",
    # Phase 3's own segregation-of-duties decision: the requester (school_admin, above)
    # may not also decide their own transfer (services.approve_transfer/reject_transfer),
    # the same shape as academics.promotion.approve just above.
    "students.transfer.approve",
    "school.campus.view",
    "school.academic-session.view",
    "school.class.view",
    "school.section.view",
    # The student directory's house filter (`GET /houses`), which the admission journey's
    # approver loads to reach the student; the real principal holds it through ALL_STAFF.
    "school.house.view",
    # §7.2's escalation target. Two approver identities, not one, because a
    # request past the threshold needs two *different* people — one person
    # deciding both levels is refused (services.decide_leave_step), which is what
    # stops the escalation being theatre.
    "attendance.leave-request.view",
    "attendance.leave-request.approve",
    # The examinations approver: §4 bars the processor of the latest run from
    # approving it, so the results journey needs a second identity to approve,
    # publish and write principal remarks on the report cards. The schedule key
    # feeds the Results and Report cards tabs' section filter (`/exam-schedules`).
    "exams.exam.view",
    "exams.schedule.view",
    "exams.marks.view",
    "exams.result.view",
    "exams.result.approve",
    "exams.result.publish",
    "exams.report-card.view",
    "exams.report-card.publish",
    # Communication (communication.md §4). `thread.oversee` is the audited read of every
    # thread, which §4 gives `school_owner` and `principal` only; the live thread journey
    # proves it as this identity, not as the owner who holds every key anyway. `thread.view`
    # (every role's) is what lets the same journey show the inbox answering 404 to a
    # non-participant rather than 403 to a missing key. `broadcast.send` is §4's too, and
    # the broadcast is a `202` + job, so the poll needs `platform.job.view` (lesson L27).
    "communication.thread.view",
    "communication.thread.oversee",
    "communication.broadcast.send",
    "platform.job.view",
    NOTIFICATION_VIEW,
    # §4's notice approver: the live publishing spec returns a submitted notice to draft
    # as this identity (communication-publishing.spec.ts).
    "communication.notice.view",
    "communication.notice.publish",
    # Admissions §4's decision approver. The drafter may not approve its own decision
    # (`DrafterCannotApprove`), so the live admissions journey approves as this identity.
    "admissions.application.view",
    "admissions.decision.view",
    "admissions.decision.approve",
    # Certificates §4's approver. Nobody who prepared a document may approve it, so the live
    # certificates spec approves as this identity.
    "certificates.certificate.approve",
]
# A `class_teacher` identity, and it exists for one reason: **§4 grants
# `attendance.student-attendance.mark` to `teacher`/`class_teacher` and to nobody
# else.** The school-admin fixture above deliberately does not hold it, so the
# live marking lane needs a real identity that does rather than a widened admin
# that would let the spec assert a permission the module does not actually grant.
#
# `all`-scoped rather than `assigned`, unlike a production class teacher: the
# live specs build a run-unique section per test (live-attendance-register.ts),
# so there is no fixed section to point `class_teacher_staff_id` at. The scope
# being wider than production's is fine here precisely because these specs assert
# *marking behaviour*, and the narrower `assigned` path is asserted over HTTP in
# the Django suite (`test_assigned_only_class_teacher_can_bulk_mark_over_http`,
# apps/attendance/tests/test_register_api.py) where the section is under the
# test's control.
E2E_CLASS_TEACHER_PERMISSIONS = [
    "attendance.student-attendance.view",
    "attendance.student-attendance.mark",
    # §7.2's level-1 approver. A different identity from the requester, the seeded
    # guardian below: §11 forbids deciding your own request.
    "attendance.leave-request.view",
    "attendance.leave-request.approve",
    # The register resolves its roster and section from these two.
    "students.student.view",
    "school.section.view",
    # The register's and Records' Class pickers (`GET /classes`): without it the browser
    # journey (`attendance-register-journey.spec.ts`) has no class to pick.
    "school.class.view",
    # Communication: read the threads routed to them and reply. The `assigned`-scope
    # identity below holds this role too; it is the one a guardian's thread reaches.
    "communication.thread.view",
    "communication.message.create",
    NOTIFICATION_VIEW,
]
# A restricted principal (student, guardian) holds only own-scoped keys, narrowed via
# RecordScope.OWN rather than the grant itself being unsafe.
E2E_STUDENT_PERMISSIONS = ["students.student.view"]
# The guardian role holds what a real `guardian` gets: every key whose `default_roles`
# name it (`registry.keys_for_role`), so the parent-portal journey meets the production
# grant set rather than a hand-kept subset that drifts as modules add portal keys. Each
# key is still `own`-scoped (the users below). Read when the command runs, not at import,
# so every app's `permissions` module has registered first.
#
# Why each module matters here: leave create/view (attendance.md §11 makes the requester a
# linked guardian; a live spec links the leave guardian to its own run-unique students via
# e2e/src/lib/live-guardian.ts), thread create/reply (communication.md §4), and the portal's
# own `parent-portal.dashboard.view` plus each card's read key.
E2E_GUARDIAN_ROLE_SLUG = "guardian"


def guardian_permissions() -> list[str]:
    return registry.keys_for_role(E2E_GUARDIAN_ROLE_SLUG)


# The `Guardian` person row's first name, last name and phone. The phone is the addressable
# part, mirrored in e2e/src/lib/seed-constants.ts: ids are generated per seed run, and
# `GET /guardians?search=` matches phone.
E2E_GUARDIAN_NAME = ("E2E", "Guardian")
E2E_GUARDIAN_PHONE = "+15550000010"

# Examinations (apps/examinations/permissions.py). Two identities, because §4 splits the
# module between them: `exam_staff` builds exams and schedules, a `teacher` sees only the
# exams they teach (`Exam.filter_assigned_to_user`).
#
# Their `exams.*` keys are read from the registry by role, not listed here, so the seed is
# never wider than the real role and a key the module adds later reaches the live lane
# without a second edit. `e2e_exam_staff_permissions`/`e2e_teacher_permissions` below.
E2E_EXAM_STAFF_EMAIL = "e2e-exam-staff@schoolhub.test"
E2E_TEACHER_EMAIL = "e2e-teacher@schoolhub.test"
# The reads exam staff's pickers make outside `exams.*`, each held by the real
# `exam_staff` through its module's ALL_STAFF: the class, section and subject selects,
# the curriculum check behind exam-subjects, the invigilator (`GET /staff`) and room
# (`GET /rooms`, which reads `timetable.timetable.view` — timetable declares no room view
# key) selects, and the session picker. Then `GET /jobs/{id}` and file downloads for the
# 202 + job actions (lesson L27).
E2E_EXAM_STAFF_READS = (
    "school.class.view",
    "school.section.view",
    "school.subject.view",
    "timetable.timetable.view",
    "academics.curriculum.view",
    "staff.staff.view",
    "school.academic-session.view",
    "platform.job.view",
    "platform.file.view",
)
# The teacher login's own `Staff` row. Its employee number is the idempotency key and
# what a live spec searches `GET /staff` by to allocate this teacher per run; no
# allocation is seeded, so the teacher sees nothing until a spec gives them one.
E2E_TEACHER_LOGIN_EMPLOYEE_NUMBER = "E2E-TEACHER-LOGIN"
E2E_TEACHER_LOGIN_NAME = ("E2E", "Subject Teacher")
E2E_TEACHER_LOGIN_PHONE = "+15550000004"


def _exams_keys_for(role: str) -> list[str]:
    return [spec.key for spec in registry.for_module("exams") if role in spec.default_roles]


def e2e_exam_staff_permissions() -> list[str]:
    return [*_exams_keys_for("exam_staff"), *E2E_EXAM_STAFF_READS]


def e2e_teacher_permissions() -> list[str]:
    return _exams_keys_for("teacher")


# Fees & finance (apps/fees_finance/permissions.py). One login per default finance role, each
# holding exactly that role's registry keys (`keys_for_role`), so a key the real role lacks
# fails in the live lane rather than passing on the admin's wider set. Two accountants: the
# second is the "other approver" a refund or expense needs, because the requester cannot
# decide their own (§7.3). `module.fees_finance` is enabled by `_ensure_portal_modules_enabled`;
# the head and draft structure are `seed_e2e_fees`'s. Mirrored in e2e/src/lib/seed-constants.ts.
E2E_ACCOUNTANT_EMAIL = "e2e-accountant@schoolhub.test"
E2E_ACCOUNTANT_APPROVER_EMAIL = "e2e-accountant-approver@schoolhub.test"
E2E_FINANCE_STAFF_EMAIL = "e2e-finance-staff@schoolhub.test"
E2E_FINANCE_OWNER_EMAIL = "e2e-finance-owner@schoolhub.test"


def e2e_finance_permissions(role: str) -> list[str]:
    return registry.keys_for_role(role)


# Transport. Each login holds exactly its default role's registry keys, at `all` scope as in
# production: the module narrows a driver to their own routes. The fleet, the driver's staff
# record and the fee head are `seed_e2e_transport`'s. Mirrored in e2e/src/lib/seed-constants.ts.
E2E_DRIVER_EMAIL = "e2e-driver@schoolhub.test"
E2E_DRIVER_NAME = ("E2E", "Driver")
E2E_TRANSPORT_MANAGER_EMAIL = "e2e-transport-manager@schoolhub.test"

E2E_STUDENT_A_NAME = ("E2E", "Student A")
E2E_STUDENT_B_NAME = ("E2E", "Student B")

# Communication's thread journey (communication.md §7, parent-portal.md §7). A guardian
# does not pick who reads their thread: `threads/routing.py` sends it to the class
# teacher of the child's active section. So the whole chain is seeded: a child enrolled
# in the baseline section, a guardian linked to that child with portal access and
# communications on, and a `Staff` row whose `user_id` is a login, set as the section's
# `class_teacher_staff_id`.
#
# Their own identities rather than the guardian and class teacher above, for two reasons.
# The leave guardian is linked to nobody on purpose (each leave spec links it to its own
# run-unique child), and a seeded link would chain specs through a shared child. And
# the class teacher above is `all`-scoped for the marking specs, while this one is
# `assigned`-scoped, the production default: thread visibility is membership, not record
# scope (ADR-0030), and only an `assigned` identity proves the routed teacher still sees it.
E2E_COMMS_GUARDIAN_EMAIL = "e2e-comms-guardian@schoolhub.test"
E2E_COMMS_GUARDIAN_NAME = ("E2E", "Comms Guardian")
E2E_COMMS_GUARDIAN_PHONE = "+15550000011"
E2E_COMMS_CLASS_TEACHER_EMAIL = "e2e-comms-class-teacher@schoolhub.test"
E2E_COMMS_CLASS_TEACHER_NAME = ("E2E", "Comms Class Teacher")
E2E_COMMS_CLASS_TEACHER_EMPLOYEE_NUMBER = "E2E-CLASS-TEACHER-1"
E2E_COMMS_STUDENT_ADMISSION_NUMBER = "E2E-STUDENT-COMMS"
E2E_COMMS_STUDENT_NAME = ("E2E", "Student Comms")

# A custom role holding both halves of the notice approval gate. No default role does
# (§4: authors `school_admin`, publishers `principal`/`school_owner`), so only a custom
# role lets the live spec replay L57's sequence: the owner submits, the principal returns
# it, this identity resubmits and is refused at publish while the owner may approve.
E2E_COMMS_NOTICE_AUTHOR_APPROVER_EMAIL = "e2e-comms-notice-dual@schoolhub.test"
E2E_NOTICE_AUTHOR_APPROVER_ROLE_SLUG = "e2e-notice-author-approver"
E2E_NOTICE_AUTHOR_APPROVER_PERMISSIONS = [
    "communication.notice.view",
    "communication.notice.create",
    "communication.notice.update",
    "communication.notice.publish",
    NOTIFICATION_VIEW,
]


class Command(BaseCommand):
    help = (
        "Seed the two tenants and the admin the e2e `live` lane's E2E_LIVE_* env "
        "defaults expect, plus enough baseline school_organization data for the "
        "academic-session activation journey to pass its completeness check, the "
        "academics fixtures (subject, curriculum row, teaching staff, principal "
        "approver) the curriculum/allocation/promotion specs need, and the timetable "
        "fixtures (bell schedule, rooms, a published week and one proposed "
        "substitution) the grid and substitution specs need, the examinations "
        "fixtures (exam-staff and assigned-teacher identities, a complete default "
        "grading scale) and the parent-portal fixtures (attendance, an outstanding "
        "invoice, a published result and a notice for the comms guardian's child), "
        "both tenants' transport fleets (with a driver and a transport manager login), and "
        "both tenants' live public websites."
    )

    @transaction.atomic
    def handle(self, *args, **options):
        if not settings.E2E_SEED_ALLOWED:
            raise CommandError(
                "seed_e2e_data creates accounts with public credentials and is off here "
                "(E2E_SEED_ALLOWED)."
            )
        tenant = ensure_tenant(E2E_TENANT_SLUG, "E2E School")
        other_tenant = ensure_tenant(E2E_OTHER_TENANT_SLUG, "E2E Other School")

        role = ensure_school_owner_role()
        ensure_seed_user(
            tenant,
            role,
            email=E2E_ADMIN_EMAIL,
            password=E2E_ADMIN_PASSWORD,
            first_name="E2E",
            last_name="Admin",
        )
        mfa_owner = ensure_seed_user(
            tenant,
            role,
            email=E2E_MFA_OWNER_EMAIL,
            password=E2E_ADMIN_PASSWORD,
            first_name=E2E_MFA_OWNER_NAME[0],
            last_name=E2E_MFA_OWNER_NAME[1],
        )
        mfa.reset(mfa_owner)
        # A distinct email (not the same one disambiguated by `school`) — lets a live spec
        # log in as a real admin of the *other* tenant to prove cross-tenant isolation
        # against a real second identity, not just a placeholder id under the first
        # tenant's own session.
        ensure_seed_user(
            other_tenant,
            role,
            email=E2E_OTHER_ADMIN_EMAIL,
            password=E2E_ADMIN_PASSWORD,
            first_name="E2E",
            last_name="Admin",
        )

        school_admin_role = ensure_role_with_permissions(
            tenant, "school_admin", "School Admin", E2E_SCHOOL_ADMIN_PERMISSIONS
        )
        ensure_seed_user(
            tenant,
            school_admin_role,
            email=E2E_SCHOOL_ADMIN_EMAIL,
            password=E2E_ADMIN_PASSWORD,
            first_name="E2E",
            last_name="School Admin",
        )
        principal_role = ensure_role_with_permissions(
            tenant, "principal", "Principal", E2E_PRINCIPAL_PERMISSIONS
        )
        ensure_seed_user(
            tenant,
            principal_role,
            email=E2E_PRINCIPAL_EMAIL,
            password=E2E_ADMIN_PASSWORD,
            first_name="E2E",
            last_name="Principal",
        )
        class_teacher_role = ensure_role_with_permissions(
            tenant, "class_teacher", "Class Teacher", E2E_CLASS_TEACHER_PERMISSIONS
        )
        ensure_seed_user(
            tenant,
            class_teacher_role,
            email=E2E_CLASS_TEACHER_EMAIL,
            password=E2E_ADMIN_PASSWORD,
            first_name="E2E",
            last_name="Class Teacher",
        )
        student_role = ensure_role_with_permissions(
            tenant, "student", "Student", E2E_STUDENT_PERMISSIONS, is_restricted_principal=True
        )
        student_user = ensure_seed_user(
            tenant,
            student_role,
            email=E2E_STUDENT_EMAIL,
            password=E2E_ADMIN_PASSWORD,
            first_name="E2E",
            last_name="Student",
            scope=RecordScope.OWN,
        )

        guardian_role = ensure_role_with_permissions(
            tenant,
            E2E_GUARDIAN_ROLE_SLUG,
            "Guardian",
            guardian_permissions(),
            is_restricted_principal=True,
        )
        guardian_user = ensure_seed_user(
            tenant,
            guardian_role,
            email=E2E_GUARDIAN_EMAIL,
            password=E2E_ADMIN_PASSWORD,
            first_name=E2E_GUARDIAN_NAME[0],
            last_name=E2E_GUARDIAN_NAME[1],
            scope=RecordScope.OWN,
        )
        comms_guardian_user = ensure_seed_user(
            tenant,
            guardian_role,
            email=E2E_COMMS_GUARDIAN_EMAIL,
            password=E2E_ADMIN_PASSWORD,
            first_name=E2E_COMMS_GUARDIAN_NAME[0],
            last_name=E2E_COMMS_GUARDIAN_NAME[1],
            scope=RecordScope.OWN,
        )
        comms_class_teacher_user = ensure_seed_user(
            tenant,
            class_teacher_role,
            email=E2E_COMMS_CLASS_TEACHER_EMAIL,
            password=E2E_ADMIN_PASSWORD,
            first_name=E2E_COMMS_CLASS_TEACHER_NAME[0],
            last_name=E2E_COMMS_CLASS_TEACHER_NAME[1],
            scope=RecordScope.ASSIGNED,
        )

        notice_dual_role = ensure_role_with_permissions(
            tenant,
            E2E_NOTICE_AUTHOR_APPROVER_ROLE_SLUG,
            "Notice author and approver",
            E2E_NOTICE_AUTHOR_APPROVER_PERMISSIONS,
        )
        ensure_seed_user(
            tenant,
            notice_dual_role,
            email=E2E_COMMS_NOTICE_AUTHOR_APPROVER_EMAIL,
            password=E2E_ADMIN_PASSWORD,
            first_name="E2E",
            last_name="Notice Author Approver",
        )

        exam_staff_role = ensure_role_with_permissions(
            tenant, "exam_staff", "Exam Staff", e2e_exam_staff_permissions()
        )
        ensure_seed_user(
            tenant,
            exam_staff_role,
            email=E2E_EXAM_STAFF_EMAIL,
            password=E2E_ADMIN_PASSWORD,
            first_name="E2E",
            last_name="Exam Staff",
        )
        teacher_role = ensure_role_with_permissions(
            tenant, "teacher", "Teacher", e2e_teacher_permissions()
        )
        # `assigned`, as in production: the point of this identity is that it sees only
        # what it teaches, which an `all`-scoped teacher could never show.
        teacher_user = ensure_seed_user(
            tenant,
            teacher_role,
            email=E2E_TEACHER_EMAIL,
            password=E2E_ADMIN_PASSWORD,
            first_name=E2E_TEACHER_LOGIN_NAME[0],
            last_name=E2E_TEACHER_LOGIN_NAME[1],
            scope=RecordScope.ASSIGNED,
        )

        # The finance logins. Each default role, built the way `exam_staff` is: a tenant-scoped
        # role holding exactly the registry's keys for that slug.
        for role_slug, role_name, emails in (
            (
                "accountant",
                "Accountant",
                ((E2E_ACCOUNTANT_EMAIL, "Accountant"), (E2E_ACCOUNTANT_APPROVER_EMAIL, "Approver")),
            ),
            ("finance_staff", "Finance Staff", ((E2E_FINANCE_STAFF_EMAIL, "Finance Staff"),)),
            ("school_owner", "School Owner", ((E2E_FINANCE_OWNER_EMAIL, "School Owner"),)),
        ):
            finance_role = ensure_role_with_permissions(
                tenant, role_slug, role_name, e2e_finance_permissions(role_slug)
            )
            for email, last_name in emails:
                ensure_seed_user(
                    tenant,
                    finance_role,
                    email=email,
                    password=E2E_ADMIN_PASSWORD,
                    first_name="E2E",
                    last_name=last_name,
                )

        for role_slug, role_name, email, (first_name, last_name) in (
            ("transport_staff", "Transport Staff", E2E_DRIVER_EMAIL, E2E_DRIVER_NAME),
            (
                "transport_manager",
                "Transport Manager",
                E2E_TRANSPORT_MANAGER_EMAIL,
                ("E2E", "Transport Manager"),
            ),
        ):
            ensure_seed_user(
                tenant,
                ensure_role_with_permissions(
                    tenant, role_slug, role_name, registry.keys_for_role(role_slug)
                ),
                email=email,
                password=E2E_ADMIN_PASSWORD,
                first_name=first_name,
                last_name=last_name,
            )

        with tenant_context(tenant.id):
            self._ensure_seven_day_week(tenant)
            campus = self._ensure_campus(tenant)
            school_class, section = self._ensure_class_and_section(tenant, campus)
            self._ensure_second_campus_section(tenant, school_class)
            session = self._ensure_baseline_session(tenant)
            self._ensure_students_module_enabled(tenant)
            self._ensure_students(tenant, campus, student_user_id=student_user.id)
            self._ensure_guardian(tenant, guardian_user_id=guardian_user.id)
            self._ensure_academics_enabled(tenant)
            self._ensure_staff_module_enabled(tenant)
            subject = self._ensure_subject(tenant)
            self._ensure_curriculum(
                tenant, session=session, school_class=school_class, subject=subject
            )
            teacher = self._ensure_teaching_staff(
                tenant,
                campus,
                employee_number=E2E_TEACHER_EMPLOYEE_NUMBER,
                name=E2E_TEACHER_NAME,
                phone="+15550000001",
            )
            substitute = self._ensure_teaching_staff(
                tenant,
                campus,
                employee_number=E2E_SUBSTITUTE_EMPLOYEE_NUMBER,
                name=E2E_SUBSTITUTE_NAME,
                phone="+15550000002",
            )

            # Timetable. Ordered by dependency, and the allocation is not optional
            # bookkeeping: `conflicts._unallocated_teachers` is a *hard* finding, so a
            # seeded grid whose teacher holds no allocation would report
            # `teacher_not_allocated` on every taught cell and refuse to publish — a
            # fixture that can only ever assert its own broken setup.
            self._ensure_timetable_enabled(tenant)
            periods = self._ensure_periods(tenant)
            rooms = self._ensure_rooms(tenant, campus)
            self._ensure_teacher_allocation(
                tenant, session=session, section=section, subject=subject, teacher=teacher
            )
            slots = self._ensure_timetable_slots(
                tenant,
                session=session,
                section=section,
                subject=subject,
                teacher=teacher,
                periods=periods,
                rooms=rooms,
            )
            self._ensure_substitution(
                tenant, slots=slots, absent_staff=teacher, substitute_staff=substitute
            )

            # Attendance. The leave catalogue is seeded rather than created by a test: the
            # writes are `hr_leave`'s (`hr.leave-type.*`, behind `module.hr`), and the live
            # lane runs with attendance only.
            self._ensure_attendance_enabled(tenant)
            self._ensure_leave_types(tenant)

            # Communication: the thread-routing chain (see E2E_COMMS_GUARDIAN_EMAIL).
            self._ensure_communication_enabled(tenant)

            # Fees, with online payments on: `online-payments.spec.ts`.
            self._ensure_fees_enabled(tenant)
            comms_class_teacher = self._ensure_teaching_staff(
                tenant,
                campus,
                employee_number=E2E_COMMS_CLASS_TEACHER_EMPLOYEE_NUMBER,
                name=E2E_COMMS_CLASS_TEACHER_NAME,
                phone="+15550000003",
                user_id=comms_class_teacher_user.id,
            )
            self._ensure_comms_student(
                tenant,
                campus,
                session=session,
                school_class=school_class,
                section=section,
                class_teacher=comms_class_teacher,
                guardian_user_id=comms_guardian_user.id,
            )
            self._ensure_portal_modules_enabled(tenant)
            self._ensure_examinations_enabled(tenant)
            self._ensure_teacher_login_staff(tenant, campus, user=teacher_user)
            self._ensure_teaching_staff(
                tenant,
                campus,
                employee_number=E2E_MFA_OWNER_EMPLOYEE_NUMBER,
                name=E2E_MFA_OWNER_NAME,
                phone="+15550000006",
                user_id=mfa_owner.id,
            )
            self._ensure_website_enabled(tenant)
            self._ensure_admissions_enabled(tenant)
            self._ensure_certificates_enabled(tenant)
            self._ensure_inventory_enabled(tenant)
            self._ensure_reports_enabled(tenant)
            self._ensure_feature_enabled(tenant, "module.transport")

        # The grading scale is the examinations module's to write (ADR-0013: `core`
        # imports no app), so it is seeded by that module's own command, by name.
        call_command("seed_e2e_examinations", tenant=tenant.slug)

        # The *other* tenant needs the academics flag too, and for a reason easy to get
        # backwards: `TenantScopedViewSetMixin` checks `required_feature` *before*
        # `required_permission` (apps/academics/views.py's header), so a cross-tenant probe
        # against a tenant with the module off answers 403 `module_disabled` — never
        # reaching the row lookup that is what the isolation specs actually assert. A
        # 404-vs-403 spec run against a flag-disabled second tenant would pass or fail for
        # a reason that has nothing to do with RLS.
        with tenant_context(other_tenant.id):
            self._ensure_academics_enabled(other_tenant)
            # Same reasoning, one module along: `module.timetable` also defaults off, so
            # a cross-tenant probe against a room, period, slot or substitution would be
            # answered 403 `module_disabled` by the feature gate before it ever reached
            # the row lookup that is what an isolation spec actually asserts.
            self._ensure_timetable_enabled(other_tenant)
            # And once more for attendance, for the same 403-before-404 reason.
            self._ensure_attendance_enabled(other_tenant)
            self._ensure_leave_types(other_tenant)
            # And for communication: the thread isolation probes must reach the lookup.
            self._ensure_communication_enabled(other_tenant)
            # And for the portal and the modules its tabs read.
            self._ensure_portal_modules_enabled(other_tenant)
            # And for examinations.
            self._ensure_examinations_enabled(other_tenant)
            # And for the website: its public site is the cross-tenant probe's target.
            self._ensure_website_enabled(other_tenant)
            # And for admissions: a token of this school sent with the other's slug must be
            # refused by the token lookup, not by the module gate.
            self._ensure_admissions_enabled(other_tenant)
            # And for certificates: the isolation probes must reach the lookup.
            self._ensure_certificates_enabled(other_tenant)
            self._ensure_inventory_enabled(other_tenant)
            self._ensure_reports_enabled(other_tenant)
            # And for transport.
            self._ensure_feature_enabled(other_tenant, "module.transport")

        # The parent portal's per-card records for the comms child (attendance, an
        # outstanding invoice, a published result, a notice). They live in the portal app's
        # own command, which reaches those modules through their services: `core` imports
        # no app (ADR-0013, tests/test_import_boundaries.py). Same transaction as this one.
        call_command("seed_e2e_portal", stdout=self.stdout)

        # The fees dashboard's fee head and draft structure; after the portal's, whose active
        # structure shares the baseline class.
        call_command("seed_e2e_fees", stdout=self.stdout)

        # A report delivery to the admin, which only the scheduler can make.
        call_command("seed_e2e_reporting", stdout=self.stdout)
        # Both schools' fleets, the driver login's record and the fee head riders are billed under.
        call_command("seed_e2e_transport", stdout=self.stdout)

        self._ensure_platform_operator()
        self._ensure_fresh_school(role)

        # Both tenants' public sites (pages, news, an event, an album, a published site), for
        # the website specs. The website module's own command writes its models, as the
        # portal's does; the `module.website` flag above is this command's (flags are core's).
        call_command("seed_e2e_website", stdout=self.stdout)

        self.stdout.write(
            self.style.SUCCESS(
                f"Seeded tenant '{tenant.slug}' with admin {E2E_ADMIN_EMAIL}, school admin "
                f"{E2E_SCHOOL_ADMIN_EMAIL}, principal {E2E_PRINCIPAL_EMAIL}, student "
                f"{E2E_STUDENT_EMAIL}, guardians {E2E_GUARDIAN_EMAIL} and "
                f"{E2E_COMMS_GUARDIAN_EMAIL}, and class teacher "
                f"{E2E_COMMS_CLASS_TEACHER_EMAIL}; tenant "
                f"'{E2E_OTHER_TENANT_SLUG}' with admin {E2E_OTHER_ADMIN_EMAIL}; tenant "
                f"'{E2E_FRESH_TENANT_SLUG}' with owner {E2E_FRESH_OWNER_EMAIL}; platform "
                f"operator {E2E_PLATFORM_OPERATOR_EMAIL}"
            )
        )

    def _ensure_fresh_school(self, owner_role: Role) -> Tenant:
        """The onboarding journey's school: an owner, the modules on, no structure at all.

        It is created directly, not through `provision_tenant`, so it seeds the system ledger
        accounts itself, as provisioning does (fees-finance §6): a fee head needs an income
        account, and no screen creates the system ones.
        """
        fresh = ensure_tenant(E2E_FRESH_TENANT_SLUG, E2E_FRESH_TENANT_NAME)
        ensure_seed_user(
            fresh,
            owner_role,
            email=E2E_FRESH_OWNER_EMAIL,
            password=E2E_ADMIN_PASSWORD,
            first_name="E2E",
            last_name="Fresh Owner",
        )
        with tenant_context(fresh.id):
            for key in E2E_FRESH_MODULES:
                self._ensure_feature_enabled(fresh, key)
        call_command("seed_finance_accounts", tenant_slug=fresh.slug, stdout=self.stdout)
        return fresh

    def _ensure_platform_operator(self) -> User:
        """A `platform_super_admin` with TOTP on, whose secret the live lane knows.

        The console refuses a token without a second factor, so the live spec signs in as
        a real operator does: password, then a code computed from this secret. The secret
        is re-set on every run, which also clears the last accepted time step, and any
        lockout an earlier run's wrong codes left.
        """
        operator, created = User.objects.get_or_create(
            email=E2E_PLATFORM_OPERATOR_EMAIL,
            tenant=None,
            defaults={
                "first_name": "E2E",
                "last_name": "Platform Operator",
                "is_platform": True,
                "is_active": True,
            },
        )
        if created:
            operator.set_password(E2E_ADMIN_PASSWORD)
        operator.mfa_secret = crypto.encrypt({"secret": E2E_PLATFORM_TOTP_SECRET})
        operator.mfa_last_timecode = None
        operator.mfa_failed_attempts = 0
        operator.mfa_locked_until = None
        operator.mfa_enabled = True
        operator.password_failed_attempts = 0
        operator.password_last_failed_at = None
        operator.save()
        role = Role.objects.get(tenant=None, slug="platform_super_admin", deleted_at__isnull=True)
        UserRole.objects.get_or_create(user=operator, role=role, scope=RecordScope.ALL)
        return operator

    def _ensure_seven_day_week(self, tenant: Tenant) -> None:
        """The live lane marks attendance for *today*, and today is not always a weekday.

        A school week of Monday to Friday refuses the date on a Saturday or Sunday
        ("is not a working day for this school"), so the live specs would pass or fail with the
        day they run. The e2e tenant works every day, as the backend tests' `open_all_week` does.
        Merged into the existing `academic` settings, so anything else configured stays.
        """
        row, _ = TenantSettings.all_tenants.get_or_create(tenant=tenant)
        row.academic = {**(row.academic or {}), "working_days": [0, 1, 2, 3, 4, 5, 6]}
        row.save(update_fields=["academic", "updated_at"])

    def _ensure_feature_enabled(self, tenant: Tenant, key: str) -> None:
        """Switch `key` on for `tenant`. Every module flag the live lane needs defaults off.

        `update_or_create`, not `get_or_create`: a prior run (or someone poking at the
        override in the admin) could have left this row `enabled=False`, and
        `get_or_create` only sets `defaults` on *creation*, so it would leave a disabled
        row disabled and reintroduce the `module_disabled` 403s this exists to prevent.
        """
        flag = FeatureFlag.objects.get(key=key)
        TenantFeatureOverride.objects.update_or_create(
            tenant=tenant,
            feature_flag=flag,
            defaults={"enabled": True, "reason": "e2e live-lane fixture"},
        )

    def _ensure_students_module_enabled(self, tenant: Tenant) -> None:
        """`module.students` defaults off (features.py) — every endpoint 403s with
        `module_disabled` until a tenant is explicitly onboarded onto it, same recipe
        `apps/student_management/tests/factories.py::enable_feature` uses.

        `update_or_create`, not `get_or_create`: a prior run (or someone poking at the
        override in the admin) could have left this row `enabled=False`, and
        `get_or_create` only sets `defaults` on *creation* — it would leave an existing,
        disabled row disabled forever, silently reintroducing the very `module_disabled`
        403s this seed step exists to prevent.
        """
        self._ensure_feature_enabled(tenant, "module.students")

    def _ensure_academics_enabled(self, tenant: Tenant) -> None:
        """`module.academics` defaults off (apps/academics/features.py).

        Same `update_or_create`-not-`get_or_create` reasoning as
        `_ensure_students_module_enabled` above — an existing `enabled=False` row would
        survive a re-seed and 403 every academics endpoint with `module_disabled`.

        Called for *both* tenants (see `handle`): the second one needs the module on for
        a cross-tenant probe to reach the row lookup and answer 404 rather than being
        turned away by the feature gate first.
        """
        self._ensure_feature_enabled(tenant, "module.academics")

    def _ensure_timetable_enabled(self, tenant: Tenant) -> None:
        """`module.timetable` defaults off (apps/timetable/features.py).

        Same `update_or_create`-not-`get_or_create` reasoning as
        `_ensure_students_module_enabled` above. Called for *both* tenants (see
        `handle`) for the same reason `module.academics` is.
        """
        self._ensure_feature_enabled(tenant, "module.timetable")

    def _ensure_attendance_enabled(self, tenant: Tenant) -> None:
        """`module.attendance` defaults off (apps/attendance/features.py).

        Same `update_or_create`-not-`get_or_create` reasoning as
        `_ensure_students_module_enabled`, and called for both tenants for the
        same 403-before-404 reason `_ensure_timetable_enabled` is.
        """
        self._ensure_feature_enabled(tenant, "module.attendance")

    def _ensure_examinations_enabled(self, tenant: Tenant) -> None:
        """`module.examinations` defaults off (apps/examinations/features.py).

        Same `update_or_create`-not-`get_or_create` reasoning as
        `_ensure_students_module_enabled`, and called for both tenants for the
        same 403-before-404 reason `_ensure_timetable_enabled` is.
        """
        self._ensure_feature_enabled(tenant, "module.examinations")

    def _ensure_teacher_login_staff(self, tenant: Tenant, campus: Campus, *, user: User) -> Staff:
        """The `Staff` row behind `E2E_TEACHER_EMAIL`, active and teaching.

        Every `assigned` hook resolves a user to their teaching through
        `staff.user_id`, so a teacher login with no staff row sees nothing however it
        is allocated. Keyed on `user_id` (unique per tenant among live rows), and an
        existing row is brought back to active teaching rather than trusted: a row a
        spec or a person had exited would otherwise hide every exam for a reason no
        spec is testing.
        """
        staff, created = Staff.objects.alive().get_or_create(
            tenant=tenant,
            user_id=user.id,
            defaults={
                "employee_number": E2E_TEACHER_LOGIN_EMPLOYEE_NUMBER,
                "first_name": E2E_TEACHER_LOGIN_NAME[0],
                "last_name": E2E_TEACHER_LOGIN_NAME[1],
                "staff_type": StaffType.TEACHING,
                "employment_status": EmploymentStatus.ACTIVE,
                "campus": campus,
                "joining_date": "2026-01-01",
                "phone": E2E_TEACHER_LOGIN_PHONE,
            },
        )
        if not created and (
            staff.staff_type != StaffType.TEACHING
            or staff.employment_status != EmploymentStatus.ACTIVE
        ):
            staff.staff_type = StaffType.TEACHING
            staff.employment_status = EmploymentStatus.ACTIVE
            staff.save(update_fields=["staff_type", "employment_status", "updated_at"])
        return staff

    def _ensure_leave_types(self, tenant: Tenant) -> list[LeaveType]:
        """The two §6 names, one of which requires an attachment.

        Two rather than one so a spec can prove the `requires_attachment` refusal
        against a real type instead of mutating a shared row out from under
        another worker.
        """
        specs = (
            ("Sick Leave", "SICK", True),
            ("Casual Leave", "CASUAL", False),
        )
        seeded = []
        for name, code, requires_attachment in specs:
            leave_type, _ = LeaveType.objects.update_or_create(
                tenant=tenant,
                code=code,
                defaults={
                    "name": name,
                    "applies_to": LeaveAppliesTo.BOTH,
                    "requires_attachment": requires_attachment,
                    "is_active": True,
                },
            )
            seeded.append(leave_type)
        return seeded

    def _ensure_staff_module_enabled(self, tenant: Tenant) -> None:
        """`module.staff` defaults off, and the academics lane needs it on.

        Not because any academics endpoint checks it — they check `module.academics` —
        but because the *only* way to discover the seeded teacher's id is
        `GET /staff?search=…`, which is behind `module.staff`. The allocation grid's
        teacher picker is the same call. Without this flag the seeded staff row exists
        but nothing can look it up, which is indistinguishable from not seeding it.
        """
        self._ensure_feature_enabled(tenant, "module.staff")

    def _ensure_communication_enabled(self, tenant: Tenant) -> None:
        """`module.communication` defaults off (apps/communication/features.py).

        Same `update_or_create`-not-`get_or_create` reasoning as
        `_ensure_students_module_enabled`, and called for both tenants for the same
        403-before-404 reason `_ensure_timetable_enabled` is.
        """
        self._ensure_feature_enabled(tenant, "module.communication")

    def _ensure_website_enabled(self, tenant: Tenant) -> None:
        """`module.website` defaults off (apps/website_cms/features.py).

        Without it every public read 404s whatever is published, so the website specs could
        not tell a live site from a disabled module. Called for both tenants.
        """
        self._ensure_feature_enabled(tenant, "module.website")

    def _ensure_admissions_enabled(self, tenant: Tenant) -> None:
        """`module.admissions` defaults off (apps/admissions/features.py); without it every
        public admissions route 404s. Called for both tenants (`admissions-public.spec.ts`)."""
        self._ensure_feature_enabled(tenant, "module.admissions")

    def _ensure_certificates_enabled(self, tenant: Tenant) -> None:
        """`module.certificates` defaults off (apps/certificates_documents/features.py). Called
        for both tenants (`certificates.spec.ts`), which makes its own templates and documents."""
        self._ensure_feature_enabled(tenant, "module.certificates")

    def _ensure_inventory_enabled(self, tenant: Tenant) -> None:
        """`module.inventory` defaults off (apps/inventory_assets/features.py). Called for both
        tenants, so `inventory-purchase-to-stock.spec.ts`'s other school gets the 404, not the
        403 of a disabled module."""
        self._ensure_feature_enabled(tenant, "module.inventory")

    def _ensure_reports_enabled(self, tenant: Tenant) -> None:
        """`module.reports` defaults off (apps/reporting_analytics/features.py). Called for both
        tenants, so `tenant-isolation.spec.ts`'s other school gets the 404, not the 403 of a
        disabled module."""
        self._ensure_feature_enabled(tenant, "module.reports")

    def _ensure_fees_enabled(self, tenant: Tenant) -> None:
        """`module.fees_finance` and `fees.online-payments` both default off.

        The system ledger accounts come from `seed_finance_accounts` by name rather than
        an import: core imports no app (ADR-0013). Fee income (4000) is what a spec's
        fee head posts to. The gateway account is not seeded: the spec saves it through
        `PUT /payment-gateway-accounts/current`, which is what it proves.
        """
        for key in ("module.fees_finance", "fees.online-payments"):
            self._ensure_feature_enabled(tenant, key)
        call_command("seed_finance_accounts", tenant_slug=tenant.slug, stdout=self.stdout)

    def _ensure_comms_student(
        self,
        tenant: Tenant,
        campus: Campus,
        *,
        session: AcademicSession,
        school_class: Class,
        section: Section,
        class_teacher: Staff,
        guardian_user_id: uuid.UUID,
    ) -> Student:
        """The child a guardian's thread is about, wired so routing finds a class teacher.

        `routing.route_guardian_thread` reads the student's *active* enrollment, that
        section's `class_teacher_staff_id`, and the staff row's `user_id`; any missing
        link sends the thread to the fallback role instead, and the spec would prove
        the fallback rather than the class-teacher route.

        Setting the baseline section's class teacher is safe for the other specs: the
        marking and leave specs build their own sections, and the `all`-scoped class
        teacher above does not depend on it.

        The guardian link is `update_or_create` so a rerun restores `has_portal_access`
        and `receives_communications`: a revoked link would hide the thread from the
        guardian (ADR-0030) and fail the journey for a reason it is not testing.
        """
        Section.objects.filter(pk=section.pk).update(class_teacher_staff_id=class_teacher.pk)

        student, _ = Student.objects.get_or_create(
            tenant=tenant,
            admission_number=E2E_COMMS_STUDENT_ADMISSION_NUMBER,
            defaults={
                "first_name": E2E_COMMS_STUDENT_NAME[0],
                "last_name": E2E_COMMS_STUDENT_NAME[1],
                "date_of_birth": "2016-09-01",
                "gender": Gender.UNSPECIFIED,
                "campus": campus,
                "admission_date": "2026-01-01",
            },
        )
        # One row per (student, session), so the lookup is the idempotency key.
        StudentEnrollment.objects.get_or_create(
            tenant=tenant,
            student=student,
            academic_session=session,
            defaults={
                "school_class": school_class,
                "section": section,
                "enrollment_date": session.start_date,
                "status": EnrollmentStatus.ACTIVE,
            },
        )

        guardian, _ = Guardian.objects.get_or_create(
            tenant=tenant,
            user_id=guardian_user_id,
            defaults={
                "first_name": E2E_COMMS_GUARDIAN_NAME[0],
                "last_name": E2E_COMMS_GUARDIAN_NAME[1],
                "phone": E2E_COMMS_GUARDIAN_PHONE,
            },
        )
        StudentGuardian.objects.update_or_create(
            tenant=tenant,
            student=student,
            guardian=guardian,
            defaults={"has_portal_access": True, "receives_communications": True},
            create_defaults={
                "relationship": Relationship.MOTHER,
                "is_primary": True,
                "has_portal_access": True,
                "receives_communications": True,
            },
        )
        return student

    # ------------------------------------------------------------------
    # Parent portal (docs/03-modules/parent-portal.md)
    # ------------------------------------------------------------------

    def _ensure_portal_modules_enabled(self, tenant: Tenant) -> None:
        """The portal and the default-off modules behind its fees, results and library tabs.

        Called for both tenants, so the other tenant's isolation probes reach the row
        lookup (a 404 or an empty list) instead of a 403 `module_disabled`.
        """
        for key in (
            "module.parent_portal",
            "module.fees_finance",
            "module.examinations",
            "module.library",
        ):
            self._ensure_feature_enabled(tenant, key)

    def _ensure_subject(self, tenant: Tenant) -> Subject:
        subject, _ = Subject.objects.get_or_create(
            tenant=tenant,
            code=E2E_SUBJECT_CODE,
            defaults={"name": E2E_SUBJECT_NAME, "is_active": True},
        )
        return subject

    def _ensure_curriculum(
        self, tenant: Tenant, *, session: AcademicSession, school_class: Class, subject: Subject
    ) -> ClassSubject:
        """One `class_subjects` row: the baseline class studies the baseline subject.

        `campus=None` on purpose — "applies to every campus" (the model's own help text),
        which is what the unique constraint's `nulls_distinct=False` is there to make
        idempotent. Written through the ORM rather than
        `school_organization.services.map_subject_to_class`: the service is the API's
        path and re-raises a `Conflict` on a duplicate, which would make a second
        `seed_e2e_data` run fail rather than converge.
        """
        curriculum, _ = ClassSubject.objects.get_or_create(
            tenant=tenant,
            academic_session=session,
            school_class=school_class,
            subject=subject,
            campus=None,
            defaults={"weekly_periods": 4, "is_elective": False},
        )
        return curriculum

    def _ensure_teaching_staff(
        self,
        tenant: Tenant,
        campus: Campus,
        *,
        employee_number: str,
        name: tuple[str, str],
        phone: str,
        user_id: uuid.UUID | None = None,
    ) -> Staff:
        """One active teaching staff member — `assert_staff_is_active_teacher` (§11)
        refuses anyone who is not both, so a non-teaching or exited fixture would make
        every allocation spec fail for a reason unrelated to what it is testing.

        Parameterised rather than hardcoded because the timetable lane needs a *second*
        one: a substitution's substitute may not be its absentee (§11, and the
        `substitutions_substitute_differs_from_absentee` check constraint behind it), so
        a single teacher cannot stand on both sides of one.

        Created through the ORM with an explicit `employee_number` rather than through
        `staff_management.staff.services.create.create_staff`, which allocates one from the tenant's
        numbering pattern via `TenantCounter` — a fresh number every run, so the row
        could not be looked up again and re-seeding would pile up staff. The explicit
        number is the idempotency key, exactly as `admission_number` is for the seeded
        students.

        `user_id` links the row to a login. The two timetable teachers have none; the
        communication class teacher does, because thread routing resolves the section's
        `class_teacher_staff_id` to a user through `staff.user_id`.
        """
        staff, _ = Staff.objects.get_or_create(
            tenant=tenant,
            employee_number=employee_number,
            defaults={
                "first_name": name[0],
                "last_name": name[1],
                "staff_type": StaffType.TEACHING,
                "employment_status": EmploymentStatus.ACTIVE,
                "campus": campus,
                "joining_date": "2026-01-01",
                "phone": phone,
                "user_id": user_id,
            },
        )
        return staff

    def _ensure_students(
        self, tenant: Tenant, campus: Campus, *, student_user_id: uuid.UUID
    ) -> None:
        """Two baseline students for the record-scope CUJ: "A" is what the seeded
        `student`-role user (`user_id=student_user_id`) must be able to see via
        `RecordScope.OWN`; "B" has no linked user and is what that same user must get a
        404 on — proving the scope filters, not just the permission key.
        """
        self._ensure_baseline_student(
            tenant,
            campus,
            admission_number="E2E-STUDENT-A",
            name=E2E_STUDENT_A_NAME,
            date_of_birth="2015-06-01",
            user_id=student_user_id,
        )
        self._ensure_baseline_student(
            tenant,
            campus,
            admission_number="E2E-STUDENT-B",
            name=E2E_STUDENT_B_NAME,
            date_of_birth="2016-06-01",
        )

    def _ensure_guardian(self, tenant: Tenant, *, guardian_user_id: uuid.UUID) -> None:
        """The `Guardian` person row behind the seeded guardian login, linked to no student.

        A student link is what makes the login useful, and each live spec makes its own
        against its own run-unique students. `user_id` is the lookup key, as for the
        baseline student: `guardians_unique_user_per_tenant` makes it unique, so a rerun
        finds this row rather than adding a second.
        """
        Guardian.objects.get_or_create(
            tenant=tenant,
            user_id=guardian_user_id,
            defaults={
                "first_name": E2E_GUARDIAN_NAME[0],
                "last_name": E2E_GUARDIAN_NAME[1],
                "phone": E2E_GUARDIAN_PHONE,
            },
        )

    def _ensure_baseline_student(
        self,
        tenant: Tenant,
        campus: Campus,
        *,
        admission_number: str,
        name: tuple[str, str],
        date_of_birth: str,
        user_id: uuid.UUID | None = None,
    ) -> None:
        # `user_id`, not `admission_number`, is the lookup key when linking a student to a
        # real user: `Student.user_id` is unique, so a second run with the same
        # `student_user_id` must find "A" by that link rather than by name/admission
        # number, which `get_or_create`'s `defaults` would otherwise let drift.
        lookup: dict[str, object] = (
            {"tenant": tenant, "user_id": user_id}
            if user_id
            else {"tenant": tenant, "admission_number": admission_number}
        )
        Student.objects.get_or_create(
            **lookup,
            defaults={
                "admission_number": admission_number,
                "first_name": name[0],
                "last_name": name[1],
                "date_of_birth": date_of_birth,
                "gender": Gender.UNSPECIFIED,
                "campus": campus,
                "admission_date": "2026-01-01",
            },
        )

    def _ensure_campus(self, tenant: Tenant) -> Campus:
        campus, _ = Campus.objects.get_or_create(
            tenant=tenant,
            code=E2E_CAMPUS_CODE,
            defaults={"name": "Main Campus", "is_primary": True, "is_active": True},
        )
        return campus

    def _ensure_class_and_section(self, tenant: Tenant, campus: Campus) -> tuple[Class, Section]:
        """Returns both: the academics curriculum row maps a subject *to* the class,
        while every timetable row below hangs off the section — a slot's cell is
        (session, section, weekday, period), and a teacher allocation is section-scoped
        too."""
        school_class, _ = Class.objects.get_or_create(
            tenant=tenant,
            name=E2E_CLASS_NAME,
            defaults={"level": 1, "is_active": True},
        )
        section, _ = Section.objects.get_or_create(
            tenant=tenant,
            school_class=school_class,
            campus=campus,
            name=E2E_SECTION_NAME,
            defaults={"capacity": 30, "is_active": True},
        )
        return school_class, section

    def _ensure_second_campus_section(self, tenant: Tenant, school_class: Class) -> Section:
        """A second campus plus a same-class section — the inter-campus transfer
        journey's destination. See `E2E_SECOND_CAMPUS_SECTION_CAPACITY`'s own comment for
        why the capacity is generous rather than the baseline section's 30."""
        campus, _ = Campus.objects.get_or_create(
            tenant=tenant,
            code=E2E_SECOND_CAMPUS_CODE,
            defaults={"name": E2E_SECOND_CAMPUS_NAME, "is_primary": False, "is_active": True},
        )
        section, _ = Section.objects.get_or_create(
            tenant=tenant,
            school_class=school_class,
            campus=campus,
            name=E2E_SECOND_CAMPUS_SECTION_NAME,
            defaults={"capacity": E2E_SECOND_CAMPUS_SECTION_CAPACITY, "is_active": True},
        )
        return section

    def _ensure_baseline_session(self, tenant: Tenant) -> AcademicSession:
        """Returns the session — the curriculum row is session-scoped, so the academics
        builders need the row this step either found or created, not just the fact that
        one exists."""
        existing = AcademicSession.objects.filter(tenant=tenant, name=E2E_SESSION_NAME).first()
        if existing is not None:
            return existing

        today = timezone.now().date()
        start_date = today - timedelta(days=30)
        end_date = start_date + timedelta(days=364)

        session = AcademicSession.objects.create(
            tenant=tenant,
            name=E2E_SESSION_NAME,
            start_date=start_date,
            end_date=end_date,
            status=SessionStatus.ACTIVE,
            is_current=True,
        )
        Term.objects.create(
            tenant=tenant,
            academic_session=session,
            name="Full Year",
            sequence=1,
            start_date=start_date,
            end_date=end_date,
        )
        return session

    # ------------------------------------------------------------------
    # Timetable (docs/03-modules/timetable.md)
    # ------------------------------------------------------------------

    def _ensure_periods(self, tenant: Tenant) -> dict[int, Period]:
        """The bell schedule, keyed by `sequence`.

        Keyed by sequence rather than returned as a list because every builder below
        names a cell by the period it runs in ("the taught period", "the assembly
        period"); ids are generated per seed run and would have to be looked back up.

        Written through the ORM rather than through `PeriodSerializer`, whose
        `validate` calls `assert_period_does_not_overlap` and would raise on the second
        run — the same reason `_ensure_curriculum` bypasses `map_subject_to_class`.
        Keeping the rows in `E2E_PERIODS` non-overlapping is this fixture's own job in
        exchange.

        `campus=None` is part of the *lookup*, not merely a default:
        `periods_unique_sequence_per_campus` is declared `nulls_distinct=False`
        precisely so a tenant-wide sequence is unique, which is what makes finding the
        row again on a re-run work at all.
        """
        periods: dict[int, Period] = {}
        for name, sequence, start_time, end_time, is_break, weekdays in E2E_PERIODS:
            period, _ = Period.objects.get_or_create(
                tenant=tenant,
                campus=None,
                sequence=sequence,
                defaults={
                    "name": name,
                    "start_time": start_time,
                    "end_time": end_time,
                    "is_break": is_break,
                    "weekdays": weekdays,
                },
            )
            periods[sequence] = period
        return periods

    def _ensure_rooms(self, tenant: Tenant, campus: Campus) -> dict[str, Room]:
        """Rooms on the seeded campus, keyed by code.

        `rooms_unique_code_per_campus` makes (campus, code) the natural idempotency
        key here, exactly as `code` is for a campus and `admission_number` is for a
        student. Rooms are campus-bound by the model (`campus` is non-null), so unlike
        the bell schedule above there is no tenant-wide option to weigh.
        """
        rooms: dict[str, Room] = {}
        for code, name, room_type, capacity in E2E_ROOMS:
            room, _ = Room.objects.get_or_create(
                tenant=tenant,
                campus=campus,
                code=code,
                defaults={
                    "name": name,
                    "room_type": room_type,
                    "capacity": capacity,
                    "is_active": True,
                },
            )
            rooms[code] = room
        return rooms

    def _ensure_teacher_allocation(
        self,
        tenant: Tenant,
        *,
        session: AcademicSession,
        section: Section,
        subject: Subject,
        teacher: Staff,
    ) -> TeacherSubjectAllocation:
        """The academics row that makes the seeded grid publishable at all.

        `conflicts._unallocated_teachers` is *hard*: a teacher scheduled for a subject
        they hold no allocation for is the timetable contradicting academics, so
        without this row every taught cell below reports `teacher_not_allocated` and
        `:publish` refuses with a 422.

        Written through the ORM rather than `academics.services.create_allocation` for
        the same reason as `_ensure_curriculum`: the service is the API's path and
        raises on a duplicate, which would make a second run fail rather than converge.
        """
        allocation, _ = TeacherSubjectAllocation.objects.get_or_create(
            tenant=tenant,
            academic_session=session,
            section=section,
            subject=subject,
            staff=teacher,
            defaults={"is_primary": True, "effective_from": session.start_date},
        )
        return allocation

    def _ensure_timetable_slots(
        self,
        tenant: Tenant,
        *,
        session: AcademicSession,
        section: Section,
        subject: Subject,
        teacher: Staff,
        periods: dict[int, Period],
        rooms: dict[str, Room],
    ) -> dict[tuple[int, int], TimetableSlot]:
        """A *published* week for the seeded section, keyed by (weekday, sequence).

        Published rather than draft because that is the state anything downstream can
        actually read: `GET /timetables/my` serves published rows exclusively (§5.7),
        and a substitution may only cover a published slot. The rows are written
        already-published rather than by calling `publish_section_timetable`, which
        supersedes the current version and would end-date this same grid on every
        re-seed.

        `effective_from` is the session's start, not today: it is the day this version
        came into force, and `slot_version_window` reads it back when a past date is
        asked for. Leaving it null would work too — the window treats null as "has
        always been in force" — but a grid that claims to predate its own session is a
        confusing thing to hand a spec.

        The three published-row unique indexes are what the layout is shaped around:
        one slot per (section, weekday, period), and neither the teacher nor a room
        twice in one cell.
        """
        classroom = rooms["R-101"]
        hall = rooms["HALL"]
        assembly_period = periods[E2E_ASSEMBLY_PERIOD_SEQUENCE]

        # Derived from the seeded period's own `weekdays` rather than restated: these
        # two disagreeing is exactly the `period_not_on_weekday` hard conflict, and a
        # fixture that can drift into it would fail for a reason unrelated to any spec.
        assembly_weekdays = tuple(
            day
            for day in E2E_GRID_WEEKDAYS
            if not assembly_period.weekdays or day in assembly_period.weekdays
        )

        plan: list[tuple[int, int, dict]] = []
        for day in E2E_GRID_WEEKDAYS:
            plan.append(
                (
                    day,
                    E2E_TAUGHT_PERIOD_SEQUENCE,
                    {"subject": subject, "staff": teacher, "room": classroom, "notes": None},
                )
            )
            plan.append(
                (
                    day,
                    E2E_HOMEROOM_PERIOD_SEQUENCE,
                    {"subject": None, "staff": teacher, "room": classroom, "notes": "Homeroom"},
                )
            )
        for day in assembly_weekdays:
            plan.append(
                (
                    day,
                    E2E_ASSEMBLY_PERIOD_SEQUENCE,
                    {"subject": None, "staff": None, "room": hall, "notes": "Assembly"},
                )
            )

        slots: dict[tuple[int, int], TimetableSlot] = {}
        for day, sequence, cell in plan:
            slot, _ = TimetableSlot.objects.get_or_create(
                tenant=tenant,
                academic_session=session,
                section=section,
                day_of_week=day,
                period=periods[sequence],
                defaults={
                    "subject": cell["subject"],
                    "staff": cell["staff"],
                    "room": cell["room"],
                    "notes": cell["notes"],
                    "status": SlotStatus.PUBLISHED,
                    "effective_from": session.start_date,
                },
            )
            slots[(day, sequence)] = slot
        return slots

    def _ensure_substitution(
        self,
        tenant: Tenant,
        *,
        slots: dict[tuple[int, int], TimetableSlot],
        absent_staff: Staff,
        substitute_staff: Staff,
    ) -> None:
        """One §7.2 proposal, left undecided.

        `proposed` on purpose: `decide_substitution` refuses anything that is not, so a
        pre-confirmed fixture could only ever demonstrate the 409 — a spec that wants
        to walk `:approve` or `:reject` forward needs a row still waiting for a
        decision. There is exactly one, and a spec that decides it has consumed it, so
        anything that needs a second proposal builds its own through the API.

        Looked up by *slot* rather than by (slot, date), which is what the unique
        constraint actually is: the date below moves with the calendar, so keying on it
        would quietly pile up one more proposal for every day the seed is re-run.
        """
        slot = slots[(0, E2E_TAUGHT_PERIOD_SEQUENCE)]
        if TeacherSubstitution.objects.alive().filter(timetable_slot=slot).exists():
            return

        # The next Monday after today. §11 requires the date to fall on the slot's own
        # weekday and inside the session: `day_of_week` 0 and `date.weekday()` 0 are
        # both Monday while every seeded tenant starts its week there (see
        # `services._slot_weekday`), and a week out is comfortably inside a session
        # that runs from thirty days ago for a year.
        today = timezone.now().date()
        TeacherSubstitution.objects.create(
            tenant=tenant,
            timetable_slot=slot,
            period_id=slot.period_id,
            date=today + timedelta(days=(7 - today.weekday()) % 7 or 7),
            absent_staff=absent_staff,
            substitute_staff=substitute_staff,
            reason="e2e live-lane fixture",
            status=SubstitutionStatus.PROPOSED,
        )
