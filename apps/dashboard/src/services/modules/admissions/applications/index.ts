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
  ApplicationInput,
  ApplicationQuery,
  ApplicationRecord,
  ApplicationStatus,
  ApplicationUpdateInput,
  IssuedToken,
  ReviewApplicationInput,
  SubmittedApplication,
  WithdrawApplicationInput,
} from "./applications-type";
