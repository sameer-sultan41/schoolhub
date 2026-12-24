import {
  closeCampaign,
  cloneCampaign,
  createCampaign,
  fetchCampaign,
  fetchCampaignPage,
  publishCampaign,
  updateCampaign,
} from "./campaigns-service";

export const AdmissionCampaignsService = {
  fetchCampaignPage,
  fetchCampaign,
  createCampaign,
  updateCampaign,
  publishCampaign,
  closeCampaign,
  cloneCampaign,
};
export type {
  AdmissionCampaignInput,
  AdmissionCampaignQuery,
  AdmissionCampaignRecord,
  AdmissionCampaignStatus,
  AdmissionCampaignUpdateInput,
  CloneCampaignInput,
} from "./campaigns-type";
