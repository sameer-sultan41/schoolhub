import { randomUUID } from "node:crypto";
import { test as base, expect, type BrowserContext, type Page } from "@playwright/test";
import type { ApiClient } from "@schoolhub/api-client";
import type { AuthenticatedUser, LoginCredentials } from "@schoolhub/types";
import { SESSION_COOKIE_NAME } from "@/constants";
import { buildUser } from "@/data/factories";
import { dashboardTenantOrigin, env } from "@/env";
import { createLiveSession } from "@/lib/live-api";
import { deleteSavedReport } from "@/lib/live-reporting";
import {
  newPassword,
  VIEWPORTS,
  type JoinOptions,
  type SignedInPerson,
} from "@/lib/pilot-journey/people";
import type { PilotPerson, PilotSchool } from "@/lib/pilot-journey/school";
import { pilotScreens } from "@/lib/pilot-journey/screens";
import { E2E_OTHER_ADMIN_EMAIL } from "@/lib/seed-constants";
import { MockApi, authModule, dashboardHomeModule } from "@/mocks";
import {
  AcceptInvitePage,
  AllocationsPage,
  AttendanceCorrectionsPage,
  AttendanceLeavePage,
  AttendanceRecordsPage,
  AttendanceRegisterPage,
  AttendanceReportsPage,
  AttendanceSettingsPage,
  AnnouncementsPage,
  BroadcastPage,
  CertificateApprovalsPage,
  CertificateDocumentsPage,
  CertificateRegistryPage,
  CertificateReportsPage,
  CertificateSettingsPage,
  CertificateTemplatesPage,
  CurriculumPage,
  DashboardPage,
  DeliveryLogsPage,
  ExamAdmitCardsPage,
  ExamMarksPage,
  ExamPage,
  ExamReportCardsPage,
  ExamReportsPage,
  ExamResultsPage,
  ExamSchedulePage,
  ExamsPage,
  FeeCounterPage,
  FeeChargesPage,
  FeeGrantsPage,
  FeeInvoicesPage,
  FeeExpensesPage,
  FeePaymentsPage,
  FeeReportsPage,
  FeeStructuresPage,
  ForgotPasswordPage,
  GradingScalesPage,
  HrApprovalsPage,
  HrBalancesPage,
  HrLeavePoliciesPage,
  HrLopPage,
  HrMyLeavePage,
  HrReportsPage,
  HrSettingsPage,
  ImpersonationPage,
  LedgerPage,
  LibraryCirculationPage,
  LibraryPage,
  LibraryReportsPage,
  ReportCatalogPage,
  ReportRunnerPage,
  ReportSchedulesPage,
  SavedReportsPage,
  LibrarySettingsPage,
  LoginPage,
  MessagesPage,
  MyNoticesPage,
  MyNotificationsPage,
  NoticesPage,
  OversightPage,
  PlatformConsolePage,
  PortalCertificatesPage,
  PortalChildPage,
  PortalCommunicationPage,
  PortalLeavePage,
  PortalLibraryPage,
  PortalPage,
  PromotionBatchPage,
  PromotionsPage,
  EnquiriesPage,
  AdmissionApplicationsPage,
  LeadsPage,
  AssetCategoriesPage,
  AssetPage,
  AssetsPage,
  InventoryInsightsPage,
  InventoryReportsPage,
  InventorySettingsPage,
  MaintenancePage,
  MyItemsPage,
  StockItemPage,
  StockPage,
  StockAdjustmentsPage,
  StockCountsPage,
  StockRequestsPage,
  PurchaseOrdersPage,
  SuppliersPage,
  PublicSitePage,
  QuestionBanksPage,
  WebsiteContentPage,
  WebsitePagesPage,
  WebsiteSitePage,
  ResetPasswordPage,
  SchoolSetupPage,
  SetupWizardPage,
  StaffAccountPage,
  StaffAttendancePage,
  StaffPage,
  StockAuditsPage,
  StudentCreateStepperPage,
  StudentDetailPage,
  GuardianInvitationsPage,
  StudentsPage,
  MyTimetablePage,
  TemplatesPage,
  TimetablePeriodsPage,
  TimetableRoomsPage,
  TimetableSubstitutionsPage,
  TransportDriversPage,
  TransportMaintenancePage,
  TransportMyRoutePage,
  TransportReportsPage,
  TransportRidersPage,
  TransportRoutesPage,
  TransportVehiclesPage,
  VerifyPage,
  WeekGridPage,
} from "@/pages";

/**
 * The single import surface for every spec:
 *
 * ```ts
 * import { expect, test } from "@/fixtures";
 * ```
 *
 * Adding a capability means adding a fixture here, not a helper call in each spec.
 * Fixtures are lazy — a spec pays only for what it destructures.
 */

export interface E2EOptions {
  /**
   * User the `signedIn` fixture authenticates as. Override per file or per describe:
   * `test.use({ authUser: buildUserWithoutPermissions() })`.
   */
  authUser: AuthenticatedUser;
}

/**
 * A second browser identity, signed in on its own context — page plus the page objects a
 * two-actor journey drives. Extend it as more such journeys need more screens.
 */
export interface SecondIdentity {
  page: Page;
  dashboardPage: DashboardPage;
  promotionBatchPage: PromotionBatchPage;
  /** Phase 3's own two-actor journey: a `principal` identity approving/rejecting a
   * transfer the `school_admin` requested — same shape as `promotionBatchPage` above.
   * The sheet has no URL, so the approver reaches it through its own directory. */
  studentsPage: StudentsPage;
  studentDetailPage: StudentDetailPage;
  /** The family's half of a journey staff start: a child's invoices and ride. */
  portalPage: PortalPage;
  portalChildPage: PortalChildPage;
}

export interface E2EFixtures {
  /** Stub router for browser-side API traffic. Already installed on `page`. */
  mockApi: MockApi;
  /**
   * Puts the browser in a signed-in state: session cookie set, `/auth/*` and `/tenant`
   * stubbed for `authUser`. Destructure it to opt in; it does nothing otherwise.
   */
  signedIn: AuthenticatedUser;
  loginPage: LoginPage;
  acceptInvitePage: AcceptInvitePage;
  forgotPasswordPage: ForgotPasswordPage;
  resetPasswordPage: ResetPasswordPage;
  dashboardPage: DashboardPage;
  staffPage: StaffPage;
  staffAccountPage: StaffAccountPage;
  publicSitePage: PublicSitePage;
  guardianInvitationsPage: GuardianInvitationsPage;
  studentsPage: StudentsPage;
  studentCreateStepperPage: StudentCreateStepperPage;
  studentDetailPage: StudentDetailPage;
  promotionBatchPage: PromotionBatchPage;
  promotionsPage: PromotionsPage;
  enquiriesPage: EnquiriesPage;
  libraryPage: LibraryPage;
  libraryCirculationPage: LibraryCirculationPage;
  librarySettingsPage: LibrarySettingsPage;
  libraryReportsPage: LibraryReportsPage;
  reportCatalogPage: ReportCatalogPage;
  reportRunnerPage: ReportRunnerPage;
  reportSchedulesPage: ReportSchedulesPage;
  savedReportsPage: SavedReportsPage;
  stockAuditsPage: StockAuditsPage;
  admissionApplicationsPage: AdmissionApplicationsPage;
  leadsPage: LeadsPage;
  assetsPage: AssetsPage;
  assetPage: AssetPage;
  suppliersPage: SuppliersPage;
  assetCategoriesPage: AssetCategoriesPage;
  inventoryInsightsPage: InventoryInsightsPage;
  inventoryReportsPage: InventoryReportsPage;
  inventorySettingsPage: InventorySettingsPage;
  maintenancePage: MaintenancePage;
  myItemsPage: MyItemsPage;
  stockPage: StockPage;
  stockItemPage: StockItemPage;
  stockAdjustmentsPage: StockAdjustmentsPage;
  stockCountsPage: StockCountsPage;
  stockRequestsPage: StockRequestsPage;
  purchaseOrdersPage: PurchaseOrdersPage;
  curriculumPage: CurriculumPage;
  allocationsPage: AllocationsPage;
  weekGridPage: WeekGridPage;
  timetablePeriodsPage: TimetablePeriodsPage;
  timetableRoomsPage: TimetableRoomsPage;
  platformConsolePage: PlatformConsolePage;
  impersonationPage: ImpersonationPage;
  schoolSetupPage: SchoolSetupPage;
  setupWizardPage: SetupWizardPage;
  timetableSubstitutionsPage: TimetableSubstitutionsPage;
  myTimetablePage: MyTimetablePage;
  attendanceRegisterPage: AttendanceRegisterPage;
  attendanceRecordsPage: AttendanceRecordsPage;
  attendanceSettingsPage: AttendanceSettingsPage;
  attendanceCorrectionsPage: AttendanceCorrectionsPage;
  attendanceLeavePage: AttendanceLeavePage;
  hrApprovalsPage: HrApprovalsPage;
  hrBalancesPage: HrBalancesPage;
  hrLeavePoliciesPage: HrLeavePoliciesPage;
  hrReportsPage: HrReportsPage;
  hrLopPage: HrLopPage;
  hrSettingsPage: HrSettingsPage;
  certificateApprovalsPage: CertificateApprovalsPage;
  certificateDocumentsPage: CertificateDocumentsPage;
  certificateRegistryPage: CertificateRegistryPage;
  certificateReportsPage: CertificateReportsPage;
  certificateTemplatesPage: CertificateTemplatesPage;
  certificateSettingsPage: CertificateSettingsPage;
  verifyPage: VerifyPage;
  staffAttendancePage: StaffAttendancePage;
  attendanceReportsPage: AttendanceReportsPage;
  messagesPage: MessagesPage;
  oversightPage: OversightPage;
  broadcastPage: BroadcastPage;
  announcementsPage: AnnouncementsPage;
  templatesPage: TemplatesPage;
  myNoticesPage: MyNoticesPage;
  myNotificationsPage: MyNotificationsPage;
  deliveryLogsPage: DeliveryLogsPage;
  noticesPage: NoticesPage;
  portalPage: PortalPage;
  portalChildPage: PortalChildPage;
  portalCommunicationPage: PortalCommunicationPage;
  portalLeavePage: PortalLeavePage;
  portalLibraryPage: PortalLibraryPage;
  portalCertificatesPage: PortalCertificatesPage;
  hrMyLeavePage: HrMyLeavePage;
  examsPage: ExamsPage;
  examPage: ExamPage;
  examSchedulePage: ExamSchedulePage;
  examAdmitCardsPage: ExamAdmitCardsPage;
  examMarksPage: ExamMarksPage;
  examResultsPage: ExamResultsPage;
  examReportCardsPage: ExamReportCardsPage;
  examReportsPage: ExamReportsPage;
  gradingScalesPage: GradingScalesPage;
  feeCounterPage: FeeCounterPage;
  feeChargesPage: FeeChargesPage;
  feeGrantsPage: FeeGrantsPage;
  feeInvoicesPage: FeeInvoicesPage;
  feeExpensesPage: FeeExpensesPage;
  feePaymentsPage: FeePaymentsPage;
  feeReportsPage: FeeReportsPage;
  feeStructuresPage: FeeStructuresPage;
  ledgerPage: LedgerPage;
  questionBanksPage: QuestionBanksPage;
  websiteContentPage: WebsiteContentPage;
  websitePagesPage: WebsitePagesPage;
  websiteSitePage: WebsiteSitePage;
  transportDriversPage: TransportDriversPage;
  transportMaintenancePage: TransportMaintenancePage;
  transportMyRoutePage: TransportMyRoutePage;
  transportReportsPage: TransportReportsPage;
  transportRidersPage: TransportRidersPage;
  transportRoutesPage: TransportRoutesPage;
  transportVehiclesPage: TransportVehiclesPage;
  /**
   * Signs a **second** identity in, on its own browser context, and hands back that
   * context's page objects.
   *
   * Approval workflows are two-actor by design — academics.md §7.2's approver may not be
   * the preparer, and the same shape recurs in student transfers and HR leave — so a
   * journey has to hold two authenticated sessions at once. Two contexts rather than
   * sign-out/sign-in in one: the first identity stays signed in while the second acts, so
   * the journey costs two real logins instead of three (`AuthEndpointThrottle` allows 10
   * requests/minute per IP across login/refresh/logout — see e2e/AGENTS.md).
   *
   * The context starts with no storage state, so it never inherits the `live` project's
   * `storageState` file, and it is closed when the test ends.
   */
  signInAsSecondIdentity: (credentials: LoginCredentials) => Promise<SecondIdentity>;
  /**
   * Accepts an emailed invitation as `person` and signs them in, at the school's own address and
   * in a browser context of their own, which closes with the test. One sign-in each.
   */
  joinSchool: (
    school: PilotSchool,
    person: PilotPerson,
    options: JoinOptions,
  ) => Promise<SignedInPerson>;
  /**
   * A run-unique name for a report the live admin saves. When the test ends, passed or not, the
   * report of that name and its schedules are deleted, so a stack that stays up sends nothing and
   * keeps a short list.
   */
  savedReportName: string;
}

export interface E2EWorkerFixtures {
  /**
   * A real, authenticated `ApiClient` against the live API — one login for the whole
   * worker (see `@/lib/live-api`'s docstring for why: `AuthEndpointThrottle` allows only
   * 10 requests/minute per IP across login/refresh/logout). Live API specs destructure
   * this instead of authenticating themselves.
   */
  liveApiClient: ApiClient;
  /**
   * The same, authenticated as the **other** tenant's real admin
   * (`E2E_OTHER_ADMIN_EMAIL`) — the second identity every cross-tenant isolation probe
   * needs to prove a real row is 404 rather than 403.
   *
   * Worker-scoped for the same reason `liveApiClient` is: each spec file that probes
   * isolation would otherwise burn its own login out of the 10/min budget, and there are
   * now three of them (campuses, academics curriculum, academics allocations). Lazy —
   * a worker that never destructures it never logs in.
   */
  liveOtherTenantApiClient: ApiClient;
}

export const test = base.extend<E2EOptions & E2EFixtures, E2EWorkerFixtures>({
  authUser: [buildUser(), { option: true }],

  mockApi: async ({ page }, use, testInfo) => {
    const api = new MockApi();

    // The one effect the stub router cannot reproduce on its own: the API and the app are
    // different origins here, so a `Set-Cookie` from the API would land on the wrong host.
    // The dashboard's auth proxy routes on `sh_session`, so login must create it and logout
    // must remove it. This runs as an awaited side effect rather than a `page.on("response")`
    // listener because the app navigates the moment it sees the response — a listener loses
    // that race and the redirect is decided against a stale cookie.
    api.after(async (request, response) => {
      if (response.status >= 400) return;
      const context = page.context();
      if (request.path === "/auth/login") {
        await context.addCookies([
          { name: SESSION_COOKIE_NAME, value: "e2e-session", url: env.DASHBOARD_URL },
        ]);
      } else if (request.path === "/auth/logout") {
        await context.clearCookies({ name: SESSION_COOKIE_NAME });
      }
    });

    await api.install(page);
    await use(api);

    // A missing stub answers 418 rather than hanging, but a test can still pass while
    // quietly relying on that. Surface it — unless the test already failed, whose own
    // error is the more useful one to report.
    if (api.unmatched.length > 0 && testInfo.status === testInfo.expectedStatus) {
      throw new Error(
        `Requests reached no stub:\n  ${api.unmatched.join("\n  ")}\n` +
          "Add them to a mock module in src/mocks/domains/.",
      );
    }
  },

  signedIn: async ({ page, mockApi, authUser }, use) => {
    // Dashboard home: any test that lands on /dashboard fetches the home screen's own
    // reads, regardless of which specific screen it is exercising.
    mockApi.use(authModule({ user: authUser }), dashboardHomeModule());
    // Set directly rather than through a login round-trip: these tests start already
    // authenticated, so no /auth/login response exists for the side effect to hang off.
    // The cookie is presence-only — the dashboard proxy reads nothing out of it.
    await page
      .context()
      .addCookies([{ name: SESSION_COOKIE_NAME, value: "e2e-session", url: env.DASHBOARD_URL }]);
    await use(authUser);
  },

  loginPage: async ({ page }, use) => {
    await use(new LoginPage(page));
  },

  acceptInvitePage: async ({ page }, use) => {
    await use(new AcceptInvitePage(page));
  },

  forgotPasswordPage: async ({ page }, use) => {
    await use(new ForgotPasswordPage(page));
  },

  resetPasswordPage: async ({ page }, use) => {
    await use(new ResetPasswordPage(page));
  },

  dashboardPage: async ({ page }, use) => {
    await use(new DashboardPage(page));
  },

  staffAccountPage: async ({ page }, use) => {
    await use(new StaffAccountPage(page));
  },

  staffPage: async ({ page }, use) => {
    await use(new StaffPage(page));
  },

  publicSitePage: async ({ page }, use) => {
    await use(new PublicSitePage(page));
  },

  guardianInvitationsPage: async ({ page }, use) => {
    await use(new GuardianInvitationsPage(page));
  },

  studentsPage: async ({ page }, use) => {
    await use(new StudentsPage(page));
  },

  studentCreateStepperPage: async ({ page }, use) => {
    await use(new StudentCreateStepperPage(page));
  },

  studentDetailPage: async ({ page }, use) => {
    await use(new StudentDetailPage(page));
  },

  promotionBatchPage: async ({ page }, use) => {
    await use(new PromotionBatchPage(page));
  },

  promotionsPage: async ({ page }, use) => {
    await use(new PromotionsPage(page));
  },

  libraryPage: async ({ page }, use) => {
    await use(new LibraryPage(page));
  },

  libraryCirculationPage: async ({ page }, use) => {
    await use(new LibraryCirculationPage(page));
  },

  librarySettingsPage: async ({ page }, use) => {
    await use(new LibrarySettingsPage(page));
  },

  libraryReportsPage: async ({ page }, use) => {
    await use(new LibraryReportsPage(page));
  },

  reportCatalogPage: async ({ page }, use) => {
    await use(new ReportCatalogPage(page));
  },

  reportRunnerPage: async ({ page }, use) => {
    await use(new ReportRunnerPage(page));
  },

  reportSchedulesPage: async ({ page }, use) => {
    await use(new ReportSchedulesPage(page));
  },

  savedReportsPage: async ({ page }, use) => {
    await use(new SavedReportsPage(page));
  },

  stockAuditsPage: async ({ page }, use) => {
    await use(new StockAuditsPage(page));
  },

  enquiriesPage: async ({ page }, use) => {
    await use(new EnquiriesPage(page));
  },

  admissionApplicationsPage: async ({ page }, use) => {
    await use(new AdmissionApplicationsPage(page));
  },

  leadsPage: async ({ page }, use) => {
    await use(new LeadsPage(page));
  },

  assetsPage: async ({ page }, use) => {
    await use(new AssetsPage(page));
  },

  assetPage: async ({ page }, use) => {
    await use(new AssetPage(page));
  },

  suppliersPage: async ({ page }, use) => {
    await use(new SuppliersPage(page));
  },

  assetCategoriesPage: async ({ page }, use) => {
    await use(new AssetCategoriesPage(page));
  },

  inventoryInsightsPage: async ({ page }, use) => {
    await use(new InventoryInsightsPage(page));
  },

  inventoryReportsPage: async ({ page }, use) => {
    await use(new InventoryReportsPage(page));
  },

  inventorySettingsPage: async ({ page }, use) => {
    await use(new InventorySettingsPage(page));
  },

  maintenancePage: async ({ page }, use) => {
    await use(new MaintenancePage(page));
  },

  myItemsPage: async ({ page }, use) => {
    await use(new MyItemsPage(page));
  },

  purchaseOrdersPage: async ({ page }, use) => {
    await use(new PurchaseOrdersPage(page));
  },

  stockPage: async ({ page }, use) => {
    await use(new StockPage(page));
  },

  stockItemPage: async ({ page }, use) => {
    await use(new StockItemPage(page));
  },

  stockAdjustmentsPage: async ({ page }, use) => {
    await use(new StockAdjustmentsPage(page));
  },

  stockCountsPage: async ({ page }, use) => {
    await use(new StockCountsPage(page));
  },

  stockRequestsPage: async ({ page }, use) => {
    await use(new StockRequestsPage(page));
  },

  curriculumPage: async ({ page }, use) => {
    await use(new CurriculumPage(page));
  },

  allocationsPage: async ({ page }, use) => {
    await use(new AllocationsPage(page));
  },

  weekGridPage: async ({ page }, use) => {
    await use(new WeekGridPage(page));
  },

  timetablePeriodsPage: async ({ page }, use) => {
    await use(new TimetablePeriodsPage(page));
  },

  platformConsolePage: async ({ page }, use) => {
    await use(new PlatformConsolePage(page));
  },
  impersonationPage: async ({ page }, use) => {
    await use(new ImpersonationPage(page));
  },
  schoolSetupPage: async ({ page }, use) => {
    await use(new SchoolSetupPage(page));
  },

  setupWizardPage: async ({ page }, use) => {
    await use(new SetupWizardPage(page));
  },

  timetableRoomsPage: async ({ page }, use) => {
    await use(new TimetableRoomsPage(page));
  },

  timetableSubstitutionsPage: async ({ page }, use) => {
    await use(new TimetableSubstitutionsPage(page));
  },

  myTimetablePage: async ({ page }, use) => {
    await use(new MyTimetablePage(page));
  },

  attendanceRegisterPage: async ({ page }, use) => {
    await use(new AttendanceRegisterPage(page));
  },

  attendanceRecordsPage: async ({ page }, use) => {
    await use(new AttendanceRecordsPage(page));
  },

  attendanceSettingsPage: async ({ page }, use) => {
    await use(new AttendanceSettingsPage(page));
  },

  attendanceCorrectionsPage: async ({ page }, use) => {
    await use(new AttendanceCorrectionsPage(page));
  },

  attendanceLeavePage: async ({ page }, use) => {
    await use(new AttendanceLeavePage(page));
  },

  hrApprovalsPage: async ({ page }, use) => {
    await use(new HrApprovalsPage(page));
  },

  hrBalancesPage: async ({ page }, use) => {
    await use(new HrBalancesPage(page));
  },

  hrLeavePoliciesPage: async ({ page }, use) => {
    await use(new HrLeavePoliciesPage(page));
  },

  hrReportsPage: async ({ page }, use) => {
    await use(new HrReportsPage(page));
  },

  hrLopPage: async ({ page }, use) => {
    await use(new HrLopPage(page));
  },

  hrSettingsPage: async ({ page }, use) => {
    await use(new HrSettingsPage(page));
  },

  certificateApprovalsPage: async ({ page }, use) => {
    await use(new CertificateApprovalsPage(page));
  },

  certificateDocumentsPage: async ({ page }, use) => {
    await use(new CertificateDocumentsPage(page));
  },

  certificateRegistryPage: async ({ page }, use) => {
    await use(new CertificateRegistryPage(page));
  },

  certificateReportsPage: async ({ page }, use) => {
    await use(new CertificateReportsPage(page));
  },

  certificateTemplatesPage: async ({ page }, use) => {
    await use(new CertificateTemplatesPage(page));
  },

  certificateSettingsPage: async ({ page }, use) => {
    await use(new CertificateSettingsPage(page));
  },

  verifyPage: async ({ page }, use) => {
    await use(new VerifyPage(page));
  },

  staffAttendancePage: async ({ page }, use) => {
    await use(new StaffAttendancePage(page));
  },

  attendanceReportsPage: async ({ page }, use) => {
    await use(new AttendanceReportsPage(page));
  },

  messagesPage: async ({ page }, use) => {
    await use(new MessagesPage(page));
  },

  oversightPage: async ({ page }, use) => {
    await use(new OversightPage(page));
  },

  broadcastPage: async ({ page }, use) => {
    await use(new BroadcastPage(page));
  },
  announcementsPage: async ({ page }, use) => {
    await use(new AnnouncementsPage(page));
  },
  noticesPage: async ({ page }, use) => {
    await use(new NoticesPage(page));
  },
  templatesPage: async ({ page }, use) => {
    await use(new TemplatesPage(page));
  },
  myNoticesPage: async ({ page }, use) => {
    await use(new MyNoticesPage(page));
  },
  myNotificationsPage: async ({ page }, use) => {
    await use(new MyNotificationsPage(page));
  },
  deliveryLogsPage: async ({ page }, use) => {
    await use(new DeliveryLogsPage(page));
  },

  portalPage: async ({ page }, use) => {
    await use(new PortalPage(page));
  },

  portalChildPage: async ({ page }, use) => {
    await use(new PortalChildPage(page));
  },

  portalCommunicationPage: async ({ page }, use) => {
    await use(new PortalCommunicationPage(page));
  },

  portalLeavePage: async ({ page }, use) => {
    await use(new PortalLeavePage(page));
  },

  portalLibraryPage: async ({ page }, use) => {
    await use(new PortalLibraryPage(page));
  },

  portalCertificatesPage: async ({ page }, use) => {
    await use(new PortalCertificatesPage(page));
  },

  hrMyLeavePage: async ({ page }, use) => {
    await use(new HrMyLeavePage(page));
  },

  examsPage: async ({ page }, use) => {
    await use(new ExamsPage(page));
  },

  examPage: async ({ page }, use) => {
    await use(new ExamPage(page));
  },

  examSchedulePage: async ({ page }, use) => {
    await use(new ExamSchedulePage(page));
  },

  examAdmitCardsPage: async ({ page }, use) => {
    await use(new ExamAdmitCardsPage(page));
  },

  examMarksPage: async ({ page }, use) => {
    await use(new ExamMarksPage(page));
  },

  examResultsPage: async ({ page }, use) => {
    await use(new ExamResultsPage(page));
  },

  examReportCardsPage: async ({ page }, use) => {
    await use(new ExamReportCardsPage(page));
  },

  examReportsPage: async ({ page }, use) => {
    await use(new ExamReportsPage(page));
  },

  gradingScalesPage: async ({ page }, use) => {
    await use(new GradingScalesPage(page));
  },

  questionBanksPage: async ({ page }, use) => {
    await use(new QuestionBanksPage(page));
  },

  websiteContentPage: async ({ page }, use) => {
    await use(new WebsiteContentPage(page));
  },

  websitePagesPage: async ({ page }, use) => {
    await use(new WebsitePagesPage(page));
  },

  websiteSitePage: async ({ page }, use) => {
    await use(new WebsiteSitePage(page));
  },

  transportDriversPage: async ({ page }, use) => {
    await use(new TransportDriversPage(page));
  },

  transportMaintenancePage: async ({ page }, use) => {
    await use(new TransportMaintenancePage(page));
  },

  transportMyRoutePage: async ({ page }, use) => {
    await use(new TransportMyRoutePage(page));
  },

  transportReportsPage: async ({ page }, use) => {
    await use(new TransportReportsPage(page));
  },

  transportRidersPage: async ({ page }, use) => {
    await use(new TransportRidersPage(page));
  },

  transportRoutesPage: async ({ page }, use) => {
    await use(new TransportRoutesPage(page));
  },

  transportVehiclesPage: async ({ page }, use) => {
    await use(new TransportVehiclesPage(page));
  },

  feeChargesPage: async ({ page }, use) => {
    await use(new FeeChargesPage(page));
  },

  feeGrantsPage: async ({ page }, use) => {
    await use(new FeeGrantsPage(page));
  },

  feeCounterPage: async ({ page }, use) => {
    await use(new FeeCounterPage(page));
  },

  feeInvoicesPage: async ({ page }, use) => {
    await use(new FeeInvoicesPage(page));
  },

  feeExpensesPage: async ({ page }, use) => {
    await use(new FeeExpensesPage(page));
  },

  feePaymentsPage: async ({ page }, use) => {
    await use(new FeePaymentsPage(page));
  },

  feeReportsPage: async ({ page }, use) => {
    await use(new FeeReportsPage(page));
  },

  feeStructuresPage: async ({ page }, use) => {
    await use(new FeeStructuresPage(page));
  },

  ledgerPage: async ({ page }, use) => {
    await use(new LedgerPage(page));
  },

  signInAsSecondIdentity: async ({ browser }, use) => {
    const contexts: BrowserContext[] = [];

    await use(async (credentials) => {
      // `baseURL` is a project `use` option applied by Playwright's own `context`
      // fixture, not by `browser.newContext()` — a context created here has none unless
      // it is passed explicitly, and every relative `page.goto` would then throw.
      const context = await browser.newContext({
        baseURL: env.DASHBOARD_URL,
        storageState: { cookies: [], origins: [] },
      });
      contexts.push(context);

      const page = await context.newPage();
      const loginPage = new LoginPage(page);
      await loginPage.goto();
      await loginPage.signIn(credentials);
      return {
        page,
        dashboardPage: new DashboardPage(page),
        promotionBatchPage: new PromotionBatchPage(page),
        studentsPage: new StudentsPage(page),
        studentDetailPage: new StudentDetailPage(page),
        portalPage: new PortalPage(page),
        portalChildPage: new PortalChildPage(page),
      };
    });

    for (const context of contexts) {
      await context.close();
    }
  },

  joinSchool: async ({ browser }, use) => {
    const contexts: BrowserContext[] = [];

    await use(async (school, person, { link, viewport = "desktop", onInvitation }) => {
      const context = await browser.newContext({
        baseURL: dashboardTenantOrigin(school.slug),
        storageState: { cookies: [], origins: [] },
        viewport: VIEWPORTS[viewport],
        ...(viewport === "phone" && { isMobile: true, hasTouch: true, deviceScaleFactor: 2 }),
      });
      contexts.push(context);

      const page = await context.newPage();
      const acceptInvite = new AcceptInvitePage(page);
      const password = newPassword();
      await page.goto(link);
      await acceptInvite.newPassword.waitFor();
      await onInvitation?.(page);
      await acceptInvite.accept(password);
      await page.waitForURL((url) => url.pathname === "/login");
      await new LoginPage(page).signIn({ identifier: person.email, password });
      await page.waitForURL((url) => !url.pathname.startsWith("/login"));
      return { page, screens: pilotScreens(page) };
    });

    for (const context of contexts) {
      await context.close();
    }
  },

  savedReportName: async ({ liveApiClient }, use) => {
    const name = `E2E Report ${randomUUID().slice(0, 8)}`;
    await use(name);
    await deleteSavedReport(liveApiClient, name);
  },

  liveApiClient: [
    // Playwright parses this function's source to learn which fixtures it depends on, so
    // the first parameter must literally be an (empty) destructuring pattern — a named
    // parameter like `_workerFixtures` breaks that detection at runtime.
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      const client = await createLiveSession();
      await use(client);
    },
    { scope: "worker" },
  ],

  liveOtherTenantApiClient: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      const client = await createLiveSession({
        identifier: E2E_OTHER_ADMIN_EMAIL,
        // Both seeded admins share one password — seed_e2e_data.py sets both from
        // E2E_LIVE_ADMIN_PASSWORD, the same env var `env.LIVE_ADMIN_PASSWORD` reads.
        password: env.LIVE_ADMIN_PASSWORD,
      });
      await use(client);
    },
    { scope: "worker" },
  ],
});

export { expect };
