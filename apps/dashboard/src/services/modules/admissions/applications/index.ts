import {
  createApplication,
  fetchApplication,
  fetchApplicationPage,
  reissueApplicationToken,
  reviewApplication,
  submitApplication,
  updateApplication,
  withdrawApplication,
} from "./applications-service";

export const ApplicationsService = {
  fetchApplicationPage,
  fetchApplication,
  createApplication,
  updateApplication,
  submitApplication,
  reviewApplication,
  withdrawApplication,
  reissueApplicationToken,
};
export type {
  ApplicationChannel,
  ApplicationDetailRecord,
  ApplicationInput,
  ApplicationQuery,
  ApplicationRecord,
  ApplicationStatus,
  ApplicationUpdateInput,
  IssuedToken,
  ReviewApplicationInput,
  SubmitApplicationInput,
  SubmittedApplication,
  WithdrawApplicationInput,
} from "./applications-type";
