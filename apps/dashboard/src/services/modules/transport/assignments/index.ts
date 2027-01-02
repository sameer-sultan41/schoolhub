import {
  approveAssignment,
  assignTransport,
  bulkAssignTransport,
  copyRiders,
  deleteAssignment,
  endAssignment,
  fetchAssignmentPage,
  fetchCopyRidersPreview,
  rejectAssignment,
} from "./assignments-service";

export const TransportAssignmentsService = {
  fetchAssignmentPage,
  assignTransport,
  bulkAssignTransport,
  fetchCopyRidersPreview,
  copyRiders,
  endAssignment,
  approveAssignment,
  rejectAssignment,
  deleteAssignment,
};
export type {
  AssignmentRecord,
  AssignmentsQuery,
  AssignmentStatus,
  AssignTransportInput,
  BulkAssignInput,
  BulkAssignOutcome,
  BulkAssignRefusal,
  BulkAssignResult,
  CopyRiderCheck,
  CopyRidersInput,
  CopyRidersPreview,
  CopyRidersQuery,
  RideState,
} from "./assignments-type";
