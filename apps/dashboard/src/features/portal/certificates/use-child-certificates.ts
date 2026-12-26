"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";

import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import {
  MY_CERTIFICATE_OPTIONS_RESOURCE,
  MY_CERTIFICATES_RESOURCE,
} from "@/services/modules/my-certificates/my-certificates-constant";
import { PARENT_PORTAL_QUERY_MODULE } from "@/services/modules/parent-portal/parent-portal-constant";

/** One child's certificates: the viewer's own requests, and what the school issued to the child. */
export function useChildCertificates(studentId: string) {
  return useQuery({
    queryKey: queryKeys.list(PARENT_PORTAL_QUERY_MODULE, MY_CERTIFICATES_RESOURCE, { studentId }),
    queryFn: () => Services.myCertificates.fetchMyCertificates(studentId),
  });
}

export function useCertificateOptions(studentId: string) {
  return useQuery({
    queryKey: queryKeys.list(PARENT_PORTAL_QUERY_MODULE, MY_CERTIFICATE_OPTIONS_RESOURCE, {
      studentId,
    }),
    queryFn: () => Services.myCertificates.fetchMyCertificateOptions(studentId),
  });
}

/** Reloads every child's list, after a change or a refusal that means somebody else made one. */
export function useInvalidateChildCertificates() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({
      queryKey: queryKeys.list(PARENT_PORTAL_QUERY_MODULE, MY_CERTIFICATES_RESOURCE),
    });
  };
}
