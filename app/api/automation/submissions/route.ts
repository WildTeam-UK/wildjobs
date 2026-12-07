import { isAutomationRequestAuthorized } from "@/lib/admin/automation-auth";
import { checkNextJobSubmission } from "@/lib/job-submissions";
import { syncNextSubmissionSubscription } from "@/lib/job-submission-brevo";
import { createTrustedClient } from "@/lib/supabase/trusted";

export const maxDuration = 300;
export async function POST(request: Request) {
  if (!isAutomationRequestAuthorized(request.headers.get("authorization"), process.env.AUTOMATION_SECRET))
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const [checks, subscriptions] = await Promise.all([
      checkNextJobSubmission(),
      syncNextSubmissionSubscription(),
    ]);
    const retention = await createTrustedClient().rpc("retain_job_url_submissions");
    if (retention.error) throw new Error("Retention failed");
    return Response.json({ ...checks, ...subscriptions });
  } catch {
    return Response.json(
      { error: "Submission processing failed. See the administrator inbox for details." },
      { status: 500 },
    );
  }
}
