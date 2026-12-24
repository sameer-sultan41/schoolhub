import {
  convertEnquiryToLead,
  createEnquiry,
  fetchEnquiry,
  fetchEnquiryPage,
  mergeEnquiry,
  updateEnquiry,
} from "./enquiries-service";

export const EnquiriesService = {
  fetchEnquiryPage,
  fetchEnquiry,
  createEnquiry,
  updateEnquiry,
  convertEnquiryToLead,
  mergeEnquiry,
};
export type {
  ConvertEnquiryInput,
  EnquiryInput,
  EnquiryQuery,
  EnquiryRecord,
  EnquirySource,
  EnquiryStatus,
  EnquiryUpdateInput,
  MergeEnquiryInput,
} from "./enquiries-type";
