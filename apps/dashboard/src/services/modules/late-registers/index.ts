import {
  cancelLateRegister,
  decideLateRegister,
  fetchLateRegister,
  fetchLateRegisterPage,
  sendLateRegister,
} from "./late-registers-service";

export const LateRegistersService = {
  sendLateRegister,
  fetchLateRegisterPage,
  fetchLateRegister,
  decideLateRegister,
  cancelLateRegister,
};
export type {
  LateRegisterDetail,
  LateRegisterPageQuery,
  LateRegisterRecord,
  SendLateRegisterInput,
} from "./late-registers-type";
