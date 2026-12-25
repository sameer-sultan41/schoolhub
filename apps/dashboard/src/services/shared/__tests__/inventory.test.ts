import type { ApiClient } from "@schoolhub/api-client";

import {
  changedFields,
  fetchWholeList,
  toInventoryQueryParams,
  WHOLE_LIST_MAX_PAGES,
} from "../inventory";

/** A client whose list has `totalPages` pages of one row each, the row named by its page. */
function pagedClient(totalPages: number) {
  const get = jest.fn((_path: string, options: { query: { page: number } }) =>
    Promise.resolve({
      data: [{ id: `row-${options.query.page}` }],
      meta: {
        pagination: {
          page: options.query.page,
          page_size: 100,
          total_count: totalPages,
          total_pages: totalPages,
        },
      },
    }),
  );
  return { client: { get } as unknown as ApiClient, get };
}

describe("fetchWholeList", () => {
  it("follows every page of a list and reports it whole", async () => {
    const { client, get } = pagedClient(3);

    const list = await fetchWholeList<{ id: string }>(client, "/asset-categories", "name");

    expect(list).toEqual({
      items: [{ id: "row-1" }, { id: "row-2" }, { id: "row-3" }],
      isTruncated: false,
    });
    expect(get).toHaveBeenLastCalledWith("/asset-categories", {
      query: { page: 3, page_size: 100, ordering: "name" },
    });
  });

  it("keeps the list's filters on every page", async () => {
    const { client, get } = pagedClient(2);

    await fetchWholeList(client, "/stock-items", "name", { status: "active" });

    expect(get.mock.calls.map(([, options]) => options.query)).toEqual([
      { status: "active", page: 1, page_size: 100, ordering: "name" },
      { status: "active", page: 2, page_size: 100, ordering: "name" },
    ]);
  });

  it("reads a list that ends exactly at the page cap as whole", async () => {
    const { client } = pagedClient(WHOLE_LIST_MAX_PAGES);

    const list = await fetchWholeList(client, "/asset-categories", "name");

    expect(list.items).toHaveLength(WHOLE_LIST_MAX_PAGES);
    expect(list.isTruncated).toBe(false);
  });

  it("stops at the page cap and says rows are missing", async () => {
    const { client } = pagedClient(WHOLE_LIST_MAX_PAGES + 1);

    const list = await fetchWholeList(client, "/asset-categories", "name");

    expect(list.items).toHaveLength(WHOLE_LIST_MAX_PAGES);
    expect(list.isTruncated).toBe(true);
  });
});

describe("toInventoryQueryParams", () => {
  it("leaves out blank and missing parameters", () => {
    expect(
      toInventoryQueryParams({ page: 1, search: "" }, { status: "active", tag: undefined }),
    ).toEqual({ page: 1, status: "active" });
  });
});

describe("changedFields", () => {
  it("keeps only what differs, a changed list whole and a cleared value as null", () => {
    expect(
      changedFields(
        { name: "Chairs", parent: null as string | null, tags: ["a", "b"], rate: "5.00" },
        { name: "Chairs", parent: "p1", tags: ["a"], rate: "5.00" },
      ),
    ).toEqual({ parent: null, tags: ["a", "b"] });
  });
});
