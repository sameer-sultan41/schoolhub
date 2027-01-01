import { safeNextPath } from "@/lib/safe-next-path";

/**
 * Every dashboard page path, in one place — grouped the same way `lib/regex.ts` groups
 * this app's regex patterns, so the two "one named object, not scattered literals"
 * modules read the same way.
 *
 * Named `Paths`, not `Routes`: these are plain string constants for `<Link href>` and
 * `router.push`/`.replace` targets, not a Next.js routing construct — there's no relation
 * to a `route.ts` handler or the App Router's own "routes" (the `app/` file tree already
 * owns that word).
 *
 * Before this file, each real path (`/dashboard`, `/staff`, …) was a string literal
 * repeated independently in `proxy.ts`'s public-path allowlist, `menu-config.ts`'s nav
 * entries, and every `<Link>`/redirect that pointed at it — five and six copies of the
 * same path with no way to know they were all supposed to agree (ADR-0014). A typo or a
 * renamed path in only one of them fails silently: nothing type-checks a path string
 * against Next's file-system router, so every call site imports this object instead of
 * writing its own copy.
 *
 * `FORGOT_PASSWORD`, `RESET_PASSWORD` and `ACCEPT_INVITE` are the unauthenticated
 * account pages (ADR-0033); the last two open from an emailed link that carries its token
 * in the URL fragment.
 */
export const Paths = {
  /** No page of its own: the proxy sends it to the viewer's home, or to /login. */
  ROOT: "/",
  DASHBOARD: "/dashboard",
  /** The signed-in staff member's own inbox and account, reached from the header. */
  NOTIFICATIONS: "/notifications",
  ACCOUNT: "/account",
  STUDENTS: "/students",
  /** The directory searched for one student: it has no per-student route. */
  STUDENT_SEARCH: (name: string) => `/students?search=${encodeURIComponent(name)}`,
  /** Parents to review and invite to the portal. */
  STUDENT_INVITATIONS: "/students/invitations",
  STAFF: "/staff",
  SCHOOL: "/school",
  /** The onboarding wizard (`?step=` picks the step). */
  SETUP: "/setup",
  SCHOOL_PROFILE: "/school/profile",
  SCHOOL_CAMPUSES: "/school/campuses",
  SCHOOL_SESSIONS: "/school/sessions",
  SCHOOL_CLASSES: "/school/classes",
  SCHOOL_SUBJECTS: "/school/subjects",
  SCHOOL_DEPARTMENTS: "/school/departments",
  SCHOOL_DESIGNATIONS: "/school/designations",
  SCHOOL_HOUSES: "/school/houses",
  SCHOOL_CALENDAR: "/school/calendar",
  ACADEMICS: "/academics",
  ACADEMICS_CURRICULUM: "/academics/curriculum",
  ACADEMICS_ALLOCATIONS: "/academics/allocations",
  ACADEMICS_PROMOTIONS: "/academics/promotions",
  ADMISSIONS: "/admissions",
  ADMISSIONS_CAMPAIGNS: "/admissions/campaigns",
  ADMISSIONS_ENQUIRIES: "/admissions/enquiries",
  /** One enquiry's detail over the list: the duplicate warning's link. */
  ADMISSIONS_ENQUIRY: (enquiryId: string) => `/admissions/enquiries?enquiry=${enquiryId}`,
  ADMISSIONS_LEADS: "/admissions/leads",
  ADMISSIONS_APPLICATIONS: "/admissions/applications",
  ADMISSIONS_INTERVIEWS: "/admissions/interviews",
  ADMISSIONS_DECISIONS: "/admissions/decisions",
  ADMISSIONS_REPORTS: "/admissions/reports",
  /** One application's page; a converted lead lands on it. */
  ADMISSIONS_APPLICATION: (applicationId: string) => `/admissions/applications/${applicationId}`,
  INVENTORY: "/inventory",
  INVENTORY_ASSETS: "/inventory/assets",
  INVENTORY_ASSET: (assetId: string) => `/inventory/assets/${assetId}`,
  INVENTORY_MAINTENANCE: "/inventory/maintenance",
  INVENTORY_MAINTENANCE_RECORD: (recordId: string) => `/inventory/maintenance/${recordId}`,
  INVENTORY_STOCK: "/inventory/stock",
  INVENTORY_STOCK_ITEM: (itemId: string) => `/inventory/stock/${itemId}`,
  INVENTORY_STOCK_REQUESTS: "/inventory/requests",
  INVENTORY_MY_STOCK_REQUESTS: "/inventory/my-requests",
  INVENTORY_STOCK_ADJUSTMENTS: "/inventory/adjustments",
  /** The adjustments one closed stock count asked for. */
  INVENTORY_STOCK_AUDIT_ADJUSTMENTS: (auditId: string) => `/inventory/adjustments?audit=${auditId}`,
  INVENTORY_STOCK_AUDITS: "/inventory/stock-counts",
  INVENTORY_STOCK_AUDIT: (auditId: string) => `/inventory/stock-counts/${auditId}`,
  INVENTORY_SUPPLIERS: "/inventory/suppliers",
  INVENTORY_CATEGORIES: "/inventory/categories",
  INVENTORY_SETTINGS: "/inventory/settings",
  INVENTORY_MY_ITEMS: "/inventory/my-items",
  INVENTORY_PURCHASE_ORDERS: "/inventory/purchase-orders",
  INVENTORY_PURCHASE_ORDER: (orderId: string) => `/inventory/purchase-orders/${orderId}`,
  INVENTORY_PURCHASE_APPROVALS: "/inventory/purchase-orders/approvals",
  INVENTORY_REPORTS: "/inventory/reports",
  INVENTORY_INSIGHTS: "/inventory/insights",
  TIMETABLE: "/timetable",
  TIMETABLE_GRID: "/timetable/grid",
  TIMETABLE_PERIODS: "/timetable/periods",
  TIMETABLE_ROOMS: "/timetable/rooms",
  TIMETABLE_SUBSTITUTIONS: "/timetable/substitutions",
  TIMETABLE_MY: "/timetable/my",
  ATTENDANCE: "/attendance",
  ATTENDANCE_REGISTER: "/attendance/register",
  ATTENDANCE_RECORDS: "/attendance/records",
  ATTENDANCE_CORRECTIONS: "/attendance/corrections",
  ATTENDANCE_LEAVE: "/attendance/leave",
  ATTENDANCE_STAFF: "/attendance/staff",
  ATTENDANCE_REPORTS: "/attendance/reports",
  ATTENDANCE_SETTINGS: "/attendance/settings",
  HR: "/hr",
  HR_MY_LEAVE: "/hr/my-leave",
  HR_APPROVALS: "/hr/approvals",
  HR_LEAVE_TYPES: "/hr/leave-types",
  HR_LEAVE_POLICIES: "/hr/leave-policies",
  HR_BALANCES: "/hr/balances",
  HR_SETTINGS: "/hr/settings",
  HR_REPORTS: "/hr/reports",
  HR_LOP: "/hr/lop",
  TRANSPORT: "/transport",
  TRANSPORT_ROUTES: "/transport/routes",
  TRANSPORT_VEHICLES: "/transport/vehicles",
  TRANSPORT_DRIVERS: "/transport/drivers",
  TRANSPORT_ASSIGNMENTS: "/transport/assignments",
  TRANSPORT_MY_ROUTE: "/transport/my-route",
  TRANSPORT_MAINTENANCE: "/transport/maintenance",
  TRANSPORT_REPORTS: "/transport/reports",
  TRANSPORT_SETTINGS: "/transport/settings",
  COMMUNICATION: "/communication",
  COMMUNICATION_MESSAGES: "/communication/messages",
  COMMUNICATION_ANNOUNCEMENTS: "/communication/announcements",
  COMMUNICATION_NOTICES: "/communication/notices",
  COMMUNICATION_MY_NOTICES: "/communication/my-notices",
  COMMUNICATION_MY_NOTICE: (noticeId: string) => `/communication/my-notices/${noticeId}`,
  COMMUNICATION_OVERSIGHT: "/communication/oversight",
  COMMUNICATION_BROADCAST: "/communication/broadcast",
  COMMUNICATION_DELIVERY: "/communication/delivery-logs",
  COMMUNICATION_TEMPLATES: "/communication/templates",
  COMMUNICATION_PREFERENCES: "/communication/preferences",
  /** The parent/student portal (`app/(portal)/portal`). A child is the `[studentId]` segment. */
  PORTAL: "/portal",
  PORTAL_CHILD: (studentId: string) => `/portal/${studentId}`,
  PORTAL_ATTENDANCE: (studentId: string) => `/portal/${studentId}/attendance`,
  PORTAL_LEAVE: (studentId: string) => `/portal/${studentId}/leave`,
  PORTAL_CERTIFICATES: (studentId: string) => `/portal/${studentId}/certificates`,
  PORTAL_FEES: (studentId: string) => `/portal/${studentId}/fees`,
  PORTAL_INVOICE: (studentId: string, invoiceId: string) =>
    `/portal/${studentId}/fees/${invoiceId}`,
  PORTAL_RESULTS: (studentId: string) => `/portal/${studentId}/results`,
  PORTAL_TIMETABLE: (studentId: string) => `/portal/${studentId}/timetable`,
  PORTAL_TRANSPORT: (studentId: string) => `/portal/${studentId}/transport`,
  PORTAL_LIBRARY: (studentId: string) => `/portal/${studentId}/library`,
  PORTAL_MESSAGES: "/portal/messages",
  PORTAL_NOTICES: "/portal/notices",
  PORTAL_NOTICE: (noticeId: string) => `/portal/notices/${noticeId}`,
  PORTAL_NOTIFICATIONS: "/portal/notifications",
  PORTAL_SETTINGS: "/portal/settings",
  FEES: "/fees",
  FEES_INVOICES: "/fees/invoices",
  FEES_COUNTER: "/fees/counter",
  FEES_PAYMENTS: "/fees/payments",
  FEES_GRANTS: "/fees/grants",
  FEES_CHARGES: "/fees/charges",
  FEES_STRUCTURES: "/fees/structures",
  FEES_EXPENSES: "/fees/expenses",
  FEES_LEDGER: "/fees/ledger",
  FEES_REPORTS: "/fees/reports",
  CERTIFICATES: "/certificates",
  CERTIFICATES_DOCUMENTS: "/certificates/documents",
  CERTIFICATES_APPROVALS: "/certificates/approvals",
  CERTIFICATES_REGISTRY: "/certificates/registry",
  CERTIFICATES_REPORTS: "/certificates/reports",
  CERTIFICATES_TEMPLATES: "/certificates/templates",
  CERTIFICATES_TEMPLATE_NEW: "/certificates/templates/new",
  CERTIFICATES_SETTINGS: "/certificates/settings",
  EXAMS: "/exams",
  EXAMS_GRADING_SCALES: "/exams/grading-scales",
  EXAMS_REPORTS: "/exams/reports",
  EXAMS_QUESTION_BANKS: "/exams/question-banks",
  /** The report catalog; one report runs at `/reports/{key}` (`reportPath`). */
  REPORTS: "/reports",
  REPORTS_SAVED: "/reports/saved",
  REPORTS_SCHEDULES: "/reports/schedules",
  LIBRARY: "/library",
  LIBRARY_CATALOGUE: "/library/catalogue",
  LIBRARY_DESK: "/library/desk",
  LIBRARY_LOANS: "/library/loans",
  LIBRARY_MEMBERS: "/library/members",
  LIBRARY_FINES: "/library/fines",
  LIBRARY_CATEGORIES: "/library/categories",
  LIBRARY_STOCK_AUDITS: "/library/stock-audits",
  LIBRARY_REPORTS: "/library/reports",
  LIBRARY_SETTINGS: "/library/settings",
  WEBSITE: "/website",
  WEBSITE_PAGES: "/website/pages",
  WEBSITE_NEWS: "/website/news",
  WEBSITE_EVENTS: "/website/events",
  WEBSITE_GALLERY: "/website/gallery",
  WEBSITE_NAVIGATION: "/website/navigation",
  WEBSITE_SETTINGS: "/website/settings",
  WEBSITE_SEO: "/website/seo",
  WEBSITE_DOMAINS: "/website/domains",
  WEBSITE_INBOX: "/website/inbox",
  /** The platform console (`app/(platform)/platform`), served on the bare app host only
   * (`proxy.ts`). A platform operator's home. */
  PLATFORM: "/platform",
  PLATFORM_TENANTS: "/platform/tenants",
  PLATFORM_PLANS: "/platform/plans",
  PLATFORM_FEATURE_FLAGS: "/platform/feature-flags",
  PLATFORM_REPORTS: "/platform/reports",
  /** The second factor (`app/(auth)/mfa`): a challenged sign-in's code, and a platform
   * operator's first enrolment. Public to the proxy, never redirected. */
  MFA: "/mfa",
  MFA_VERIFY: "/mfa/verify",
  MFA_ENROLL: "/mfa/enroll",
  LOGIN: "/login",
  FORGOT_PASSWORD: "/forgot-password",
  RESET_PASSWORD: "/reset-password",
  ACCEPT_INVITE: "/accept-invite",
  /** The impersonation handoff (ADR-0037): the console's link opens it on the school's host with
   * a single-use code in the fragment. Public to the proxy, never redirected. */
  IMPERSONATE: "/impersonate",
  /** The public certificate check, printed on certificates as `/verify?code=…` on the bare app
   * host. The path and the parameter can never change (ADR-0050). */
  VERIFY: "/verify",
} as const;

/** Where an impersonated tab lands once its session is over: ended, released or expired. */
export const impersonationEndedPath = () => `${Paths.IMPERSONATE}?ended=1`;

/** The second-factor page, carrying a safe `next` through (`safeNextPath`), else none. */
export const mfaVerifyPath = (next?: string | null) => {
  const safe = safeNextPath(next);
  return safe
    ? `${Paths.MFA_VERIFY}?${new URLSearchParams({ next: safe }).toString()}`
    : Paths.MFA_VERIFY;
};

/** One school's page in the platform console. */
export const platformTenantPath = (tenantId: string) => `${Paths.PLATFORM_TENANTS}/${tenantId}`;

/** One promotion batch's review page, under the promotions list. */
export const promotionBatchPath = (batchId: string) => `${Paths.ACADEMICS_PROMOTIONS}/${batchId}`;

/** One exam's page, under the exams list. */
export const examPath = (examId: string) => `${Paths.EXAMS}/${examId}`;

/** One question bank's page, under the banks list. */
export const questionBankPath = (bankId: string) => `${Paths.EXAMS_QUESTION_BANKS}/${bankId}`;

/** One report of the catalog, by its key (`fees.collection-by-day`). */
export const reportPath = (key: string) => `${Paths.REPORTS}/${encodeURIComponent(key)}`;

/** One report schedule's page; the API's notices link here too. */
export const reportSchedulePath = (scheduleId: string) =>
  `${Paths.REPORTS_SCHEDULES}/${scheduleId}`;

/** One stock audit's page, under the audits list. */
export const libraryStockAuditPath = (auditId: string) =>
  `${Paths.LIBRARY_STOCK_AUDITS}/${auditId}`;

/** One website page's editor, under the pages list. */
export const websitePagePath = (pageId: string) => `${Paths.WEBSITE_PAGES}/${pageId}`;

/** One invoice's page, under the invoices list. */
export const feeInvoicePath = (invoiceId: string) => `${Paths.FEES_INVOICES}/${invoiceId}`;

/** One student's fee statement (`GET /students/{id}/ledger`), under Fees & Finance. */
export const studentStatementPath = (studentId: string) =>
  `${Paths.FEES}/students/${studentId}/ledger`;

/** One certificate template's page, under the templates list. */
export const certificateTemplatePath = (templateId: string) =>
  `${Paths.CERTIFICATES_TEMPLATES}/${templateId}`;

/** One gallery album's page (its items), under the albums list. */
export const galleryAlbumPath = (albumId: string) => `${Paths.WEBSITE_GALLERY}/${albumId}`;

/** One fee structure's page, under the structures list. */
export const feeStructurePath = (structureId: string) => `${Paths.FEES_STRUCTURES}/${structureId}`;

/** One transport route's page (its crew and stops), under the routes list. */
export const transportRoutePath = (routeId: string) => `${Paths.TRANSPORT_ROUTES}/${routeId}`;
