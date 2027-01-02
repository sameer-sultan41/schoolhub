import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";
import { Services } from "@/services";

/**
 * The real `Services` aggregate — every domain's call sites mock `@/services` to isolate
 * themselves, so this is the one place the real wiring (this file, plus each
 * `modules/<domain>/index.ts`) is proven correct: every action a call site names actually
 * resolves to a function, through the real barrels, not a typo one mock away from being
 * invisible.
 *
 * `@schoolhub/api-client` is still mocked, same reason every service test mocks it:
 * `@/lib/auth` builds a real `ApiClient` at module scope (`createApiClient(...)`), which
 * binds `globalThis.fetch` — absent under jsdom — so importing it unmocked crashes before
 * any of this file's own assertions run.
 */
jest.mock("@schoolhub/api-client", () => {
  const actual = jest.requireActual<typeof ApiClientModule>("@schoolhub/api-client");
  return {
    ...actual,
    createApiClient: jest.fn((_config: ApiClientConfig) => ({
      get: jest.fn(),
      post: jest.fn(),
      patch: jest.fn(),
      delete: jest.fn(),
    })),
    refreshAccessToken: jest.fn(),
  };
});

describe("Services", () => {
  it("aggregates every domain, each action a real function", () => {
    expect(Object.keys(Services).sort()).toEqual([
      "admissionCampaigns",
      "admissionDecisions",
      "admissionReports",
      "admitCards",
      "announcements",
      "applicationDocuments",
      "applications",
      "assetAssignments",
      "assetCategories",
      "assetMaintenance",
      "assets",
      "attendanceCorrections",
      "attendanceReports",
      "attendanceSettings",
      "auth",
      "bookCategories",
      "bookCopies",
      "bookIssues",
      "bookTitles",
      "broadcasts",
      "budgets",
      "certificateDocuments",
      "certificateRegistry",
      "certificateReports",
      "certificateVerification",
      "certificates",
      "contactSubmissions",
      "curriculum",
      "customDomains",
      "dashboard",
      "deliveryLogs",
      "designations",
      "discounts",
      "drivers",
      "enquiries",
      "examReports",
      "examResults",
      "examSchedules",
      "examSubjects",
      "exams",
      "expenseCategories",
      "expenses",
      "feeHeads",
      "feeInvoices",
      "feeSchedules",
      "feeStructures",
      "files",
      "financeReports",
      "fines",
      "galleryAlbums",
      "gradingScales",
      "guardianInvitations",
      "guardians",
      "homeTiles",
      "hrReports",
      "hrSettings",
      "interviews",
      "inventoryInsights",
      "inventoryReports",
      "inventorySettings",
      "inventoryStockAudits",
      "jobs",
      "lateRegisters",
      "leads",
      "leaveBalances",
      "leavePolicies",
      "leaveRequests",
      "leaveTypes",
      "ledgerAccounts",
      "ledgerEntries",
      "libraryCatalogue",
      "libraryFines",
      "libraryMembers",
      "libraryReports",
      "librarySettings",
      "marks",
      "messageThreads",
      "myAssets",
      "myCertificates",
      "navigationMenus",
      "newsPosts",
      "notices",
      "notificationPreferences",
      "notificationTemplates",
      "notifications",
      "onboarding",
      "parentPortal",
      "payments",
      "periods",
      "platform",
      "promotions",
      "purchaseInvoices",
      "purchaseOrders",
      "questionBanks",
      "receipts",
      "refunds",
      "reportCards",
      "reportCatalog",
      "reportDeliveries",
      "reportQuestions",
      "reportSchedules",
      "results",
      "rooms",
      "routeStops",
      "savedReports",
      "scholarships",
      "schoolEvents",
      "schoolOrganization",
      "schoolSettings",
      "seoSettings",
      "settlementImports",
      "staff",
      "staffAttendance",
      "staffHistory",
      "staffLeaveRequests",
      "staffRecords",
      "staffRoles",
      "stockAdjustments",
      "stockAudits",
      "stockItems",
      "stockMovements",
      "stockRequests",
      "studentAttendance",
      "studentCharges",
      "studentTransfers",
      "students",
      "suppliers",
      "teacherAllocations",
      "teacherSubstitutions",
      "themes",
      "threadOversight",
      "timetableSlots",
      "transportAssignments",
      "transportReports",
      "transportRoutes",
      "transportSettings",
      "vehicleMaintenance",
      "vehicles",
      "vouchers",
      "websitePages",
      "websiteSettings",
    ]);

    expect(typeof Services.auth.login).toBe("function");
    expect(typeof Services.bookCategories.deleteCategory).toBe("function");
    expect(typeof Services.bookCopies.fetchCopyPage).toBe("function");
    expect(typeof Services.bookTitles.fetchTitlePage).toBe("function");
    expect(typeof Services.librarySettings.updateSettings).toBe("function");
    expect(typeof Services.libraryMembers.findMemberByNumber).toBe("function");
    expect(typeof Services.bookIssues.issueCopy).toBe("function");
    expect(typeof Services.libraryFines.postFine).toBe("function");
    expect(typeof Services.auth.logout).toBe("function");
    expect(typeof Services.auth.fetchCurrentUser).toBe("function");
    expect(typeof Services.auth.restoreSession).toBe("function");
    expect(typeof Services.auth.changePassword).toBe("function");
    expect(typeof Services.auth.verifyMfa).toBe("function");
    expect(typeof Services.auth.enrollMfa).toBe("function");
    expect(typeof Services.auth.confirmMfa).toBe("function");
    expect(typeof Services.platform.fetchTenantPage).toBe("function");
    expect(typeof Services.platform.suspendTenant).toBe("function");
    expect(typeof Services.platform.updatePlan).toBe("function");

    expect(typeof Services.vouchers.listVouchers).toBe("function");
    expect(typeof Services.vouchers.downloadVoucher).toBe("function");
    expect(typeof Services.vouchers.issueVoucher).toBe("function");
    expect(typeof Services.vouchers.voidVoucher).toBe("function");
    expect(typeof Services.vouchers.issueVoucherRun).toBe("function");
    expect(typeof Services.vouchers.fetchVoucherRunPeriods).toBe("function");
    expect(typeof Services.vouchers.fetchVoucherRunDownloadUrl).toBe("function");
    expect(typeof Services.expenseCategories.listExpenseCategories).toBe("function");
    expect(typeof Services.expenseCategories.deleteExpenseCategory).toBe("function");
    expect(typeof Services.ledgerEntries.listLedgerEntries).toBe("function");
    expect(typeof Services.ledgerEntries.postJournal).toBe("function");
    expect(typeof Services.expenses.listExpenses).toBe("function");
    expect(typeof Services.expenses.submitExpense).toBe("function");
    expect(typeof Services.expenses.approveExpense).toBe("function");
    expect(typeof Services.expenses.rejectExpense).toBe("function");
    expect(typeof Services.expenses.markExpensePaid).toBe("function");
    expect(typeof Services.expenses.reverseExpense).toBe("function");
    expect(typeof Services.budgets.listBudgets).toBe("function");
    expect(typeof Services.budgets.approveBudget).toBe("function");
    expect(typeof Services.financeReports.fetchReport).toBe("function");
    expect(typeof Services.financeReports.exportReport).toBe("function");
    expect(typeof Services.financeReports.fetchExportUrl).toBe("function");
    expect(typeof Services.financeReports.fetchStudentStatement).toBe("function");
    expect(typeof Services.refunds.listRefunds).toBe("function");
    expect(typeof Services.refunds.createRefund).toBe("function");
    expect(typeof Services.refunds.approveRefund).toBe("function");
    expect(typeof Services.refunds.rejectRefund).toBe("function");
    expect(typeof Services.refunds.processRefund).toBe("function");
    expect(typeof Services.settlementImports.listSettlementImports).toBe("function");
    expect(typeof Services.settlementImports.fetchSettlementImport).toBe("function");
    expect(typeof Services.settlementImports.uploadSettlementImport).toBe("function");
    expect(typeof Services.leaveRequests.createLeave).toBe("function");
    expect(typeof Services.leaveRequests.cancelLeave).toBe("function");

    expect(typeof Services.hrSettings.fetchHrSettings).toBe("function");
    expect(typeof Services.leaveBalances.fetchLeaveBalances).toBe("function");
    expect(typeof Services.staffLeaveRequests.fetchStaffLeavePage).toBe("function");
    expect(typeof Services.staffLeaveRequests.createStaffLeave).toBe("function");
    expect(typeof Services.staffLeaveRequests.cancelStaffLeave).toBe("function");
    expect(typeof Services.staffLeaveRequests.fetchStaffLeaveAttachmentUrl).toBe("function");

    expect(typeof Services.dashboard.fetchDashboardOverview).toBe("function");

    expect(typeof Services.files.uploadFile).toBe("function");

    expect(typeof Services.savedReports.fetchSavedReportPage).toBe("function");
    expect(typeof Services.savedReports.createSavedReport).toBe("function");
    expect(typeof Services.savedReports.updateSavedReport).toBe("function");
    expect(typeof Services.savedReports.copySavedReport).toBe("function");
    expect(typeof Services.savedReports.deleteSavedReport).toBe("function");
    expect(typeof Services.savedReports.fetchSharingRoles).toBe("function");
    expect(typeof Services.reportSchedules.fetchSchedulePage).toBe("function");
    expect(typeof Services.reportSchedules.fetchSchedule).toBe("function");
    expect(typeof Services.reportSchedules.createSchedule).toBe("function");
    expect(typeof Services.reportSchedules.updateSchedule).toBe("function");
    expect(typeof Services.reportSchedules.deleteSchedule).toBe("function");
    expect(typeof Services.reportSchedules.pauseSchedule).toBe("function");
    expect(typeof Services.reportSchedules.resumeSchedule).toBe("function");
    expect(typeof Services.reportSchedules.fetchRunPage).toBe("function");
    expect(typeof Services.reportSchedules.fetchRecipientOptions).toBe("function");
    expect(typeof Services.reportDeliveries.fetchDelivery).toBe("function");
    expect(typeof Services.reportDeliveries.fetchDeliveryDownloadUrl).toBe("function");
    expect(typeof Services.homeTiles.fetchTiles).toBe("function");
    expect(typeof Services.homeTiles.fetchTile).toBe("function");
    expect(typeof Services.reportQuestions.askReport).toBe("function");

    expect(typeof Services.exams.fetchExamsPage).toBe("function");
    expect(typeof Services.exams.fetchExam).toBe("function");
    expect(typeof Services.exams.createExam).toBe("function");
    expect(typeof Services.exams.updateExam).toBe("function");
    expect(typeof Services.exams.deleteExam).toBe("function");
    expect(typeof Services.examSubjects.fetchExamSubjects).toBe("function");
    expect(typeof Services.examSubjects.createExamSubject).toBe("function");
    expect(typeof Services.examSubjects.updateExamSubject).toBe("function");
    expect(typeof Services.examSubjects.deleteExamSubject).toBe("function");
    expect(typeof Services.examSchedules.fetchSittings).toBe("function");
    expect(typeof Services.examSchedules.createSitting).toBe("function");
    expect(typeof Services.examSchedules.updateSitting).toBe("function");
    expect(typeof Services.examSchedules.cancelSitting).toBe("function");
    expect(typeof Services.examSchedules.deleteSitting).toBe("function");
    expect(typeof Services.examSchedules.fetchConflicts).toBe("function");
    expect(typeof Services.examSchedules.publishSchedule).toBe("function");
    expect(typeof Services.admitCards.fetchAdmitCardsPage).toBe("function");
    expect(typeof Services.admitCards.issueAdmitCards).toBe("function");
    expect(typeof Services.admitCards.revokeAdmitCard).toBe("function");
    expect(typeof Services.admitCards.fetchAdmitCardDownloadUrl).toBe("function");
    expect(typeof Services.marks.fetchGrid).toBe("function");
    expect(typeof Services.marks.bulkEntry).toBe("function");
    expect(typeof Services.marks.fetchProgress).toBe("function");
    expect(typeof Services.marks.lockMarks).toBe("function");
    expect(typeof Services.marks.unlockMarks).toBe("function");
    expect(typeof Services.marks.importMarks).toBe("function");
    expect(typeof Services.marks.fetchStudentMarks).toBe("function");
    expect(typeof Services.examResults.fetchResultsPage).toBe("function");
    expect(typeof Services.examResults.processResults).toBe("function");
    expect(typeof Services.examResults.approveResults).toBe("function");
    expect(typeof Services.examResults.sendResultsBack).toBe("function");
    expect(typeof Services.examResults.publishResults).toBe("function");
    expect(typeof Services.examResults.withholdResult).toBe("function");
    expect(typeof Services.reportCards.fetchReportCardsPage).toBe("function");
    expect(typeof Services.reportCards.generateReportCards).toBe("function");
    expect(typeof Services.reportCards.publishReportCards).toBe("function");
    expect(typeof Services.reportCards.updateRemarks).toBe("function");
    expect(typeof Services.reportCards.fetchReportCardDownloadUrl).toBe("function");
    expect(typeof Services.examReports.runReport).toBe("function");
    expect(typeof Services.examReports.exportReport).toBe("function");
    expect(typeof Services.schoolOrganization.fetchTerms).toBe("function");
    expect(typeof Services.schoolOrganization.fetchCampusPage).toBe("function");
    expect(typeof Services.schoolOrganization.createCampus).toBe("function");
    expect(typeof Services.schoolOrganization.updateCampus).toBe("function");
    expect(typeof Services.schoolOrganization.deleteCampus).toBe("function");
    expect(typeof Services.schoolOrganization.fetchDepartmentPage).toBe("function");
    expect(typeof Services.schoolOrganization.createDepartment).toBe("function");
    expect(typeof Services.schoolOrganization.updateDepartment).toBe("function");
    expect(typeof Services.schoolOrganization.deleteDepartment).toBe("function");
    expect(typeof Services.schoolOrganization.fetchHousePage).toBe("function");
    expect(typeof Services.schoolOrganization.createHouse).toBe("function");
    expect(typeof Services.schoolOrganization.updateHouse).toBe("function");
    expect(typeof Services.schoolOrganization.deleteHouse).toBe("function");
    expect(typeof Services.schoolOrganization.fetchHolidayCalendar).toBe("function");
    expect(typeof Services.schoolOrganization.updateHolidayCalendar).toBe("function");
    expect(typeof Services.schoolOrganization.fetchSessionPage).toBe("function");
    expect(typeof Services.schoolOrganization.createSession).toBe("function");
    expect(typeof Services.schoolOrganization.updateSession).toBe("function");
    expect(typeof Services.schoolOrganization.activateSession).toBe("function");
    expect(typeof Services.schoolOrganization.closeSession).toBe("function");
    expect(typeof Services.schoolOrganization.cloneSession).toBe("function");
    expect(typeof Services.schoolOrganization.createTerm).toBe("function");
    expect(typeof Services.schoolOrganization.updateTerm).toBe("function");
    expect(typeof Services.schoolOrganization.fetchClassPage).toBe("function");
    expect(typeof Services.schoolOrganization.createClass).toBe("function");
    expect(typeof Services.schoolOrganization.updateClass).toBe("function");
    expect(typeof Services.schoolOrganization.deleteClass).toBe("function");
    expect(typeof Services.schoolOrganization.fetchClassSections).toBe("function");
    expect(typeof Services.schoolOrganization.createSection).toBe("function");
    expect(typeof Services.schoolOrganization.updateSection).toBe("function");
    expect(typeof Services.schoolOrganization.deleteSection).toBe("function");
    expect(typeof Services.schoolOrganization.fetchSubjectPage).toBe("function");
    expect(typeof Services.schoolOrganization.createSubject).toBe("function");
    expect(typeof Services.schoolOrganization.updateSubject).toBe("function");
    expect(typeof Services.schoolOrganization.deleteSubject).toBe("function");
    expect(typeof Services.schoolSettings.fetchSchoolSettings).toBe("function");
    expect(typeof Services.schoolSettings.updateSchoolSettings).toBe("function");
    expect(typeof Services.onboarding.fetchOnboarding).toBe("function");
    expect(typeof Services.onboarding.updateOnboarding).toBe("function");
    expect(typeof Services.questionBanks.fetchBanksPage).toBe("function");
    expect(typeof Services.questionBanks.fetchBank).toBe("function");
    expect(typeof Services.questionBanks.createBank).toBe("function");
    expect(typeof Services.questionBanks.updateBank).toBe("function");
    expect(typeof Services.questionBanks.deleteBank).toBe("function");
    expect(typeof Services.questionBanks.fetchQuestionsPage).toBe("function");
    expect(typeof Services.questionBanks.createQuestion).toBe("function");
    expect(typeof Services.questionBanks.updateQuestion).toBe("function");
    expect(typeof Services.questionBanks.deleteQuestion).toBe("function");
    expect(typeof Services.questionBanks.approveQuestion).toBe("function");
    expect(typeof Services.questionBanks.assemblePaper).toBe("function");
    expect(typeof Services.gradingScales.fetchScalesPage).toBe("function");
    expect(typeof Services.gradingScales.fetchScale).toBe("function");
    expect(typeof Services.gradingScales.createScale).toBe("function");
    expect(typeof Services.gradingScales.updateScale).toBe("function");
    expect(typeof Services.gradingScales.deleteScale).toBe("function");
    expect(typeof Services.gradingScales.setDefault).toBe("function");
    expect(typeof Services.gradingScales.fetchBands).toBe("function");
    expect(typeof Services.gradingScales.createBand).toBe("function");
    expect(typeof Services.gradingScales.updateBand).toBe("function");
    expect(typeof Services.gradingScales.deleteBand).toBe("function");

    expect(typeof Services.jobs.fetchJob).toBe("function");
    expect(typeof Services.jobs.fetchFileDownloadUrl).toBe("function");

    expect(typeof Services.staffRoles.fetchAssignableRoles).toBe("function");
    expect(typeof Services.staffRoles.fetchStaffRoles).toBe("function");
    expect(typeof Services.staffRoles.giveStaffRole).toBe("function");
    expect(typeof Services.staffRoles.changeStaffRoleScope).toBe("function");
    expect(typeof Services.staffRoles.removeStaffRole).toBe("function");

    expect(typeof Services.staff.fetchStaffDirectory).toBe("function");
    expect(typeof Services.staff.fetchStaffPage).toBe("function");
    expect(typeof Services.staff.createStaff).toBe("function");
    expect(typeof Services.staff.updateStaff).toBe("function");
    expect(typeof Services.staff.exitStaff).toBe("function");
    expect(typeof Services.staff.deleteStaff).toBe("function");
    expect(typeof Services.staff.fetchStaffById).toBe("function");
    expect(typeof Services.staff.triggerStaffExport).toBe("function");
    expect(typeof Services.staff.triggerStaffImport).toBe("function");
    expect(typeof Services.staff.fetchTeachingStaffOptions).toBe("function");

    expect(typeof Services.schoolOrganization.fetchHouses).toBe("function");

    expect(typeof Services.guardians.searchGuardians).toBe("function");
    expect(typeof Services.guardians.fetchGuardianById).toBe("function");
    expect(typeof Services.guardians.createGuardian).toBe("function");
    expect(typeof Services.guardians.updateGuardian).toBe("function");
    expect(typeof Services.guardians.linkGuardianToStudent).toBe("function");
    expect(typeof Services.guardians.updateGuardianLink).toBe("function");
    expect(typeof Services.guardians.fetchGuardianLinks).toBe("function");

    expect(typeof Services.students.fetchStudentsPage).toBe("function");
    expect(typeof Services.students.fetchStudentById).toBe("function");
    expect(typeof Services.students.createStudent).toBe("function");
    expect(typeof Services.students.updateStudent).toBe("function");
    expect(typeof Services.students.withdrawStudent).toBe("function");
    expect(typeof Services.students.deleteStudent).toBe("function");
    expect(typeof Services.students.enrollStudent).toBe("function");
    expect(typeof Services.students.changeStudentSection).toBe("function");
    expect(typeof Services.students.fetchStudentHistory).toBe("function");
    expect(typeof Services.students.triggerStudentImport).toBe("function");
    expect(typeof Services.students.triggerStudentExport).toBe("function");
    expect(typeof Services.students.generateIdCards).toBe("function");

    expect(typeof Services.studentTransfers.fetchStudentTransfers).toBe("function");
    expect(typeof Services.studentTransfers.requestTransfer).toBe("function");
    expect(typeof Services.studentTransfers.approveTransfer).toBe("function");
    expect(typeof Services.studentTransfers.rejectTransfer).toBe("function");
    expect(typeof Services.studentTransfers.completeTransfer).toBe("function");

    expect(typeof Services.teacherAllocations.fetchAllocationsPage).toBe("function");
    expect(typeof Services.teacherAllocations.allocateTeacher).toBe("function");
    expect(typeof Services.teacherAllocations.updateAllocation).toBe("function");
    expect(typeof Services.teacherAllocations.endAllocation).toBe("function");
    expect(typeof Services.teacherAllocations.reinstateAllocation).toBe("function");
    expect(typeof Services.teacherAllocations.deleteAllocation).toBe("function");
    expect(typeof Services.teacherAllocations.fetchLoadSummary).toBe("function");
    expect(typeof Services.teacherAllocations.fetchSectionAllocations).toBe("function");

    expect(typeof Services.periods.fetchPeriodPage).toBe("function");
    expect(typeof Services.periods.fetchCampusPeriods).toBe("function");
    expect(typeof Services.periods.createPeriod).toBe("function");
    expect(typeof Services.periods.updatePeriod).toBe("function");
    expect(typeof Services.periods.deletePeriod).toBe("function");

    expect(typeof Services.rooms.fetchRoomPage).toBe("function");
    expect(typeof Services.rooms.fetchActiveRooms).toBe("function");
    expect(typeof Services.rooms.createRoom).toBe("function");
    expect(typeof Services.rooms.updateRoom).toBe("function");
    expect(typeof Services.rooms.deleteRoom).toBe("function");

    expect(typeof Services.timetableSlots.fetchSectionSlots).toBe("function");
    expect(typeof Services.timetableSlots.createSlot).toBe("function");
    expect(typeof Services.timetableSlots.updateSlot).toBe("function");
    expect(typeof Services.timetableSlots.deleteSlot).toBe("function");
    expect(typeof Services.timetableSlots.validateSection).toBe("function");
    expect(typeof Services.timetableSlots.publishSection).toBe("function");

    expect(typeof Services.parentPortal.fetchPortalDashboard).toBe("function");
    expect(typeof Services.notifications.listNotifications).toBe("function");
    expect(typeof Services.notifications.fetchUnreadCount).toBe("function");
    expect(typeof Services.notifications.markNotificationRead).toBe("function");
    expect(typeof Services.notifications.markAllNotificationsRead).toBe("function");
    expect(typeof Services.notificationPreferences.fetchNotificationPreferences).toBe("function");
    expect(typeof Services.notificationPreferences.updateNotificationPreferences).toBe("function");
    expect(typeof Services.notices.listNotices).toBe("function");
    expect(typeof Services.notices.acknowledgeNotice).toBe("function");
    expect(typeof Services.notices.submitNotice).toBe("function");
    expect(typeof Services.notices.publishNotice).toBe("function");
    expect(typeof Services.notices.returnNoticeToDraft).toBe("function");
    expect(typeof Services.notices.downloadNotice).toBe("function");
    expect(typeof Services.announcements.listAnnouncements).toBe("function");
    expect(typeof Services.announcements.publishAnnouncement).toBe("function");
    expect(typeof Services.notificationTemplates.listPlatformTemplates).toBe("function");
    expect(typeof Services.notificationTemplates.listTemplateOverrides).toBe("function");
    expect(typeof Services.notificationTemplates.previewTemplateOverride).toBe("function");
    expect(typeof Services.deliveryLogs.listDeliveryLogs).toBe("function");
    expect(typeof Services.deliveryLogs.fetchDeliveryLog).toBe("function");
    expect(typeof Services.deliveryLogs.fetchDeliverySummary).toBe("function");
    expect(typeof Services.feeInvoices.listFeeInvoices).toBe("function");
    expect(typeof Services.feeInvoices.createFeeInvoice).toBe("function");
    expect(typeof Services.feeInvoices.generateFeeInvoices).toBe("function");
    expect(typeof Services.feeInvoices.cancelFeeInvoice).toBe("function");
    expect(typeof Services.payments.listPayments).toBe("function");
    expect(typeof Services.payments.recordPayment).toBe("function");
    expect(typeof Services.ledgerAccounts.listLedgerAccounts).toBe("function");
    expect(typeof Services.ledgerAccounts.fetchLedgerAccount).toBe("function");
    expect(typeof Services.ledgerAccounts.createLedgerAccount).toBe("function");
    expect(typeof Services.ledgerAccounts.updateLedgerAccount).toBe("function");
    expect(typeof Services.ledgerAccounts.deleteLedgerAccount).toBe("function");
    expect(typeof Services.feeHeads.listFeeHeads).toBe("function");
    expect(typeof Services.feeHeads.fetchFeeHead).toBe("function");
    expect(typeof Services.feeHeads.createFeeHead).toBe("function");
    expect(typeof Services.feeHeads.updateFeeHead).toBe("function");
    expect(typeof Services.feeHeads.deleteFeeHead).toBe("function");
    expect(typeof Services.feeStructures.listFeeStructures).toBe("function");
    expect(typeof Services.feeStructures.fetchFeeStructure).toBe("function");
    expect(typeof Services.feeStructures.createFeeStructure).toBe("function");
    expect(typeof Services.feeStructures.updateFeeStructure).toBe("function");
    expect(typeof Services.feeStructures.deleteFeeStructure).toBe("function");
    expect(typeof Services.feeStructures.activateFeeStructure).toBe("function");
    expect(typeof Services.feeStructures.archiveFeeStructure).toBe("function");
    expect(typeof Services.designations.fetchDesignationPage).toBe("function");
    expect(typeof Services.discounts.listDiscounts).toBe("function");
    expect(typeof Services.discounts.createDiscount).toBe("function");
    expect(typeof Services.discounts.updateDiscount).toBe("function");
    expect(typeof Services.discounts.revokeDiscount).toBe("function");
    expect(typeof Services.scholarships.listScholarships).toBe("function");
    expect(typeof Services.scholarships.createScholarship).toBe("function");
    expect(typeof Services.scholarships.updateScholarship).toBe("function");
    expect(typeof Services.fines.listFines).toBe("function");
    expect(typeof Services.fines.createFine).toBe("function");
    expect(typeof Services.fines.updateFine).toBe("function");
    expect(typeof Services.fines.waiveFine).toBe("function");
    expect(typeof Services.feeSchedules.listFeeSchedules).toBe("function");
    expect(typeof Services.feeSchedules.fetchFeeSchedule).toBe("function");
    expect(typeof Services.feeSchedules.createFeeSchedule).toBe("function");
    expect(typeof Services.feeSchedules.updateFeeSchedule).toBe("function");
    expect(typeof Services.feeSchedules.deleteFeeSchedule).toBe("function");
    expect(typeof Services.receipts.listReceipts).toBe("function");
    expect(typeof Services.receipts.downloadReceipt).toBe("function");
    expect(typeof Services.results.listResults).toBe("function");
    expect(typeof Services.timetableSlots.fetchMyTimetable).toBe("function");
    expect(typeof Services.timetableSlots.fetchTeacherClassesOn).toBe("function");

    expect(typeof Services.teacherSubstitutions.fetchSubstitutionPage).toBe("function");
    expect(typeof Services.teacherSubstitutions.proposeSubstitution).toBe("function");
    expect(typeof Services.teacherSubstitutions.fetchCandidates).toBe("function");
    expect(typeof Services.teacherSubstitutions.decideSubstitution).toBe("function");

    expect(typeof Services.attendanceSettings.fetchSettings).toBe("function");
    expect(typeof Services.attendanceSettings.updateSettings).toBe("function");

    expect(typeof Services.studentAttendance.fetchRegister).toBe("function");
    expect(typeof Services.studentAttendance.fetchMyRegisters).toBe("function");
    expect(typeof Services.studentAttendance.fetchAttendancePage).toBe("function");
    expect(typeof Services.studentAttendance.bulkMark).toBe("function");
    expect(typeof Services.studentAttendance.triggerAttendanceImport).toBe("function");

    expect(typeof Services.staffAttendance.fetchStaffRegister).toBe("function");
    expect(typeof Services.staffAttendance.fetchStaffAttendancePage).toBe("function");
    expect(typeof Services.staffAttendance.markStaffAttendance).toBe("function");
    expect(typeof Services.staffAttendance.checkOutStaff).toBe("function");

    expect(typeof Services.attendanceCorrections.requestCorrection).toBe("function");
    expect(typeof Services.attendanceCorrections.fetchCorrectionPage).toBe("function");
    expect(typeof Services.attendanceCorrections.decideCorrection).toBe("function");

    expect(typeof Services.lateRegisters.sendLateRegister).toBe("function");
    expect(typeof Services.lateRegisters.fetchLateRegisterPage).toBe("function");
    expect(typeof Services.lateRegisters.fetchLateRegister).toBe("function");
    expect(typeof Services.lateRegisters.decideLateRegister).toBe("function");
    expect(typeof Services.lateRegisters.cancelLateRegister).toBe("function");

    expect(typeof Services.leaveRequests.fetchLeavePage).toBe("function");
    expect(typeof Services.leaveRequests.fetchLeaveTypes).toBe("function");
    expect(typeof Services.leaveRequests.decideLeave).toBe("function");

    expect(typeof Services.messageThreads.listThreads).toBe("function");
    expect(typeof Services.messageThreads.fetchThread).toBe("function");
    expect(typeof Services.messageThreads.createThread).toBe("function");
    expect(typeof Services.messageThreads.listMessages).toBe("function");
    expect(typeof Services.messageThreads.postMessage).toBe("function");
    expect(typeof Services.messageThreads.markRead).toBe("function");
    expect(typeof Services.messageThreads.closeThread).toBe("function");
    expect(typeof Services.messageThreads.reopenThread).toBe("function");
    expect(typeof Services.messageThreads.searchRecipients).toBe("function");
    expect(typeof Services.messageThreads.downloadAttachment).toBe("function");

    expect(typeof Services.threadOversight.listThreads).toBe("function");
    expect(typeof Services.threadOversight.fetchThread).toBe("function");
    expect(typeof Services.threadOversight.listMessages).toBe("function");
    expect(typeof Services.threadOversight.downloadAttachment).toBe("function");

    expect(typeof Services.broadcasts.preview).toBe("function");
    expect(typeof Services.broadcasts.send).toBe("function");

    expect(typeof Services.attendanceReports.runReport).toBe("function");
    expect(typeof Services.attendanceReports.exportReport).toBe("function");

    expect(typeof Services.periods.fetchPeriodPage).toBe("function");
    expect(typeof Services.periods.createPeriod).toBe("function");
    expect(typeof Services.periods.updatePeriod).toBe("function");
    expect(typeof Services.periods.deletePeriod).toBe("function");

    expect(typeof Services.rooms.fetchRoomPage).toBe("function");
    expect(typeof Services.rooms.createRoom).toBe("function");
    expect(typeof Services.rooms.updateRoom).toBe("function");
    expect(typeof Services.rooms.deleteRoom).toBe("function");

    expect(typeof Services.promotions.fetchPromotionBatches).toBe("function");
    expect(typeof Services.promotions.fetchPromotionBatch).toBe("function");
    expect(typeof Services.promotions.createPromotionBatch).toBe("function");
    expect(typeof Services.promotions.updateDecision).toBe("function");
    expect(typeof Services.promotions.transitionBatch).toBe("function");
    expect(typeof Services.promotions.executeBatch).toBe("function");

    expect(typeof Services.certificateVerification.verifyCertificate).toBe("function");

    expect(typeof Services.websiteSettings.updateWebsiteSettings).toBe("function");
    expect(typeof Services.themes.fetchThemes).toBe("function");
    expect(typeof Services.websitePages.replacePageSections).toBe("function");
    expect(typeof Services.websitePages.previewWebsitePage).toBe("function");
    expect(typeof Services.navigationMenus.updateNavigationMenu).toBe("function");
    expect(typeof Services.seoSettings.updateSeoSetting).toBe("function");
    expect(typeof Services.newsPosts.archiveNewsPost).toBe("function");
    expect(typeof Services.schoolEvents.publishSchoolEvent).toBe("function");
    expect(typeof Services.galleryAlbums.reorderGalleryItems).toBe("function");
    expect(typeof Services.contactSubmissions.setContactSubmissionStatus).toBe("function");
  });
});
