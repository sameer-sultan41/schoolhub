import { campaignRecord } from "../../campaigns/__tests__/campaigns-fixtures";
import { parseAllowedActions, parseMissingItems } from "../applications-helper";

describe("parseAllowedActions", () => {
  it("maps the server's action names, keeping its order", () => {
    expect(parseAllowedActions(["submit", "review", "draft_decision", "withdraw"])).toEqual([
      "submit",
      "review",
      "draftDecision",
      "withdraw",
    ]);
    expect(parseAllowedActions(["reissue_token"])).toEqual(["reissueToken"]);
  });

  it("drops a name this client does not know and offers nothing for an empty list", () => {
    expect(parseAllowedActions(["archive", "withdraw"])).toEqual(["withdraw"]);
    expect(parseAllowedActions([])).toEqual([]);
  });
});

describe("parseMissingItems", () => {
  const { form_schema: schema } = campaignRecord({
    form_schema: {
      fields: [{ key: "previous_school", label: "Previous school", type: "text", required: true }],
    },
  });

  it("reads a fixed field, a campaign answer and a document from their entry shapes", () => {
    expect(
      parseMissingItems(
        ["guardian_phone", "form_data.previous_school", "documents.birth_certificate"],
        schema,
      ),
    ).toEqual([
      { kind: "field", key: "guardian_phone" },
      { kind: "answer", key: "previous_school", label: "Previous school" },
      { kind: "document", documentType: "birth_certificate" },
    ]);
  });

  it("falls back to a readable label when the campaign form cannot name the answer", () => {
    expect(parseMissingItems(["form_data.sibling_count"], undefined)).toEqual([
      { kind: "answer", key: "sibling_count", label: "Sibling count" },
    ]);
  });

  it("is empty when nothing is missing", () => {
    expect(parseMissingItems([], schema)).toEqual([]);
  });
});
