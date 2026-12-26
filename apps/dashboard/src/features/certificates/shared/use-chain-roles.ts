"use client";

import { useQuery } from "@tanstack/react-query";
import type { AuthenticatedUser } from "@schoolhub/types";

import {
  TEMPLATE_CREATE,
  TEMPLATE_UPDATE,
} from "@/features/certificates/templates/template-permissions";
import { SCHOOL_SETTINGS_UPDATE } from "@/features/school/school-permissions";
import { hasAnyPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import {
  CERTIFICATE_APPROVER_ROLES_RESOURCE,
  CERTIFICATES_QUERY_MODULE,
} from "@/services/modules/certificates/certificates-constant";

/** The keys that can save a chain, so the ones the API gives role names to (`CHAIN_EDITORS`). */
const CHAIN_EDITOR_KEYS = [TEMPLATE_CREATE, TEMPLATE_UPDATE, SCHOOL_SETTINGS_UPDATE];

/** The roles a certificate chain's step may name, as the chain editor's props. */
export function useChainRoles(currentUser: AuthenticatedUser | undefined) {
  const canRead = hasAnyPermission(currentUser, CHAIN_EDITOR_KEYS);
  const roles = useQuery({
    queryKey: queryKeys.list(CERTIFICATES_QUERY_MODULE, CERTIFICATE_APPROVER_ROLES_RESOURCE),
    queryFn: Services.certificates.fetchApproverRoles,
    enabled: canRead,
  });
  return {
    roles: roles.data ?? [],
    rolesUnavailable: roles.isError && !roles.data,
    rolesHidden: !canRead,
  };
}
