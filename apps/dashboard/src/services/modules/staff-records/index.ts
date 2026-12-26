import {
  fetchStaffDocuments,
  addStaffDocument,
  verifyStaffDocument,
  deleteStaffDocument,
  getStaffDocumentUrl,
  fetchStaffQualifications,
  addStaffQualification,
  updateStaffQualification,
  verifyStaffQualification,
  getStaffQualificationUrl,
} from "./staff-records-service";

export const StaffRecordsService = {
  fetchStaffDocuments,
  addStaffDocument,
  verifyStaffDocument,
  deleteStaffDocument,
  getStaffDocumentUrl,
  fetchStaffQualifications,
  addStaffQualification,
  updateStaffQualification,
  verifyStaffQualification,
  getStaffQualificationUrl,
};
export type {
  StaffDocumentInput,
  StaffDocumentRecord,
  StaffQualificationInput,
  StaffQualificationRecord,
  StaffRecordDecision,
  StaffRecordStatus,
} from "./staff-records-type";
