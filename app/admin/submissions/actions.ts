"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdministrator } from "@/lib/auth/staff";
import { createTrustedClient } from "@/lib/supabase/trusted";
import { checkNextJobSubmission } from "@/lib/job-submissions";
import { syncNextSubmissionSubscription } from "@/lib/job-submission-brevo";
import { syncDirectory } from "@/lib/directory-sync";
import { invalidatePublicData } from "@/lib/public-data-cache";

export async function reviewSubmission(form: FormData) {
  const staff = await requireAdministrator();
  let message = "Submission updated.";
  let failed = false;
  try {
    const id = Number(form.get("id"));
    const action = String(form.get("action"));
    if (!Number.isSafeInteger(id) || id < 1 || !["approve", "retry", "decline"].includes(action))
      throw new Error("Choose a valid submission and action.");
    const result = await createTrustedClient().rpc("review_job_url_submission", {
      p_id: id,
      p_action: action,
      p_actor: staff.userId,
      p_reviewed: form.get("reviewed") === "on",
    });
    if (result.error) throw new Error(result.error.message);
    if (action === "retry") await checkNextJobSubmission(id);
    if (action === "approve") {
      invalidatePublicData();
      try {
        await syncDirectory(true, result.data);
      } catch {
        message = "Source approved. The scheduled importer will retry; check its current status in Sources.";
      }
    }
  } catch (error) {
    failed = true;
    message = error instanceof Error ? error.message : "Submission could not be updated.";
  }
  revalidatePath("/admin/submissions");
  revalidatePath("/admin/sources");
  redirect(`/admin/submissions?${failed ? "error" : "message"}=${encodeURIComponent(message.slice(0, 800))}`);
}

export async function processNextSubmission() {
  await requireAdministrator();
  let error = false;
  try {
    await Promise.all([checkNextJobSubmission(), syncNextSubmissionSubscription()]);
  } catch {
    error = true;
  }
  revalidatePath("/admin/submissions");
  revalidatePath("/admin/sources");
  redirect(
    `/admin/submissions?${error ? "error=The+next+submission+could+not+be+checked.+Please+retry." : "message=The+next+submission+has+been+checked."}`,
  );
}
