import {
  createLeavePolicy,
  fetchApproverRoles,
  fetchLeavePolicyPage,
  updateLeavePolicy,
} from "./leave-policies-service";

export const LeavePoliciesService = {
  fetchLeavePolicyPage,
  createLeavePolicy,
  updateLeavePolicy,
  fetchApproverRoles,
};
export type {
  ApproverRoleRecord,
  ChainStep,
  ChainStepFormValue,
  LeavePolicyInput,
  LeavePolicyPageQuery,
  LeavePolicyRecord,
} from "./leave-policies-type";
