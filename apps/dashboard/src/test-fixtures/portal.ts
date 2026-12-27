import type {
  AdmitCardRecord,
  BookIssueRecord,
  FeeInvoiceRecord,
  LibraryCatalogueRecord,
  LibraryFineRecord,
  NotificationRecord,
  PortalNoticeRecord,
  PortalChild,
  PortalDashboard,
  PortalModules,
  PortalRide,
  ReceiptRecord,
  ReportCardRecord,
  ResultRecord,
  VoucherRecord,
} from "@/services";

/** The portal screens' fixtures: the shell's and every portal screen's tests read them. */

export const AYESHA_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const BILAL_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

export const ALL_MODULES_ON: PortalModules = {
  attendance: true,
  fees: true,
  examinations: true,
  communication: true,
  timetable: true,
  transport: true,
  library: true,
  certificates: true,
};

/** A ride under way that runs until the session ends; override what a test needs. */
export function portalRide(overrides: Partial<PortalRide> = {}): PortalRide {
  return {
    id: "12121212-1212-4212-8212-121212121212",
    state: "active",
    replaces_current: false,
    route_name: "Gulberg",
    route_shift: "both",
    route_running: true,
    pickup_stop_name: "Main Market",
    pickup_time: "07:10:00",
    drop_stop_name: "Main Market",
    drop_time: "14:20:00",
    vehicle_registration_no: "LEA 1234",
    driver_name: "Imran Butt",
    monthly_fee: "3500.00",
    start_date: "2026-08-01",
    end_date: null,
    ...overrides,
  };
}

export function portalChild(
  id: string,
  firstName: string,
  lastName: string,
  overrides: Partial<PortalChild> = {},
): PortalChild {
  return {
    student: {
      id,
      first_name: firstName,
      last_name: lastName,
      admission_number: "ADM-001",
      class_name: "Grade 5",
      section_name: "A",
    },
    attendance: {
      today: "present",
      month_percentage: "96.00",
      month_present_days: 12,
      month_counted_days: 13,
    },
    fees: { outstanding_total: "12000.00", outstanding_count: 1, next_due_date: "2026-11-30" },
    latest_result: {
      exam_name: "Mid-term",
      percentage: "81.50",
      grade: "A",
      published_at: "2026-10-20T09:00:00Z",
    },
    transport: { rides: [portalRide()] },
    ...overrides,
  };
}

export function portalDashboard(overrides: Partial<PortalDashboard> = {}): PortalDashboard {
  return {
    as_of: "2026-11-15",
    children: [portalChild(AYESHA_ID, "Ayesha", "Khan"), portalChild(BILAL_ID, "Bilal", "Khan")],
    unread_notifications: 0,
    unread_threads: 0,
    modules: ALL_MODULES_ON,
    ...overrides,
  };
}

export const INVOICE_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
export const PAID_INVOICE_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
export const VOUCHER_ID = "99999999-9999-4999-8999-999999999999";
export const RECEIPT_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

/** An issued invoice for Ayesha with one line; override what a test needs. */
export function portalInvoice(overrides: Partial<FeeInvoiceRecord> = {}): FeeInvoiceRecord {
  return {
    id: INVOICE_ID,
    invoice_no: "INV-0001",
    student: AYESHA_ID,
    student_name: "Ayesha Khan",
    student_enrollment: null,
    academic_session: "11111111-1111-4111-8111-111111111111",
    fee_structure: null,
    period_label: "Term 1",
    issue_date: "2026-10-01",
    due_date: "2026-11-30",
    status: "issued",
    subtotal: "12000.00",
    discount_total: "0.00",
    fine_total: "0.00",
    paid_total: "0.00",
    balance_due: "12000.00",
    canceled_reason: null,
    lines: [
      {
        id: "99999999-9999-4999-8999-999999999999",
        fee_head: "88888888-8888-4888-8888-888888888888",
        fee_head_code: "TUITION",
        description: "Tuition",
        amount: "12000.00",
        discount_amount: "0.00",
        net_amount: 12000,
        source_type: "schedule",
        source_id: null,
      },
    ],
    created_at: "2026-10-01T08:00:00Z",
    updated_at: "2026-10-01T08:00:00Z",
    ...overrides,
  };
}

export function portalReceipt(overrides: Partial<ReceiptRecord> = {}): ReceiptRecord {
  return {
    id: RECEIPT_ID,
    receipt_no: "RCP-0001",
    payment: "77777777-7777-4777-8777-777777777777",
    invoice_no: "INV-0002",
    student_name: "Ayesha Khan",
    amount: "9000.00",
    issued_at: "2026-10-15T09:00:00Z",
    pdf_file: null,
    ...overrides,
  };
}

/** An issued bank slip for Ayesha's outstanding invoice. */
export function portalVoucher(overrides: Partial<VoucherRecord> = {}): VoucherRecord {
  return {
    id: VOUCHER_ID,
    fee_invoice: INVOICE_ID,
    invoice_no: "INV-0001",
    student: AYESHA_ID,
    student_name: "Ayesha Khan",
    provider: "bank_branch",
    consumer_number: "1234567890",
    amount: "12000.00",
    due_date: "2026-11-30",
    status: "issued",
    payment: null,
    voided_reason: null,
    issued_by: "11111111-1111-4111-8111-111111111111",
    created_at: "2026-10-02T08:00:00Z",
    ...overrides,
  };
}

/** A published result for Ayesha. */
export function portalResult(overrides: Partial<ResultRecord> = {}): ResultRecord {
  return {
    id: "66666666-6666-4666-8666-666666666666",
    exam_id: "55555555-5555-4555-8555-555555555555",
    exam_name: "Mid-term",
    term_name: "Term 1",
    student_id: AYESHA_ID,
    student_name: "Ayesha Khan",
    admission_number: "ADM-001",
    section_id: "44444444-4444-4444-8444-444444444444",
    section_name: "A",
    total_max_marks: "400.00",
    total_obtained_marks: "326.00",
    percentage: "81.50",
    grade: "A",
    gpa: null,
    rank_in_section: 3,
    rank_in_class: null,
    outcome: "pass",
    grace_marks: "0.00",
    status: "published",
    processed_by: null,
    processed_by_name: null,
    approved_by: null,
    approved_by_name: null,
    approved_at: "2026-10-19T09:00:00Z",
    published_at: "2026-10-20T09:00:00Z",
    created_at: "2026-10-19T08:00:00Z",
    updated_at: "2026-10-20T09:00:00Z",
    ...overrides,
  };
}

/** Ayesha's issued card for an exam not yet over. */
export function portalAdmitCard(overrides: Partial<AdmitCardRecord> = {}): AdmitCardRecord {
  return {
    id: "77777777-7777-4777-8777-777777777777",
    exam_id: "55555555-5555-4555-8555-000000000002",
    exam_name: "Finals",
    exam_starts_on: "2026-12-01",
    exam_ends_on: "2026-12-10",
    student_id: AYESHA_ID,
    student_name: "Ayesha Khan",
    admission_number: "ADM-001",
    section_id: "44444444-4444-4444-8444-444444444444",
    section_name: "A",
    admit_card_no: "FIN-ADM-001",
    file_id: "88888888-8888-4888-8888-888888888888",
    status: "issued",
    issued_at: "2026-11-20T09:00:00Z",
    revoked_reason: null,
    created_at: "2026-11-20T08:59:00Z",
    updated_at: "2026-11-20T09:00:00Z",
    ...overrides,
  };
}

/** Ayesha's published report card for `portalResult`'s exam. */
export function portalReportCard(overrides: Partial<ReportCardRecord> = {}): ReportCardRecord {
  return {
    id: "99999999-9999-4999-8999-000000000001",
    exam_id: "55555555-5555-4555-8555-555555555555",
    term_id: "99999999-9999-4999-8999-000000000003",
    student_id: AYESHA_ID,
    student_name: "Ayesha Khan",
    admission_number: "ADM-001",
    result_id: "66666666-6666-4666-8666-666666666666",
    section_id: "44444444-4444-4444-8444-444444444444",
    section_name: "A",
    percentage: "81.50",
    grade: "A",
    file_id: "99999999-9999-4999-8999-000000000002",
    class_teacher_remarks: null,
    principal_remarks: null,
    attendance_summary: null,
    version: 1,
    status: "published",
    published_at: "2026-10-21T09:00:00Z",
    created_at: "2026-10-20T10:00:00Z",
    updated_at: "2026-10-21T09:00:00Z",
    ...overrides,
  };
}

/** Ayesha's book, on loan and not yet due. */
export function portalLoan(overrides: Partial<BookIssueRecord> = {}): BookIssueRecord {
  return {
    id: "12121212-1212-4212-8212-000000000001",
    book_copy_id: "13131313-1313-4313-8313-000000000001",
    accession_no: "ACC-000001",
    book_title_id: "14141414-1414-4414-8414-000000000001",
    book_title: "The Secret Garden",
    member_id: "15151515-1515-4515-8515-000000000001",
    member_no: "LIB-00001",
    member_name: "Ayesha Khan",
    student_id: AYESHA_ID,
    issued_on: "2026-11-10",
    due_on: "2026-11-24",
    returned_on: null,
    renewals_count: 0,
    status: "issued",
    condition_on_return: "",
    created_at: "2026-11-10T08:00:00Z",
    updated_at: "2026-11-10T08:00:00Z",
    ...overrides,
  };
}

/** Ayesha's overdue fine, not yet added to her fees. */
export function portalLibraryFine(overrides: Partial<LibraryFineRecord> = {}): LibraryFineRecord {
  return {
    id: "16161616-1616-4616-8616-000000000001",
    book_issue_id: "12121212-1212-4212-8212-000000000001",
    accession_no: "ACC-000001",
    book_title: "The Secret Garden",
    member_id: "15151515-1515-4515-8515-000000000001",
    member_no: "LIB-00001",
    member_name: "Ayesha Khan",
    student_id: AYESHA_ID,
    fine_type: "overdue",
    amount: "60.00",
    status: "pending",
    posted_fine_id: null,
    created_at: "2026-11-12T08:00:00Z",
    updated_at: "2026-11-12T08:00:00Z",
    ...overrides,
  };
}

export function portalCatalogueTitle(
  overrides: Partial<LibraryCatalogueRecord> = {},
): LibraryCatalogueRecord {
  return {
    id: "14141414-1414-4414-8414-000000000002",
    title: "Atlas of the World",
    subtitle: "",
    authors: "M. Rahman",
    category_name: "Geography",
    language: "English",
    cover_url: null,
    available_copies: 2,
    ...overrides,
  };
}

export const NOTICE_ID = "ffffffff-ffff-4fff-8fff-ffffffffffff";

/** A published notice that asks for an acknowledgment nobody has given yet. */
export function portalNotice(overrides: Partial<PortalNoticeRecord> = {}): PortalNoticeRecord {
  return {
    id: NOTICE_ID,
    notice_no: "N-0001",
    title: "Sports day",
    body: "Sports day is on Friday.",
    notice_type: "event",
    published_at: "2026-11-02T08:00:00Z",
    requires_acknowledgment: true,
    acknowledged_at: null,
    ...overrides,
  };
}

/** An unread, normal-priority fees notification; override what a test needs. */
export function notificationRecord(
  id: string,
  overrides: Partial<NotificationRecord> = {},
): NotificationRecord {
  return {
    id,
    event_key: "fees.invoice_issued",
    category: "fees",
    title: "Invoice issued",
    body: "Invoice INV-0001 is due on 30 November.",
    data: {},
    source_type: null,
    source_id: null,
    priority: "normal",
    read_at: null,
    created_at: "2026-11-03T09:00:00Z",
    ...overrides,
  };
}
