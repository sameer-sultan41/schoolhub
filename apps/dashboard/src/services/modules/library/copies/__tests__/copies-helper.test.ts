import { copyRecord, MAIN_CAMPUS_ID, TITLE_ID } from "../../__tests__/library-fixtures";
import { COPY_STATUSES, MANUAL_COPY_STATUSES } from "../copies-constant";
import {
  buildCopyInput,
  buildCopyUpdate,
  defaultCopyFormValues,
  parseCopyStatus,
  recordToCopyFormValues,
} from "../copies-helper";
import { createCopyFormSchema } from "../copies.schema";

const MESSAGES = { required: "required", priceInvalid: "price" };

describe("copies helper", () => {
  it("never offers issued by hand, though a filter may ask for it", () => {
    expect(MANUAL_COPY_STATUSES).not.toContain("issued");
    expect(COPY_STATUSES).toContain("issued");
    expect(parseCopyStatus("issued")).toBe("issued");
    expect(parseCopyStatus("stolen")).toBeUndefined();
    expect(parseCopyStatus(null)).toBeUndefined();
  });

  it("a new copy leaves a blank accession number to the API and is shared by default", () => {
    const input = buildCopyInput(defaultCopyFormValues(), TITLE_ID);

    expect(input).toEqual({
      book_title_id: TITLE_ID,
      barcode: "",
      shelf_location: "",
      purchase_date: null,
      purchase_price: null,
      condition: "good",
      campus_id: null,
      status: "available",
    });
    expect(
      buildCopyInput({ ...defaultCopyFormValues(), accession_no: " A-9 " }, TITLE_ID),
    ).toMatchObject({ accession_no: "A-9" });
  });

  it("an edit sends only the changed fields, and keeps the price a string", () => {
    const record = copyRecord({ status: "issued" });
    const values = recordToCopyFormValues(record);

    expect(
      buildCopyUpdate({ ...values, shelf_location: "", purchase_price: "900.10" }, record),
    ).toEqual({ shelf_location: "", purchase_price: "900.10" });
    expect(
      buildCopyUpdate(
        { ...values, accession_no: "A-9", barcode: "", purchase_date: "", condition: "fair" },
        record,
      ),
    ).toEqual({ accession_no: "A-9", barcode: "", purchase_date: null, condition: "fair" });
  });

  it("an edit leaves out a value that only looks different", () => {
    const record = copyRecord({ purchase_price: "12.00" });
    const values = recordToCopyFormValues(record);

    expect(
      buildCopyUpdate({ ...values, purchase_price: "12", barcode: ` ${values.barcode} ` }, record),
    ).toEqual({});
  });

  it("an edit tells a price of zero from no price", () => {
    const free = copyRecord({ purchase_price: "0.00" });
    const unpriced = copyRecord({ purchase_price: null });
    const values = recordToCopyFormValues(free);

    expect(buildCopyUpdate({ ...values, purchase_price: "" }, free)).toEqual({
      purchase_price: null,
    });
    expect(buildCopyUpdate({ ...values, purchase_price: "0" }, unpriced)).toEqual({
      purchase_price: "0",
    });
  });

  it("an edit sends a changed campus and status", () => {
    const record = copyRecord({ campus_id: null, campus_name: null });
    const values = recordToCopyFormValues(record);

    expect(
      buildCopyUpdate({ ...values, campus_id: MAIN_CAMPUS_ID, status: "lost" }, record),
    ).toEqual({ campus_id: MAIN_CAMPUS_ID, status: "lost" });
  });
});

describe("copy form schema", () => {
  it("needs an accession number only on an edit", () => {
    const values = defaultCopyFormValues();

    expect(
      createCopyFormSchema(MESSAGES, { accessionRequired: false }).safeParse(values).success,
    ).toBe(true);
    expect(
      createCopyFormSchema(MESSAGES, { accessionRequired: true }).safeParse(values).success,
    ).toBe(false);
  });

  it.each([
    ["", true],
    ["1250.5", true],
    ["-1", false],
    ["12.345", false],
  ])("price %p is accepted: %p", (purchase_price, accepted) => {
    const schema = createCopyFormSchema(MESSAGES, { accessionRequired: false });

    expect(schema.safeParse({ ...defaultCopyFormValues(), purchase_price }).success).toBe(accepted);
  });
});
