import {
  convertLead,
  createLead,
  fetchLead,
  fetchLeadPage,
  triggerLeadImport,
  updateLead,
} from "./leads-service";

export const LeadsService = {
  fetchLeadPage,
  fetchLead,
  createLead,
  updateLead,
  convertLead,
  triggerLeadImport,
};
export type {
  ConvertedApplication,
  ConvertLeadInput,
  LeadInput,
  LeadQuery,
  LeadRecord,
  LeadStage,
  LeadUpdateInput,
} from "./leads-type";
