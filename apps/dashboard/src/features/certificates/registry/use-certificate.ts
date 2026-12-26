"use client";

import { skipToken, useQuery } from "@tanstack/react-query";

import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import { CERTIFICATE_REGISTRY_DETAIL_RESOURCE } from "@/services/modules/certificate-registry/certificate-registry-constant";
import { CERTIFICATES_QUERY_MODULE } from "@/services/modules/certificates/certificates-constant";

/** One certificate, read again each time it is opened. Not requested while `id` is null. */
export function useCertificate(id: string | null) {
  return useQuery({
    queryKey: queryKeys.detail(
      CERTIFICATES_QUERY_MODULE,
      CERTIFICATE_REGISTRY_DETAIL_RESOURCE,
      id ?? "none",
    ),
    queryFn: id === null ? skipToken : () => Services.certificateRegistry.fetchCertificate(id),
    refetchOnMount: "always",
  });
}
