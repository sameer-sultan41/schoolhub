import { verifyCertificate } from "./certificate-verification-service";

export const CertificateVerificationService = { verifyCertificate };
export type {
  CertificateVerificationOutcome,
  PublicCertificate,
  PublicCertificateStatus,
} from "./certificate-verification-type";
