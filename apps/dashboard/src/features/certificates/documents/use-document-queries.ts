"use client";

import { skipToken, useQuery } from "@tanstack/react-query";

import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import { CERTIFICATE_DOCUMENT_DETAIL_RESOURCE } from "@/services/modules/certificate-documents/certificate-documents-constant";
import {
  CERTIFICATE_ACTIVE_TEMPLATES_RESOURCE,
  CERTIFICATE_TEMPLATE_DETAIL_RESOURCE,
  CERTIFICATES_QUERY_MODULE,
} from "@/services/modules/certificates/certificates-constant";

/** Every template a document can be prepared from. */
export function useActiveTemplates() {
  return useQuery({
    queryKey: queryKeys.list(CERTIFICATES_QUERY_MODULE, CERTIFICATE_ACTIVE_TEMPLATES_RESOURCE),
    queryFn: () => Services.certificates.fetchActiveTemplates(),
  });
}

/** One document in full, read again each time it is opened. Not requested while `id` is null. */
export function useDocument(id: string | null) {
  return useQuery({
    queryKey: queryKeys.detail(
      CERTIFICATES_QUERY_MODULE,
      CERTIFICATE_DOCUMENT_DETAIL_RESOURCE,
      id ?? "none",
    ),
    queryFn: id === null ? skipToken : () => Services.certificateDocuments.fetchDocument(id),
    refetchOnMount: "always",
  });
}

/** The version a document was prepared from, in use or not: its fields' labels. Not requested
 * until `templateId` is known. */
export function useDocumentTemplate(templateId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.detail(
      CERTIFICATES_QUERY_MODULE,
      CERTIFICATE_TEMPLATE_DETAIL_RESOURCE,
      templateId ?? "none",
    ),
    queryFn:
      templateId === undefined ? skipToken : () => Services.certificates.fetchTemplate(templateId),
  });
}
