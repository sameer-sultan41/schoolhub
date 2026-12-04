import type { PlatformTemplate, TemplateOverrideRecord } from "@/services";

import { buildCatalogGroups, filterCatalogGroups } from "../template-catalog-row";

const template = (code: string, channel: PlatformTemplate["channel"]): PlatformTemplate => ({
  code,
  channel,
  subject: channel === "sms" ? null : "s",
  body: "b",
  variables: [],
  description: `${code} happened`,
});
const override = (
  code: string,
  channel: TemplateOverrideRecord["channel"],
  extra: Partial<TemplateOverrideRecord> = {},
): TemplateOverrideRecord => ({
  id: `${code}-${channel}`,
  code,
  name: "n",
  channel,
  locale: "en",
  subject: null,
  body: "o",
  variables: [],
  is_system: false,
  is_active: true,
  created_at: "2026-11-20T09:00:00Z",
  updated_at: "2026-11-20T09:00:00Z",
  ...extra,
});

describe("buildCatalogGroups", () => {
  it("joins on code and channel, groups by code, and ignores a non-en override", () => {
    const groups = buildCatalogGroups(
      [template("a.x", "email"), template("a.x", "sms"), template("b.y", "email")],
      [
        override("a.x", "sms"),
        override("b.y", "email", { is_active: false }),
        override("a.x", "email", { locale: "ur" }),
      ],
    );

    expect(groups.map((group) => group.code)).toEqual(["a.x", "b.y"]);
    expect(groups[0]?.rows.map((row) => [row.key, row.state])).toEqual([
      ["a.x:email", "default"],
      ["a.x:sms", "overridden"],
    ]);
    expect(groups[1]?.rows[0]?.state).toBe("inactive");
  });

  it("filters by channel and to overridden rows, dropping empty groups", () => {
    const groups = buildCatalogGroups(
      [template("a.x", "email"), template("b.y", "sms")],
      [override("b.y", "sms")],
    );

    expect(filterCatalogGroups(groups, { channel: "", overriddenOnly: true })).toHaveLength(1);
    expect(filterCatalogGroups(groups, { channel: "email", overriddenOnly: false })[0]?.code).toBe(
      "a.x",
    );
  });
});
