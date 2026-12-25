import { ApiError } from "@schoolhub/api-client";
import type { PermissionKey } from "@schoolhub/types";
import { fireEvent } from "@testing-library/react";

import { todayInTimeZone } from "@/lib/helpers";
import { Services, type RoomRecord, type SchoolSettingsRecord } from "@/services";
import type { CampusOption } from "@/services/modules/dashboard/dashboard-service";
import {
  assetRecord,
  CAMPUS_ID,
  onePage,
  OTHER_CAMPUS_ID,
  ROOM_ID,
  STAFF_ID,
} from "@/services/modules/inventory/assets/__tests__/assets-fixtures";
import type { StaffDirectoryRecord } from "@/services/modules/staff/staff-type";
import { supplierRecord } from "@/services/modules/inventory/suppliers/__tests__/suppliers-fixtures";
import { buildUser } from "@/test-utils";

/** What the register's tests share. Each test file mocks `@/services` itself, before this loads. */

export const TIME_ZONE = "Asia/Karachi";

/** The lookups every staff role may read. */
const EVERY_STAFF: PermissionKey[] = [
  "staff.staff.view",
  "timetable.timetable.view",
  "school.campus.view",
  "school.settings.view",
];
export const VIEWER: PermissionKey[] = [
  "inventory.asset.view",
  "inventory.asset-category.view",
  ...EVERY_STAFF,
];
/** Every asset key, disposal included; no default role holds them all. */
export const MANAGER: PermissionKey[] = [
  ...VIEWER,
  "inventory.asset.create",
  "inventory.asset.update",
  "inventory.asset.assign",
  "inventory.asset.dispose",
  "inventory.asset.import",
  "inventory.supplier.view",
  "inventory.maintenance.view",
];

export function schoolToday(): string {
  const today = todayInTimeZone(TIME_ZONE);
  if (!today) throw new Error("the test zone is unknown");
  return today;
}

export function staffMember(overrides: Partial<StaffDirectoryRecord>): StaffDirectoryRecord {
  return {
    id: STAFF_ID,
    first_name: "Ayesha",
    last_name: "Khan",
    designation_name: "Teacher",
    department_name: null,
    campus_name: "Main Campus",
    staff_type: "teaching",
    employment_status: "active",
    updated_at: "2026-12-01T09:00:00Z",
    photo_url: null,
    ...overrides,
  };
}

export const CAMPUSES: CampusOption[] = [
  { id: CAMPUS_ID, name: "Main Campus" },
  { id: OTHER_CAMPUS_ID, name: "City Campus" },
];

export const ROOM: RoomRecord = {
  id: ROOM_ID,
  campus_id: CAMPUS_ID,
  campus_name: "Main Campus",
  name: "Computer Lab",
  code: "LAB-1",
  is_active: true,
  created_at: "2026-12-01T09:00:00Z",
  updated_at: "2026-12-01T09:00:00Z",
};

/** Signs in with `permissions` and answers every read the asset screens make. */
export function stubAssetReads(permissions: PermissionKey[]) {
  const services = jest.mocked(Services);
  services.auth.fetchCurrentUser.mockResolvedValue(buildUser(permissions));
  services.assets.fetchAssetPage.mockResolvedValue(onePage([assetRecord()]));
  services.assets.fetchAsset.mockResolvedValue(assetRecord());
  services.assetAssignments.fetchAssignmentPage.mockResolvedValue(onePage([]));
  services.assetMaintenance.fetchMaintenancePage.mockResolvedValue(onePage([]));
  services.assetCategories.fetchAssetCategories.mockResolvedValue({
    items: [],
    isTruncated: false,
  });
  services.suppliers.fetchAllSuppliers.mockResolvedValue({
    items: [supplierRecord()],
    isTruncated: false,
  });
  services.dashboard.fetchCampuses.mockResolvedValue(CAMPUSES);
  services.rooms.fetchActiveRooms.mockResolvedValue([ROOM]);
  services.schoolSettings.fetchSchoolSettings.mockResolvedValue({
    timezone: TIME_ZONE,
  } as SchoolSettingsRecord);
  services.staff.fetchStaffPage.mockResolvedValue(
    onePage([
      staffMember({
        id: "11111111-2222-4333-8444-555555555555",
        first_name: "Bilal",
        employment_status: "resigned",
      }),
      staffMember({}),
    ]),
  );
}

/** A 422 as the API sends a broken rule. */
export function refusal(field: string, issue: string) {
  return new ApiError({
    code: "domain_rule_violation",
    message: issue,
    status: 422,
    url: "/assets",
    details: [{ field, issue }],
  });
}

/** The API's 409 when the version sent is not the record's any more (ADR-0051). */
export function staleVersion() {
  const issue = "This record changed since you opened it. Reload it and check again.";
  return new ApiError({
    code: "conflict",
    message: issue,
    status: 409,
    url: "/inventory",
    details: [{ field: "non_field", issue }],
  });
}

/** Submits the form around `element` twice in one tick, as a double click does. */
export function submitTwice(element: HTMLElement) {
  const form = element.closest("form");
  if (!form) throw new Error("the element is not in a form");
  fireEvent.submit(form);
  fireEvent.submit(form);
}
