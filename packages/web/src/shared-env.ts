/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import * as z from "zod";

export const sharedEnv = z
  .object({
    ORIGIN: z.string(),
  })
  .parse({
    ORIGIN: import.meta.env["VITE_ORIGIN"],
  });
