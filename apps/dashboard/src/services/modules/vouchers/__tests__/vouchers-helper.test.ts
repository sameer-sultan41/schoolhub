import {
  canVoidVoucher,
  voucherProviderFilter,
  voucherRunResult,
  voucherStatusFilter,
} from "../vouchers-helper";
import {
  createIssueVoucherFormSchema,
  createIssueVoucherRunFormSchema,
  defaultIssueVoucherRunFormValues,
} from "../vouchers.schema";

describe("canVoidVoucher", () => {
  it.each([
    ["issued", true],
    ["paid", false],
    ["void", false],
    ["expired", false],
  ] as const)("a %s voucher: %s", (status, expected) => {
    expect(canVoidVoucher({ status })).toBe(expected);
  });
});

describe("voucher filters", () => {
  it("reads a URL value as the API's, or nothing for all and for a stranger", () => {
    expect(voucherStatusFilter("paid")).toBe("paid");
    expect(voucherStatusFilter("all")).toBeUndefined();
    expect(voucherStatusFilter("lost")).toBeUndefined();
    expect(voucherProviderFilter("jazzcash")).toBe("jazzcash");
    expect(voucherProviderFilter("all")).toBeUndefined();
  });
});

describe("issue voucher form schema", () => {
  const schema = createIssueVoucherFormSchema({ required: "required", validity: "validity" });

  it.each(["", "1", "30", "365"])("takes %j days", (days) => {
    expect(schema.safeParse({ provider: "bank_branch", validity_days: days }).success).toBe(true);
  });

  it.each(["0", "366", "1.5", "abc", "-3"])("refuses %j days with the validity message", (days) => {
    const result = schema.safeParse({ provider: "bank_branch", validity_days: days });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe("validity");
  });

  it("refuses a provider the API does not know", () => {
    expect(schema.safeParse({ provider: "paypal", validity_days: "" }).success).toBe(false);
  });
});

describe("voucherRunResult", () => {
  it("reads a job's counts, and nothing from a job that recorded none", () => {
    expect(voucherRunResult(null)).toBeNull();
    expect(voucherRunResult({ issued: 2, skipped: "x" })).toEqual({
      issued: 2,
      reprinted: 0,
      skipped: 0,
      skippedInvoices: [],
    });
  });
});

describe("print vouchers form schema", () => {
  const schema = createIssueVoucherRunFormSchema({ required: "required", validity: "validity" });

  it("requires the session and the period, and keeps the period's exact text", () => {
    const refused = schema.safeParse(defaultIssueVoucherRunFormValues());
    expect(refused.error?.issues.map(({ path }) => path[0])).toEqual([
      "academic_session_id",
      "period_label",
    ]);

    const label = " Museum trip ";
    const values = {
      ...defaultIssueVoucherRunFormValues(),
      academic_session_id: "s1",
      period_label: label,
    };
    expect(schema.parse(values).period_label).toBe(label);
  });
});
