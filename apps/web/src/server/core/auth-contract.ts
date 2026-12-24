import { z } from "zod";

export const ownerCredentials = z.strictObject({
  email: z.string().trim().max(254).pipe(z.email({ error: "Enter a valid email." })),
  password: z.string().min(1, "Enter your password.").max(1024, "Use at most 1024 characters."),
});
