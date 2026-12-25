import { FICTION_ID, titleRecord } from "../../__tests__/library-fixtures";
import {
  availabilityToFlag,
  buildTitleInput,
  buildTitleUpdate,
  defaultTitleFormValues,
  recordToTitleFormValues,
} from "../titles-helper";
import { createTitleFormSchema } from "../titles.schema";

const schema = createTitleFormSchema({ required: "required", yearInvalid: "year" });

describe("titles helper", () => {
  it("maps the availability filter to the API's flag", () => {
    expect(availabilityToFlag("available")).toBe(true);
    expect(availabilityToFlag("none")).toBe(false);
    expect(availabilityToFlag("all")).toBeUndefined();
  });

  it("clears text with an empty string, and the year, category and cover with null", () => {
    const values = { ...defaultTitleFormValues(), title: " Aangan ", authors: "Khadija Mastoor" };

    expect(buildTitleInput(values)).toEqual({
      title: "Aangan",
      subtitle: "",
      authors: "Khadija Mastoor",
      isbn: "",
      publisher: "",
      edition: "",
      publication_year: null,
      language: "",
      book_category_id: null,
      cover_file_id: null,
      description: "",
    });
  });

  it("an edit sends only the changed fields", () => {
    const record = titleRecord({ cover_file_id: "file-1" });
    const values = recordToTitleFormValues(record);

    expect(buildTitleUpdate({ ...values, edition: "3rd" }, record)).toEqual({ edition: "3rd" });
    expect(buildTitleUpdate({ ...values, publication_year: "2003" }, record)).toEqual({
      publication_year: 2003,
    });
  });

  it("an edit clears text with an empty string, and the year, category and cover with null", () => {
    const record = titleRecord({ cover_file_id: "file-1" });
    const values = recordToTitleFormValues(record);

    expect(
      buildTitleUpdate(
        {
          ...values,
          subtitle: "",
          publication_year: "",
          book_category_id: "",
          cover_file_id: "",
        },
        record,
      ),
    ).toEqual({
      subtitle: "",
      publication_year: null,
      book_category_id: null,
      cover_file_id: null,
    });
  });

  it("an edit leaves out a value that only looks different", () => {
    const record = titleRecord({ subtitle: undefined, publication_year: null });
    const values = recordToTitleFormValues(record);

    expect(
      buildTitleUpdate({ ...values, title: ` ${values.title} `, publication_year: " " }, record),
    ).toEqual({});
  });

  it("reads a record's nulls as blanks", () => {
    const values = recordToTitleFormValues(
      titleRecord({ publication_year: null, book_category_id: null, isbn: undefined }),
    );

    expect(values).toMatchObject({ publication_year: "", book_category_id: "", isbn: "" });
    expect(recordToTitleFormValues(titleRecord()).book_category_id).toBe(FICTION_ID);
  });
});

describe("title form schema", () => {
  const valid = { ...defaultTitleFormValues(), title: "Aangan", authors: "Khadija Mastoor" };

  it.each(["", "2024"])("accepts the year %p", (publication_year) => {
    expect(schema.safeParse({ ...valid, publication_year }).success).toBe(true);
  });

  it.each(["20a4", "-5", "19.5"])("refuses the year %p", (publication_year) => {
    expect(schema.safeParse({ ...valid, publication_year }).success).toBe(false);
  });

  it("needs a title and an author", () => {
    const result = schema.safeParse({ ...valid, title: "  ", authors: "" });

    expect(result.error?.issues.map((issue) => issue.path[0])).toEqual(["title", "authors"]);
  });
});
