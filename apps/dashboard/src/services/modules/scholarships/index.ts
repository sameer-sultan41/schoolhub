import {
  approveScholarship,
  createScholarship,
  listScholarships,
  rejectScholarship,
  updateScholarship,
} from "./scholarships-service";

export const ScholarshipsService = {
  listScholarships,
  createScholarship,
  updateScholarship,
  approveScholarship,
  rejectScholarship,
};
export type {
  ScholarshipCoverage,
  ScholarshipInput,
  ScholarshipMove,
  ScholarshipRecord,
  ScholarshipsQuery,
  ScholarshipStatus,
  ScholarshipType,
} from "./scholarships-type";
