import {
  attachApplicationDocument,
  fetchApplicationDocument,
  fetchApplicationDocumentDownload,
  fetchApplicationDocumentPage,
  rejectApplicationDocument,
  verifyApplicationDocument,
} from "./application-documents-service";

export const ApplicationDocumentsService = {
  fetchApplicationDocumentPage,
  fetchApplicationDocument,
  attachApplicationDocument,
  fetchApplicationDocumentDownload,
  verifyApplicationDocument,
  rejectApplicationDocument,
};
export type {
  AdmissionDocumentType,
  ApplicationDocumentQuery,
  ApplicationDocumentRecord,
  AttachDocumentInput,
  DocumentDownload,
  DocumentVerificationStatus,
  RejectDocumentInput,
} from "./application-documents-type";
