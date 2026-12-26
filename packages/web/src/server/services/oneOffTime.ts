import * as z from "zod";

const OffsetTime = z
  .union([
    z.iso.datetime({ offset: true }),
    z.iso.datetime({ offset: true, precision: -1 }),
  ])
  .pipe(z.coerce.date());

export function parseOneOffTime(at: string): Date | undefined {
  return OffsetTime.safeParse(at.trim()).data;
}
