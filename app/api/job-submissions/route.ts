import { createHmac } from "node:crypto";
import { createTrustedClient } from "@/lib/supabase/trusted";
import {
  jobSubmissionSchema,
  submissionOriginAllowed,
  submissionUrlKey,
  type SubmissionResult,
  type SubmissionFields,
} from "@/lib/job-submission-validation";

export const maxDuration = 30;
export async function POST(request: Request) {
  const wantsJson = request.headers.get("accept")?.includes("application/json");
  function reply(body: SubmissionResult, status = 200) {
    if (wantsJson) return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
    return new Response(null, {
      status: 303,
      headers: {
        Location: `/for-employers?${body.ok ? "submitted=1" : "submissionError=1"}#submit`,
        "Cache-Control": "no-store",
      },
    });
  }
  if (!submissionOriginAllowed(request.headers.get("origin"), request.url, request.headers.get("host")))
    return reply({ message: "Please submit your link using the form on this website." }, 403);
  if (!request.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded"))
    return reply({ message: "Please use the submission form." }, 415);
  if (Number(request.headers.get("content-length") || 0) > 10000)
    return reply({ message: "The submission is too large." }, 413);
  const text = await request.text();
  if (text.length > 10000) return reply({ message: "The submission is too large." }, 413);
  const form = new URLSearchParams(text);
  if (form.get("website")) return reply({ ok: true });
  const parsed = jobSubmissionSchema.safeParse({
    url: form.get("url"),
    organisation: form.get("organisation"),
    email: form.get("email"),
    subscribe: form.get("subscribe") === "on",
  });
  if (!parsed.success) {
    const errors: SubmissionResult["errors"] = {};
    for (const issue of parsed.error.issues) {
      const field = issue.path[0] as SubmissionFields;
      if (["url", "organisation", "email"].includes(field)) errors[field] ??= issue.message;
    }
    return reply({ errors, message: "Please check the highlighted fields." }, 400);
  }
  try {
    const secret = process.env.AUTOMATION_SECRET;
    if (!secret) throw new Error("Submission protection is not configured");
    // Vercel overwrites this header. Ignore forwarded headers elsewhere.
    const address = process.env.VERCEL ? request.headers.get("x-vercel-forwarded-for") || "unknown" : "local";
    const rateKey = createHmac("sha256", secret)
      .update(`${new Date().toISOString().slice(0, 10)}:${address}`)
      .digest("hex");
    const value = parsed.data;
    const result = await createTrustedClient().rpc("receive_job_url_submission", {
      p_url: value.url,
      p_url_key: submissionUrlKey(value.url),
      p_organisation: value.organisation,
      p_email: value.email,
      p_rate_key: rateKey,
      p_subscribe: value.subscribe,
    });
    if (result.error?.code === "P0001")
      return reply({ message: "You have sent several links recently. Please try again in an hour." }, 429);
    if (result.error) throw new Error("Submission could not be saved");
    return reply({
      ok: true,
      message:
        "Thank you for helping conservation opportunities reach more people. We aim to have eligible jobs live within 72 hours. If there’s an issue, we’ll contact you.",
    });
  } catch {
    return reply({ message: "We couldn’t save your link just now. Please try again shortly." }, 503);
  }
}
