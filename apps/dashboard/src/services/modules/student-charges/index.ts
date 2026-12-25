import {
  invoiceStudentCharges,
  listStudentCharges,
  waiveStudentCharge,
} from "./student-charges-service";

export const StudentChargesService = {
  listStudentCharges,
  waiveStudentCharge,
  invoiceStudentCharges,
};
export type {
  InvoiceStudentChargesInput,
  StudentChargeRecord,
  StudentChargesQuery,
  StudentChargeStatus,
} from "./student-charges-type";
