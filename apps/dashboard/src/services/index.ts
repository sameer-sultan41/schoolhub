import { AdmitCardsService } from "./modules/admit-cards";
import { ApplicationDocumentsService } from "./modules/admissions/application-documents";
import { ApplicationsService } from "./modules/admissions/applications";
import { AdmissionCampaignsService } from "./modules/admissions/campaigns";
import { AdmissionDecisionsService } from "./modules/admissions/decisions";
import { EnquiriesService } from "./modules/admissions/enquiries";
import { InterviewsService } from "./modules/admissions/interviews";
import { LeadsService } from "./modules/admissions/leads";
import { AdmissionReportsService } from "./modules/admissions/reports";
import { AnnouncementsService } from "./modules/announcements";
import { BudgetsService } from "./modules/budgets";
import { ExpenseCategoriesService } from "./modules/expense-categories";
import { ExpensesService } from "./modules/expenses";
import { DesignationsService } from "./modules/designations";
import { DiscountsService } from "./modules/discounts";
import { FeeHeadsService } from "./modules/fee-heads";
import { FeeInvoicesService } from "./modules/fee-invoices";
import { FeeSchedulesService } from "./modules/fee-schedules";
import { FeeStructuresService } from "./modules/fee-structures";
import { FinesService } from "./modules/fines";
import { LedgerAccountsService } from "./modules/ledger-accounts";
import { FinanceReportsService } from "./modules/finance-reports";
import { LedgerEntriesService } from "./modules/ledger-entries";
import { NoticesService } from "./modules/notices";
import { NotificationPreferencesService } from "./modules/notification-preferences";
import { NotificationTemplatesService } from "./modules/notification-templates";
import { NotificationsService } from "./modules/notifications";
import { OnboardingService } from "./modules/onboarding";
import { ParentPortalService } from "./modules/parent-portal";
import { PaymentsService } from "./modules/payments";
import { ReceiptsService } from "./modules/receipts";
import { RefundsService } from "./modules/refunds";
import { SettlementImportsService } from "./modules/settlement-imports";
import { VouchersService } from "./modules/vouchers";
import { ResultsService } from "./modules/results";
import { AttendanceCorrectionsService } from "./modules/attendance-corrections";
import { AttendanceReportsService } from "./modules/attendance-reports";
import { AttendanceSettingsService } from "./modules/attendance-settings";
import { AuthService } from "./modules/auth";
import { BookIssuesService } from "./modules/library/issues";
import { BroadcastsService } from "./modules/broadcasts";
import { CertificateDocumentsService } from "./modules/certificate-documents";
import { CertificateRegistryService } from "./modules/certificate-registry";
import { CertificateReportsService } from "./modules/certificate-reports";
import { CertificateVerificationService } from "./modules/certificate-verification";
import { CertificatesService } from "./modules/certificates";
import { CurriculumService } from "./modules/curriculum";
import { DashboardService } from "./modules/dashboard";
import { DeliveryLogsService } from "./modules/delivery-logs";
import { ExamReportsService } from "./modules/exam-reports";
import { ExamResultsService } from "./modules/exam-results";
import { ExamSchedulesService } from "./modules/exam-schedules";
import { ExamSubjectsService } from "./modules/exam-subjects";
import { ExamsService } from "./modules/exams";
import { FilesService } from "./modules/files";
import { GradingScalesService } from "./modules/grading-scales";
import { GuardianInvitationsService } from "./modules/guardian-invitations";
import { GuardiansService } from "./modules/guardians";
import { AssetAssignmentsService } from "./modules/inventory/asset-assignments";
import { AssetCategoriesService } from "./modules/inventory/asset-categories";
import { AssetMaintenanceService } from "./modules/inventory/asset-maintenance";
import { AssetsService } from "./modules/inventory/assets";
import { InventoryInsightsService } from "./modules/inventory/inventory-insights";
import { InventoryReportsService } from "./modules/inventory/inventory-reports";
import { InventorySettingsService } from "./modules/inventory/inventory-settings";
import { MyAssetsService } from "./modules/inventory/my-assets";
import { StockAdjustmentsService } from "./modules/inventory/stock-adjustments";
import { InventoryStockAuditsService } from "./modules/inventory/stock-audits";
import { StockItemsService } from "./modules/inventory/stock-items";
import { StockMovementsService } from "./modules/inventory/stock-movements";
import { StockRequestsService } from "./modules/inventory/stock-requests";
import { PurchaseInvoicesService } from "./modules/inventory/purchase-invoices";
import { PurchaseOrdersService } from "./modules/inventory/purchase-orders";
import { SuppliersService } from "./modules/inventory/suppliers";
import { JobsService } from "./modules/jobs";
import { HrReportsService } from "./modules/hr-reports";
import { HrSettingsService } from "./modules/hr-settings";
import { LeaveBalancesService } from "./modules/leave-balances";
import { LeavePoliciesService } from "./modules/leave-policies";
import { LateRegistersService } from "./modules/late-registers";
import { LeaveTypesService } from "./modules/leave-types";
import { LeaveRequestsService } from "./modules/leave-requests";
import { BookCategoriesService } from "./modules/library/categories";
import { BookCopiesService } from "./modules/library/copies";
import { LibraryReportsService } from "./modules/library/reports";
import { LibrarySettingsService } from "./modules/library/settings";
import { StockAuditsService } from "./modules/library/stock-audits";
import { BookTitlesService } from "./modules/library/titles";
import { LibraryCatalogueService } from "./modules/library/portal-catalogue";
import { LibraryFinesService } from "./modules/library/fines";
import { LibraryMembersService } from "./modules/library/members";
import { StaffLeaveRequestsService } from "./modules/staff-leave-requests";
import { MarksService } from "./modules/marks";
import { MyCertificatesService } from "./modules/my-certificates";
import { PeriodsService } from "./modules/periods";
import { PromotionsService } from "./modules/promotions";
import { QuestionBanksService } from "./modules/question-banks";
import { ReportCatalogService } from "./modules/reporting/catalog";
import { ReportDeliveriesService } from "./modules/reporting/deliveries";
import { HomeTilesService } from "./modules/reporting/home-tiles";
import { ReportQuestionsService } from "./modules/reporting/questions";
import { SavedReportsService } from "./modules/reporting/saved-reports";
import { ReportSchedulesService } from "./modules/reporting/schedules";
import { ReportCardsService } from "./modules/report-cards";
import { RoomsService } from "./modules/rooms";
import { ScholarshipsService } from "./modules/scholarships";
import { PlatformService } from "./modules/platform";
import { SchoolOrganizationService } from "./modules/school-organization";
import { SchoolSettingsService } from "./modules/school-settings";
import { StaffService } from "./modules/staff";
import { MessageThreadsService } from "./modules/message-threads";
import { StaffAttendanceService } from "./modules/staff-attendance";
import { StaffHistoryService } from "./modules/staff-history";
import { StaffRecordsService } from "./modules/staff-records";
import { StaffRolesService } from "./modules/staff-roles";
import { StudentAttendanceService } from "./modules/student-attendance";
import { ThreadOversightService } from "./modules/thread-oversight";
import { StudentsService } from "./modules/students";
import { StudentTransfersService } from "./modules/student-transfers";
import { StudentChargesService } from "./modules/student-charges";
import { TeacherAllocationsService } from "./modules/teacher-allocations";
import { TeacherSubstitutionsService } from "./modules/teacher-substitutions";
import { TimetableSlotsService } from "./modules/timetable-slots";
import { TransportAssignmentsService } from "./modules/transport/assignments";
import { DriversService } from "./modules/transport/drivers";
import { TransportReportsService } from "./modules/transport/reports";
import { VehicleMaintenanceService } from "./modules/transport/maintenance";
import { RouteStopsService } from "./modules/transport/route-stops";
import { TransportRoutesService } from "./modules/transport/routes";
import { TransportSettingsService } from "./modules/transport/transport-settings";
import { VehiclesService } from "./modules/transport/vehicles";
import { ContactSubmissionsService } from "./modules/website/contact-submissions";
import { CustomDomainsService } from "./modules/website/custom-domains";
import { GalleryAlbumsService } from "./modules/website/gallery-albums";
import { NavigationMenusService } from "./modules/website/navigation-menus";
import { NewsPostsService } from "./modules/website/news-posts";
import { SchoolEventsService } from "./modules/website/school-events";
import { SeoSettingsService } from "./modules/website/seo-settings";
import { ThemesService } from "./modules/website/themes";
import { WebsitePagesService } from "./modules/website/website-pages";
import { WebsiteSettingsService } from "./modules/website/website-settings";

/**
 * `ApiError` is re-exported so feature code can `instanceof`-check API failures without
 * importing `@schoolhub/api-client`. Only the transport layer — this directory and
 * `src/lib/` (the session wiring in `auth.ts`, the query client) — imports the client
 * package; everything else goes through `@/services` (ADR-0011). ESLint enforces that
 * boundary via `TRANSPORT` in `apps/dashboard/eslint.config.mjs`.
 */
export { ApiError } from "@schoolhub/api-client";

/** A failed upload, by the step that failed, for the same `instanceof` checks. */
export { FileUploadError } from "./modules/files/files-errors";

/** Every module's public types live in `./types` and the `./types-*` files (each file stays under the 400-line cap). */
export * from "./types";
export * from "./types-attendance";
export * from "./types-communication";
export * from "./types-fees";
export * from "./types-hr";
export * from "./types-library";
export * from "./types-reporting";
export * from "./types-certificates";
export * from "./types-students";
export * from "./types-transport";

/**
 * Every domain's API calls, aggregated behind one object. A component imports `Services`
 * and calls `Services.<domain>.<action>(...)` — never `apiClient` and never a service
 * module's file directly — so every call site self-documents which domain it's calling
 * into (see `src/services/endpoints.ts` for the path-centralization half of this
 * convention).
 *
 * Add a domain here the moment its module lands, following the five-file
 * `services/modules/<domain>/` shape (ADR-0019) — see `students`/`staff`/`auth`.
 */
export const Services = {
  auth: AuthService,
  dashboard: DashboardService,
  files: FilesService,
  jobs: JobsService,
  platform: PlatformService,
  schoolOrganization: SchoolOrganizationService,
  schoolSettings: SchoolSettingsService,
  onboarding: OnboardingService,
  curriculum: CurriculumService,
  teacherAllocations: TeacherAllocationsService,
  promotions: PromotionsService,
  periods: PeriodsService,
  rooms: RoomsService,
  timetableSlots: TimetableSlotsService,
  teacherSubstitutions: TeacherSubstitutionsService,
  attendanceSettings: AttendanceSettingsService,
  studentAttendance: StudentAttendanceService,
  staffAttendance: StaffAttendanceService,
  attendanceCorrections: AttendanceCorrectionsService,
  lateRegisters: LateRegistersService,
  leaveRequests: LeaveRequestsService,
  attendanceReports: AttendanceReportsService,
  staffLeaveRequests: StaffLeaveRequestsService,
  leaveBalances: LeaveBalancesService,
  leaveTypes: LeaveTypesService,
  leavePolicies: LeavePoliciesService,
  hrSettings: HrSettingsService,
  hrReports: HrReportsService,
  staffHistory: StaffHistoryService,
  staffRecords: StaffRecordsService,
  staffRoles: StaffRolesService,
  designations: DesignationsService,
  gradingScales: GradingScalesService,
  exams: ExamsService,
  examSubjects: ExamSubjectsService,
  examSchedules: ExamSchedulesService,
  admitCards: AdmitCardsService,
  marks: MarksService,
  examResults: ExamResultsService,
  examReports: ExamReportsService,
  questionBanks: QuestionBanksService,
  reportCards: ReportCardsService,
  guardians: GuardiansService,
  guardianInvitations: GuardianInvitationsService,
  staff: StaffService,
  students: StudentsService,
  studentTransfers: StudentTransfersService,
  messageThreads: MessageThreadsService,
  threadOversight: ThreadOversightService,
  broadcasts: BroadcastsService,
  announcements: AnnouncementsService,
  parentPortal: ParentPortalService,
  notifications: NotificationsService,
  notificationPreferences: NotificationPreferencesService,
  notificationTemplates: NotificationTemplatesService,
  deliveryLogs: DeliveryLogsService,
  notices: NoticesService,
  feeInvoices: FeeInvoicesService,
  discounts: DiscountsService,
  scholarships: ScholarshipsService,
  fines: FinesService,
  studentCharges: StudentChargesService,
  ledgerAccounts: LedgerAccountsService,
  ledgerEntries: LedgerEntriesService,
  feeHeads: FeeHeadsService,
  feeStructures: FeeStructuresService,
  feeSchedules: FeeSchedulesService,
  payments: PaymentsService,
  receipts: ReceiptsService,
  refunds: RefundsService,
  expenseCategories: ExpenseCategoriesService,
  expenses: ExpensesService,
  budgets: BudgetsService,
  financeReports: FinanceReportsService,
  settlementImports: SettlementImportsService,
  vouchers: VouchersService,
  results: ResultsService,
  bookIssues: BookIssuesService,
  libraryFines: LibraryFinesService,
  libraryMembers: LibraryMembersService,
  libraryCatalogue: LibraryCatalogueService,
  transportSettings: TransportSettingsService,
  vehicles: VehiclesService,
  vehicleMaintenance: VehicleMaintenanceService,
  transportReports: TransportReportsService,
  suppliers: SuppliersService,
  drivers: DriversService,
  transportRoutes: TransportRoutesService,
  transportAssignments: TransportAssignmentsService,
  routeStops: RouteStopsService,
  websiteSettings: WebsiteSettingsService,
  themes: ThemesService,
  websitePages: WebsitePagesService,
  navigationMenus: NavigationMenusService,
  seoSettings: SeoSettingsService,
  newsPosts: NewsPostsService,
  schoolEvents: SchoolEventsService,
  galleryAlbums: GalleryAlbumsService,
  contactSubmissions: ContactSubmissionsService,
  customDomains: CustomDomainsService,
  certificates: CertificatesService,
  certificateDocuments: CertificateDocumentsService,
  certificateRegistry: CertificateRegistryService,
  certificateReports: CertificateReportsService,
  myCertificates: MyCertificatesService,
  certificateVerification: CertificateVerificationService,
  admissionCampaigns: AdmissionCampaignsService,
  enquiries: EnquiriesService,
  leads: LeadsService,
  applications: ApplicationsService,
  applicationDocuments: ApplicationDocumentsService,
  interviews: InterviewsService,
  admissionDecisions: AdmissionDecisionsService,
  admissionReports: AdmissionReportsService,
  bookCategories: BookCategoriesService,
  bookTitles: BookTitlesService,
  bookCopies: BookCopiesService,
  librarySettings: LibrarySettingsService,
  stockAudits: StockAuditsService,
  libraryReports: LibraryReportsService,
  assetCategories: AssetCategoriesService,
  inventorySettings: InventorySettingsService,
  assets: AssetsService,
  assetAssignments: AssetAssignmentsService,
  assetMaintenance: AssetMaintenanceService,
  myAssets: MyAssetsService,
  stockItems: StockItemsService,
  stockMovements: StockMovementsService,
  stockRequests: StockRequestsService,
  stockAdjustments: StockAdjustmentsService,
  inventoryStockAudits: InventoryStockAuditsService,
  purchaseOrders: PurchaseOrdersService,
  purchaseInvoices: PurchaseInvoicesService,
  inventoryReports: InventoryReportsService,
  inventoryInsights: InventoryInsightsService,
  reportCatalog: ReportCatalogService,
  savedReports: SavedReportsService,
  reportSchedules: ReportSchedulesService,
  reportDeliveries: ReportDeliveriesService,
  reportQuestions: ReportQuestionsService,
  homeTiles: HomeTilesService,
} as const;
