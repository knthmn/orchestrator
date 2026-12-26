import { Type } from "typebox";

const format =
  "an ISO date-time with Z or a UTC offset, such as 2027-03-14T17:00:00+11:00";

export const atParameter = Type.Optional(
  Type.String({ description: `A one-off time as ${format}.` }),
);
export const INVALID_AT = `at must be ${format}.`;
