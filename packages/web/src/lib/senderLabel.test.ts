import { expect, it } from "vite-plus/test";

import { senderLabel } from "./senderLabel";

it.each(["", "  ", " ANN@example.com "])("shows email alone for %j", (name) => {
  expect(senderLabel({ name, email: "ann@example.com" })).toBe(
    "ann@example.com",
  );
});

it("distinguishes people with the same name", () => {
  expect(
    ["one@example.com", "two@example.com"].map((email) =>
      senderLabel({ name: " Ann ", email }),
    ),
  ).toEqual(["Ann (one@example.com)", "Ann (two@example.com)"]);
});
