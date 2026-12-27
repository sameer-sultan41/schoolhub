import type { ApiSchemas } from "@schoolhub/api-client";
import { fail, ok, type MockResponse } from "../envelope";
import type { MockModule } from "../router";

type HomeTile = ApiSchemas["Tile"];
type HomeTileReading = ApiSchemas["TileReading"];
type ReportAnswer = ApiSchemas["ReportAnswer"];

export interface HomeTileStub {
  tile: HomeTile;
  figures: HomeTileReading["figures"];
}

/** Mutable, so a spec can let a failing tile recover. */
export interface HomeTilesOptions {
  tiles: HomeTileStub[];
  /** Tiles whose figure answers 400, which the dashboard does not retry. */
  failing: Set<string>;
}

/** `/dashboards/home` and each tile's figure (`reporting_analytics/dashboards`). */
export function homeTilesModule({ tiles, failing }: HomeTilesOptions): MockModule {
  return (api) => {
    api.get("/dashboards/home", () => ok(tiles.map(({ tile }) => tile)));
    api.get("/dashboards/home/tiles/:key", (request) => {
      const key = request.params["key"] ?? "";
      const stub = tiles.find(({ tile }) => tile.key === key);
      if (!stub) return fail(404, "Not found.");
      if (failing.has(key)) return fail(400, "Bad request.");
      const reading: HomeTileReading = {
        key: stub.tile.key,
        as_of: "2026-12-26",
        figures: stub.figures,
      };
      return ok(reading);
    });
  };
}

/** An answer AI gave; `meta.ai_request_id` is what tells it from the fallback. */
export function reportAnswer(answer: ReportAnswer): MockResponse {
  return ok(answer, { meta: { ai_request_id: "ai-e2e", budget_warning: false } });
}

/** `POST /reports:query`: the replies in turn, the last repeated; `questions` gets each body. */
export function reportQuestionModule(replies: MockResponse[], questions: unknown[]): MockModule {
  return (api) => {
    // The router reads `:action` as a parameter, so the segment arrives as ":query".
    api.post("/reports:action", (request) => {
      if (request.params["action"] !== ":query") return fail(404, "Not found.");
      const reply = replies[Math.min(questions.length, replies.length - 1)];
      questions.push(request.json());
      return reply ?? fail(404, "Not found.");
    });
  };
}
