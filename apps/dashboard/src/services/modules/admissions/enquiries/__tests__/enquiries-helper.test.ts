import {
  buildEnquiryInput,
  defaultEnquiryCaptureValues,
  isEnquiryOpen,
  toEnquiryQueryParams,
} from "../enquiries-helper";
import {
  createCloseEnquirySchema,
  createConvertEnquirySchema,
  ENQUIRY_FORM_MESSAGE_KEYS,
  enquiryCaptureSchema,
} from "../enquiries.schema";

describe("enquiries-helper", () => {
  it("sends the filters the API names, and drops the blank ones", () => {
    expect(
      toEnquiryQueryParams({ page: 2, status: "new", source: "walk_in", campaignId: "c-1" }),
    ).toEqual({ page: 2, status: "new", source: "walk_in", admission_campaign_id: "c-1" });
    expect(toEnquiryQueryParams({ status: undefined, handledBy: "" })).toEqual({});
  });

  it("treats new and contacted as open, and a missing status as new", () => {
    expect(isEnquiryOpen({ status: "new" })).toBe(true);
    expect(isEnquiryOpen({ status: "contacted" })).toBe(true);
    expect(isEnquiryOpen({ status: undefined })).toBe(true);
    expect(isEnquiryOpen({ status: "converted" })).toBe(false);
    expect(isEnquiryOpen({ status: "closed" })).toBe(false);
  });

  it("sends the trimmed optional fields only when filled", () => {
    expect(
      buildEnquiryInput({
        ...defaultEnquiryCaptureValues(),
        enquirer_name: "  Sara Khan ",
        phone: " 0300 1234567 ",
        email: " sara@example.com ",
        child_name: " Ali ",
        class_id: "class-1",
        source: "phone",
        message: " Call after five ",
      }),
    ).toEqual({
      enquirer_name: "Sara Khan",
      phone: "0300 1234567",
      email: "sara@example.com",
      child_name: "Ali",
      class_id: "class-1",
      source: "phone",
      message: "Call after five",
    });
  });
});

describe("enquiries.schema", () => {
  const valid = { ...defaultEnquiryCaptureValues(), enquirer_name: "Sara", phone: "0300" };

  it("refuses a malformed email, and accepts a blank one", () => {
    expect(enquiryCaptureSchema.safeParse({ ...valid, email: "not-an-email" }).success).toBe(false);
    expect(enquiryCaptureSchema.safeParse(valid).success).toBe(true);
  });

  it("asks for the child's name only when the enquiry has none", () => {
    const needsName = createConvertEnquirySchema(ENQUIRY_FORM_MESSAGE_KEYS, true);
    const hasName = createConvertEnquirySchema(ENQUIRY_FORM_MESSAGE_KEYS, false);
    expect(needsName.safeParse({ student_name: " " }).success).toBe(false);
    expect(hasName.safeParse({ student_name: "" }).success).toBe(true);
  });

  it("closes only with a reason", () => {
    const schema = createCloseEnquirySchema(ENQUIRY_FORM_MESSAGE_KEYS);
    expect(schema.safeParse({ closed_reason: "" }).success).toBe(false);
    expect(schema.safeParse({ closed_reason: "Moved away" }).success).toBe(true);
  });
});
