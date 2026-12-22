import { customType } from "drizzle-orm/pg-core";

export const utf8 = customType<{ data: string; driverData: Buffer }>({
  dataType: () => "bytea",
  toDriver: (value) => Buffer.from(value, "utf8"),
  fromDriver: (value) => value.toString("utf8"),
});
