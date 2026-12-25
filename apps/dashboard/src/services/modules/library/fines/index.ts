import {
  assessFine,
  fetchLibraryFinePage,
  fetchStaffFinePage,
  postFine,
  updateFineAmount,
  waiveFine,
} from "./library-fines-service";

export const LibraryFinesService = {
  fetchLibraryFinePage,
  fetchStaffFinePage,
  assessFine,
  updateFineAmount,
  waiveFine,
  postFine,
};
export type {
  AssessFineInput,
  LibraryFineRecord,
  LibraryFinesQuery,
  LibraryFineStatus,
  LibraryFineType,
  StaffLibraryFineRecord,
} from "./library-fines-type";
