import {
  Award,
  BookOpen,
  Boxes,
  Briefcase,
  Bus,
  CalendarClock,
  ChartColumn,
  ClipboardCheck,
  FileText,
  Globe,
  GraduationCap,
  IdCard,
  LayoutGrid,
  LibraryBig,
  MessagesSquare,
  School,
  ServerCog,
  UserPlus,
  Wallet,
} from "lucide-react";

import type { MenuConfig } from "@schoolhub/ui";

import { sectionMenuItems } from "@/components/module-sections/module-sections";
import { ACADEMICS_SECTIONS } from "@/features/academics/academics-sections";
import { ADMISSIONS_SECTIONS } from "@/features/admissions/admissions-sections";
import { ATTENDANCE_SECTIONS } from "@/features/attendance/attendance-sections";
import { CERTIFICATES_SECTIONS } from "@/features/certificates/certificates-sections";
import { COMMUNICATION_SECTIONS } from "@/features/communication/communication-sections";
import { EXAMS_SECTIONS } from "@/features/exams/exams-sections";
import { FEES_SECTIONS } from "@/features/fees/fees-sections";
import { HR_SECTIONS } from "@/features/hr/hr-sections";
import { INVENTORY_SECTIONS } from "@/features/inventory/inventory-sections";
import { LIBRARY_SECTIONS } from "@/features/library/library-sections";
import { PLATFORM_SECTIONS } from "@/features/platform/platform-sections";
import { REPORTING_SECTIONS } from "@/features/reporting/reporting-sections";
import { SCHOOL_SECTIONS } from "@/features/school/school-sections";
import { TIMETABLE_SECTIONS } from "@/features/timetable/timetable-sections";
import { TRANSPORT_SECTIONS } from "@/features/transport/transport-sections";
import { WEBSITE_SECTIONS } from "@/features/website/website-sections";

import { Paths } from "./paths";

// The staff sidebar. The item shape came from Metronic's Demo1 menu (`MenuConfig` in
// @schoolhub/ui); the entries are this app's own, and `menu-config.test.ts` fails on one whose
// page doesn't exist.
export const MENU_SIDEBAR: MenuConfig = [
  { title: "Dashboard", icon: LayoutGrid, path: Paths.DASHBOARD },
  {
    title: "Platform",
    icon: ServerCog,
    // Each child needs a console view key, which no school role holds; with none visible the
    // whole entry drops out, so a school account never sees it (`filterMenuByAccess`).
    children: sectionMenuItems(PLATFORM_SECTIONS),
  },
  { heading: "School" },
  {
    title: "School",
    icon: School,
    module: "school",
    // Shared with the School tabs and landing; each child is gated on its resource's write keys.
    children: sectionMenuItems(SCHOOL_SECTIONS),
  },
  { title: "Students", icon: GraduationCap, path: Paths.STUDENTS, module: "students" },
  { title: "Staff", icon: IdCard, path: Paths.STAFF, module: "staff" },
  {
    title: "Admissions",
    icon: UserPlus,
    module: "admissions",
    // Shared with the Admissions tabs and landing; each child is gated on its list's read key.
    children: sectionMenuItems(ADMISSIONS_SECTIONS),
  },
  {
    title: "Academics",
    icon: BookOpen,
    module: "academics",
    // Shared with the Academics tabs and landing; each child is gated on its own `.view` key.
    children: sectionMenuItems(ACADEMICS_SECTIONS),
  },
  {
    title: "Timetable",
    icon: CalendarClock,
    module: "timetable",
    // Shared with the Timetable tabs and landing, gated the same way.
    children: sectionMenuItems(TIMETABLE_SECTIONS),
  },
  {
    title: "Attendance",
    icon: ClipboardCheck,
    module: "attendance",
    // Shared with the Attendance tabs and landing, gated the same way.
    children: sectionMenuItems(ATTENDANCE_SECTIONS),
  },
  {
    title: "HR",
    icon: Briefcase,
    module: "hr",
    // Shared with the HR tabs and landing; each child is gated on the key its screen needs.
    children: sectionMenuItems(HR_SECTIONS),
  },
  {
    title: "Communication",
    icon: MessagesSquare,
    module: "communication",
    // Shared with the Communication tabs and landing, gated the same way.
    children: sectionMenuItems(COMMUNICATION_SECTIONS),
  },
  {
    title: "Examinations",
    icon: FileText,
    // The permission prefix is `exams`, not `examinations`.
    module: "exams",
    // Shared with the Examinations tabs and landing, gated the same way.
    children: sectionMenuItems(EXAMS_SECTIONS),
  },
  {
    title: "Fees & Finance",
    icon: Wallet,
    module: "fees",
    // Shared with the Fees tabs and landing, gated the same way.
    children: sectionMenuItems(FEES_SECTIONS),
  },
  {
    title: "Library",
    icon: LibraryBig,
    module: "library",
    // Shared with the Library tabs and landing, gated the same way.
    children: sectionMenuItems(LIBRARY_SECTIONS),
  },
  {
    title: "Certificates",
    icon: Award,
    module: "certificates",
    // Shared with the Certificates tabs and landing, gated the same way.
    children: sectionMenuItems(CERTIFICATES_SECTIONS),
  },
  {
    title: "Transport",
    icon: Bus,
    module: "transport",
    // Shared with the Transport tabs and landing; each child is gated on its own `.view` key.
    children: sectionMenuItems(TRANSPORT_SECTIONS),
  },
  {
    title: "Inventory",
    icon: Boxes,
    module: "inventory",
    // Shared with the Inventory tabs and landing; each child is gated on its section's key.
    children: sectionMenuItems(INVENTORY_SECTIONS),
  },
  {
    title: "Website",
    icon: Globe,
    // `module` hides the group from a user with no `website.*` key; each section is gated on its
    // own key (`website-sections.ts`), the same way as the Website tabs and landing.
    module: "website",
    children: sectionMenuItems(WEBSITE_SECTIONS),
  },
  {
    title: "Reports",
    icon: ChartColumn,
    module: "reports",
    // Shared with the Reports tabs, gated the same way.
    children: sectionMenuItems(REPORTING_SECTIONS),
  },
];
