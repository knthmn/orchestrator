import { describe, expect, it } from "vite-plus/test";

import { pageNumbers } from "./DataTable";
import {
  clampPage,
  listSearchSchema,
  nextListSort,
  readListSort,
  writeListSort,
} from "./listSearch";
import { slugFromName } from "./TextField";

describe("list search", () => {
  const schema = listSearchSchema(["name", "lastRun"]);

  it("reads sort, direction and page from the URL and drops invalid values", () => {
    expect(schema.parse({ sort: "lastRun", dir: "desc", page: "3" })).toEqual({
      sort: "lastRun",
      dir: "desc",
      page: 3,
    });
    expect(schema.parse({ sort: "cpu", dir: "up", page: "-1" })).toEqual({
      sort: undefined,
      dir: undefined,
      page: undefined,
    });
  });

  it("round-trips a sort through the URL", () => {
    const sort = readListSort<"name" | "lastRun">({ sort: "name" });
    expect(sort).toEqual({ key: "name", direction: "asc" });
    expect(writeListSort(sort)).toEqual({ sort: "name", dir: "asc" });
    expect(writeListSort(undefined)).toEqual({
      sort: undefined,
      dir: undefined,
    });
  });

  it("toggles the direction on the same column and starts ascending on another", () => {
    expect(nextListSort({ key: "name", direction: "asc" }, "name")).toEqual({
      key: "name",
      direction: "desc",
    });
    expect(nextListSort({ key: "name", direction: "desc" }, "lastRun")).toEqual(
      {
        key: "lastRun",
        direction: "asc",
      },
    );
  });

  it("keeps the page inside the pages that exist", () => {
    expect(clampPage(undefined, 28, 10)).toBe(1);
    expect(clampPage(9, 28, 10)).toBe(3);
    expect(clampPage(2, 0, 10)).toBe(1);
  });

  it("shows every page number for a few pages and gaps for many", () => {
    expect(pageNumbers(2, 4)).toEqual([1, 2, 3, 4]);
    expect(pageNumbers(6, 12)).toEqual([1, "gap", 5, 6, 7, "gap", 12]);
    expect(pageNumbers(1, 12)).toEqual([1, 2, "gap", 12]);
  });
});

describe("slugFromName", () => {
  it("follows the name while the slug was derived from it", () => {
    expect(slugFromName("Mobile App", "Mobile", "mobile")).toBe("mobile-app");
  });

  it("keeps a slug the user edited", () => {
    expect(slugFromName("Mobile App", "Mobile", "phone")).toBe("phone");
  });
});
