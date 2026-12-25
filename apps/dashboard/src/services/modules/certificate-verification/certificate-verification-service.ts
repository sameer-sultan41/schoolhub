import { publicApiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";

import type { PublicCertificate } from "./certificate-verification-type";

/** No cookie is sent: a signed-in reader gets the same answer as anyone else (ADR-0050). */
export async function verifyCertificate(code: string): Promise<PublicCertificate> {
  const { data } = await publicApiClient.get<PublicCertificate>(
    endpoints.certificateVerification.verify,
    { query: { code }, credentials: "omit", cache: "no-store" },
  );
  return data;
}
