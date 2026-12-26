import { fetchAssignmentPage, returnAsset } from "./asset-assignments-service";

export const AssetAssignmentsService = { fetchAssignmentPage, returnAsset };
export type {
  AssetAssignmentQuery,
  AssetAssignmentRecord,
  AssetAssignmentStatus,
  AssetReturnCondition,
  AssetReturnInput,
} from "./asset-assignments-type";
