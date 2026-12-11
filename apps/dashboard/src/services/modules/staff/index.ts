import {
  createStaff,
  exitStaff,
  fetchStaffById,
  fetchStaffDirectory,
  fetchStaffPage,
  fetchStaffTypeCount,
  fetchTeachingStaffOptions,
  inviteStaff,
  searchStaffAccounts,
  triggerStaffExport,
  triggerStaffImport,
  updateStaff,
} from "./staff-service";

export const StaffService = {
  fetchStaffDirectory,
  fetchStaffPage,
  fetchStaffTypeCount,
  fetchTeachingStaffOptions,
  createStaff,
  updateStaff,
  exitStaff,
  fetchStaffById,
  inviteStaff,
  searchStaffAccounts,
  triggerStaffExport,
  triggerStaffImport,
};
export type {
  CreateStaffInput,
  ExitStaffInput,
  StaffAccountOption,
  StaffDetailRecord,
  StaffDirectoryQuery,
  StaffDirectoryRecord,
  UpdateStaffInput,
} from "./staff-service";
