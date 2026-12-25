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

  it("an edit leaves an unchanged category and cover out, and sends a changed one", () => {
    const record = titleRecord({ cover_file_id: "file-1" });
    const values = recordToTitleFormValues(record);

    const unrelated = buildTitleUpdate({ ...values, edition: "3rd" }, record);
    expect(unrelated).toMatchObject({ edition: "3rd", publication_year: 2002 });
    expect(unrelated).not.toHaveProperty("book_category_id");
    expect(unrelated).not.toHaveProperty("cover_file_id");

    expect(
      buildTitleUpdate({ ...values, book_category_id: "", cover_file_id: "" }, record),
    ).toMatchObject({ book_category_id: null, cover_file_id: null });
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
