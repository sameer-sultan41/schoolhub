import type { PublicTenant } from "@/themes/types";

export const ADMISSIONS_MODULE = "module.admissions";

export function admissionsEnabled(_tenant: PublicTenant): boolean {
  return true;
}

export function isTrackingPath(_path: string): boolean {
  return false;
}

export function hostsAdmissionsForm(_page: {
  sections: { type: string; props: unknown }[];
}): boolean {
  return false;
}
