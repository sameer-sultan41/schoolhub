import {
  buildSupplierInput,
  buildSupplierUpdateInput,
  recordToSupplierFormValues,
} from "../suppliers-helper";
import { supplierFormSchema } from "../suppliers.schema";
import { supplierRecord } from "./suppliers-fixtures";

describe("suppliers-helper", () => {
  it("sends an edit's changed fields alone", () => {
    const initial = recordToSupplierFormValues(supplierRecord());
    const values = { ...initial, phone: "0300 7654321", tax_no: "" };

    expect(buildSupplierUpdateInput(values, initial)).toEqual({
      phone: "0300 7654321",
      tax_no: "",
    });
  });

  it("reads tags picked in another order as unchanged", () => {
    const initial = recordToSupplierFormValues(
      supplierRecord({ categories: ["books", "stationery"] }),
    );
    const values = { ...initial, categories: ["stationery" as const, "books" as const] };

    expect(buildSupplierUpdateInput(values, initial)).toEqual({});
  });

  it("reads a supplier stored without tags as one with none", () => {
    const values = recordToSupplierFormValues(supplierRecord({ categories: null }));

    expect(buildSupplierInput(values).categories).toEqual([]);
  });
});

describe("supplier form schema", () => {
  const values = recordToSupplierFormValues(supplierRecord());

  it.each([
    ["a blank name", { name: "  " }, "name", "required"],
    ["a name past the column", { name: "a".repeat(151) }, "name", "tooLong"],
    ["a malformed email", { email: "sales@" }, "email", "emailInvalid"],
  ])("refuses %s", (_case, change, field, message) => {
    const result = supplierFormSchema.safeParse({ ...values, ...change });

    expect(result.error?.issues.map((issue) => [issue.path[0], issue.message])).toEqual([
      [field, message],
    ]);
  });

  it("takes a name alone, at the column's full length", () => {
    const result = supplierFormSchema.safeParse({
      name: "a".repeat(150),
      contact_person: "",
      phone: "",
      email: "",
      address: "",
      tax_no: "",
      categories: [],
    });

    expect(result.success).toBe(true);
  });
});
