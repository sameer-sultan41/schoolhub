"use client";

import { useQuery } from "@tanstack/react-query";

import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import {
  CERTIFICATE_APPROVER_ROLES_RESOURCE,
  CERTIFICATE_MERGE_FIELDS_RESOURCE,
  CERTIFICATE_STARTERS_RESOURCE,
  CERTIFICATES_QUERY_MODULE,
} from "@/services/modules/certificates/certificates-constant";

/** The record fields a certificate may print, for every subject. */
export function useMergeFieldCatalogue(enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.list(CERTIFICATES_QUERY_MODULE, CERTIFICATE_MERGE_FIELDS_RESOURCE),
    queryFn: Services.certificates.fetchMergeFields,
    enabled,
  });
}

/** The roles a chain step may name; the API gives them only to someone who can save a chain. */
export function useCertificateApproverRoles(enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.list(CERTIFICATES_QUERY_MODULE, CERTIFICATE_APPROVER_ROLES_RESOURCE),
    queryFn: Services.certificates.fetchApproverRoles,
    enabled,
  });
}

/** The built-in templates a new one can start from. */
export function useTemplateStarters() {
  return useQuery({
    queryKey: queryKeys.list(CERTIFICATES_QUERY_MODULE, CERTIFICATE_STARTERS_RESOURCE),
    queryFn: Services.certificates.fetchStarters,
  });
}
