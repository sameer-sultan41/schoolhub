import type { Page } from "@playwright/test";
import {
  AllocationsPage,
  AttendanceRegisterPage,
  CurriculumPage,
  DashboardPage,
  ExamMarksPage,
  ExamPage,
  ExamResultsPage,
  ExamSchedulePage,
  ExamsPage,
  FeeCounterPage,
  FeeInvoicesPage,
  FeeStructuresPage,
  PortalChildPage,
  PortalPage,
  SchoolSetupPage,
  SetupWizardPage,
  StaffPage,
  StudentDetailPage,
  StudentsPage,
} from "@/pages";

/** The page objects the journey needs, bound to one person's own page. */
export function pilotScreens(page: Page) {
  return {
    allocations: new AllocationsPage(page),
    curriculum: new CurriculumPage(page),
    dashboard: new DashboardPage(page),
    exam: new ExamPage(page),
    exams: new ExamsPage(page),
    fees: new FeeStructuresPage(page),
    feeCounter: new FeeCounterPage(page),
    feeInvoices: new FeeInvoicesPage(page),
    marks: new ExamMarksPage(page),
    portal: new PortalPage(page),
    portalChild: new PortalChildPage(page),
    register: new AttendanceRegisterPage(page),
    results: new ExamResultsPage(page),
    schedule: new ExamSchedulePage(page),
    school: new SchoolSetupPage(page),
    setupWizard: new SetupWizardPage(page),
    staff: new StaffPage(page),
    student: new StudentDetailPage(page),
    students: new StudentsPage(page),
  };
}

export type PilotScreens = ReturnType<typeof pilotScreens>;
