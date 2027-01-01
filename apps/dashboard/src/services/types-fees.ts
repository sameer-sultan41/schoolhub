/**
 * Fees type re-exports, behind `@/services` (re-exported by `./index`). Split from `./types` so
 * both stay under the 400-line cap.
 */

export type {
  InvoiceStudentChargesInput,
  StudentChargeRecord,
  StudentChargesQuery,
  StudentChargeStatus,
} from "./modules/student-charges";
export type { ScholarshipMove } from "./modules/scholarships";
