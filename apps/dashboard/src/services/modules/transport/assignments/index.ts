import {
  approveAssignment,
  assignTransport,
  bulkAssignTransport,
  deleteAssignment,
  endAssignment,
  fetchAssignmentPage,
  rejectAssignment,
} from "./assignments-service";

export const TransportAssignmentsService = {
  fetchAssignmentPage,
  assignTransport,
  bulkAssignTransport,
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
  RideState,
} from "./assignments-type";
