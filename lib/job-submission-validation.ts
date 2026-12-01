import { z } from "zod";
import { applicationUrl, canonicalUrl } from "./directory-url";

export const jobSubmissionSchema = z.object({
  url: z
    .string()
    .trim()
    .min(1, "Enter a public job, recruitment page or feed URL.")
    .max(2048)
    .transform((value, ctx) => {
      try {
        return applicationUrl(value).toString();
      } catch {
        ctx.addIssue({
          code: "custom",
          message: "Enter a public HTTP or HTTPS URL without passwords or private addresses.",
        });
        return z.NEVER;
      }
    }),
  organisation: z.string().trim().min(2, "Enter the organisation name.").max(160),
  email: z.string().trim().toLowerCase().pipe(z.email("Enter a valid contact email address.").max(254)),
  subscribe: z.boolean(),
});
export type SubmissionFields = "url" | "organisation" | "email";
export type SubmissionResult = {
  ok?: boolean;
  message?: string;
  errors?: Partial<Record<SubmissionFields, string>>;
};
export function submissionUrlKey(url: string) {
  return canonicalUrl(url);
}
export function submissionOriginAllowed(
  origin: string | null,
  requestUrl: string,
  requestHost?: string | null,
) {
  if (!origin) return false;
  try {
    const submitted = new URL(origin);
    const target = new URL(requestUrl);
    return (
      submitted.origin === target.origin ||
      (submitted.host === requestHost && submitted.protocol === target.protocol)
    );
  } catch {
    return false;
  }
}
