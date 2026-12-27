import {
  createDesignation,
  deleteDesignation,
  fetchDesignationPage,
  updateDesignation,
} from "./designations-service";

export const DesignationsService = {
  fetchDesignationPage,
  createDesignation,
  updateDesignation,
  deleteDesignation,
};
export type {
  DesignationInput,
  DesignationPageQuery,
  DesignationRecord,
} from "./designations-type";
