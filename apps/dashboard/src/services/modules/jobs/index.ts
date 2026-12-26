import { fetchFileDownloadUrl, fetchJob } from "./jobs-service";

export const JobsService = {
  fetchJob,
  fetchFileDownloadUrl,
};

export type {
  BackgroundJobRecord,
  ExportJobResult,
  FinishedFileJob,
  ImportJobResult,
  ImportRowError,
  JobAccepted,
  JobStatus,
  StartedFileJob,
} from "./jobs-service";
