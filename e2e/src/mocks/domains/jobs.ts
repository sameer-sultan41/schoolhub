import { fail, ok } from "../envelope";
import type { MockModule } from "../router";

export interface JobStub {
  status: "queued" | "running" | "succeeded" | "failed";
  progress?: number;
  result?: Record<string, unknown> | null;
  error?: string | null;
}

export interface FileDownloadStub {
  id: string;
  downloadUrl: string;
}

export interface JobsOptions {
  /** Each job's poll sequence — one entry consumed per `GET /jobs/{id}`, the last
   * entry repeating once exhausted, so a spec can simulate "queued, then running,
   * then succeeded" with exactly the polls it wants to assert on. */
  jobs?: Record<string, JobStub[]>;
  files?: FileDownloadStub[];
  /** The module's own route for its jobs' files (`student-exports` serves
   * `POST /student-exports/{job}:download`). The files are then a 404 on `/files`, as a
   * module-gated file is on the server. */
  downloadRoute?: string;
}

function toJobRecord(id: string, stub: JobStub) {
  return {
    id,
    job_type: "test.job",
    status: stub.status,
    progress: stub.progress ?? 0,
    result: stub.result ?? null,
    error: stub.error ?? null,
    created_at: new Date().toISOString(),
    started_at: stub.status === "queued" ? null : new Date().toISOString(),
  };
}

/** `GET /jobs/{id}`, and `POST /files/{id}:download` or `downloadRoute` — core platform infra
 * (`core.jobs`, `core.files`), reusable by any module's background-job flow. Mirrors
 * `staffModule`'s shape. */
export function jobsModule(options: JobsOptions = {}): MockModule {
  return (api) => {
    const jobs = options.jobs ?? {};
    const files = options.files ?? [];
    const pollCounts: Record<string, number> = {};

    api.get("/jobs/:jobId", (request) => {
      const jobId = request.params["jobId"] ?? "";
      const sequence = jobs[jobId];
      if (!sequence || sequence.length === 0) return fail(404, "Job not found.");
      const index = pollCounts[jobId] ?? 0;
      const stub = sequence[Math.min(index, sequence.length - 1)] as JobStub;
      pollCounts[jobId] = index + 1;
      return ok(toJobRecord(jobId, stub));
    });

    // `POST /files/{id}:download` and `POST /files/{id}:confirm` are both colon-actions
    // on the same path — same split as staffModule's `/staff/{id}:exit` handling. Both
    // live in this one handler because `router.ts` has no fallthrough between modules: a
    // second handler registered on this path by a different module would shadow this
    // one entirely rather than share it, so every `/files/:fileAction` action this app
    // can send belongs in whichever module already owns the path — this one.
    api.post("/files/:fileAction", (request) => {
      const [fileId, action] = (request.params["fileAction"] ?? "").split(":");
      if (action === "confirm") return ok({ id: fileId });
      const file = files.find((candidate) => candidate.id === fileId);
      if (action !== "download" || !file || options.downloadRoute) return fail(404, "Not found.");
      return ok({ download_url: file.downloadUrl });
    });

    if (options.downloadRoute) {
      api.post(`/${options.downloadRoute}/:jobAction`, (request) => {
        const [jobId = "", action] = (request.params["jobAction"] ?? "").split(":");
        const fileId = jobs[jobId]?.at(-1)?.result?.["result_file_id"];
        const file = files.find((candidate) => candidate.id === fileId);
        if (action !== "download" || !file) return fail(404, "Not found.");
        return ok({ download_url: file.downloadUrl });
      });
    }
  };
}
