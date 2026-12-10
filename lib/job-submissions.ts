import "server-only";
import { createTrustedClient } from "./supabase/trusted";
import { sourceConfigSchema, sourceError, type SourcePreview } from "./source-config";
import { readSource } from "./source-reader";
import { submissionUrlKey } from "./job-submission-validation";
import type { JobUrlSubmission } from "./job-submission-database.types";
import type { Json } from "./supabase/database.types";
import { retryableImportError } from "./import-retry";

export async function checkNextJobSubmission(id?: number) {
  const db = createTrustedClient();
  const claim = await db.rpc("claim_job_url_submission", id ? { p_id: id } : {});
  if (claim.error) throw new Error("Submission queue could not be loaded.");
  if (!claim.data) return { checked: 0 };
  const submission = claim.data as unknown as JobUrlSubmission;
  let preview: SourcePreview | undefined;
  try {
    const sources = await db.from("directory_sources").select("*").is("removed_at", null);
    if (sources.error) throw new Error("Sources could not be loaded.");
    const existing = sources.data.find((source) => {
      try {
        return submissionUrlKey(source.feed_url) === submission.url_key;
      } catch {
        return false;
      }
    });
    const config = sourceConfigSchema.parse(
      existing?.configuration || { kind: "auto", organisation: submission.organisation },
    );
    // Public intake always checks the actual URL, never the administrator's manual advert shortcut.
    if (config.kind === "manual")
      throw new Error(
        "This source uses a manual advert. Review its public URL before accepting the submission.",
      );
    const result = await readSource(
      {
        url: existing?.feed_url || submission.url,
        name: existing?.name || submission.organisation,
        config,
      },
      {
        memory:
          submission.check_result &&
          typeof submission.check_result === "object" &&
          !Array.isArray(submission.check_result)
            ? submission.check_result.adaptive
            : undefined,
      },
    );
    preview = result.preview;
    if (!preview.complete && !preview.adaptive?.verified) {
      const continuing = (submission.check_attempts ?? 1) < 12 && !!preview.adaptive?.queue.length;
      const checkpoint = await db
        .from("job_url_submissions")
        .update({
          status: continuing ? "received" : "needs_review",
          check_result: preview as unknown as Json,
          issue: continuing
            ? "Recruitment discovery is continuing automatically."
            : "The recruitment page could not be verified after bounded checks.",
          next_check_at: new Date(Date.now() + 60000).toISOString(),
          lease_token: null,
          lease_until: null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", submission.id)
        .eq("lease_token", submission.lease_token!)
        .eq("status", "checking");
      if (checkpoint.error) throw new Error("The discovery checkpoint could not be saved.");
      return { checked: 1, ...(continuing ? { pending: 1 } : { held: 1 }) };
    }
    if (existing) {
      const check = await db.rpc("record_directory_source_check", {
        p_source_id: existing.id,
        p_revision: existing.configuration_revision,
        p_result: result.preview as unknown as Json,
      });
      if (check.error || !check.data)
        throw new Error("Source settings changed during the check. Retry using its current settings.");
    }
    const saved = await db.rpc("attach_job_url_submission", {
      p_id: submission.id,
      p_token: submission.lease_token!,
      p_preview: result.preview as unknown as Json,
      p_configuration: config as unknown as Json,
      ...(existing ? { p_source_id: existing.id } : {}),
    });
    if (saved.error || !saved.data) {
      console.warn("Submission handoff interrupted", {
        submissionId: submission.id,
        code: saved.error?.code ?? "stale-claim",
      });
      throw new Error("The source handoff was interrupted. It will retry automatically.");
    }
    // A complete public-source check is the normal handoff. The database checks
    // its revision again and preserves staff pauses. The existing minute-based
    // feed worker then imports and enriches jobs without a second approval gate.
    const accepted = await db.rpc("accept_checked_job_submission", {
      p_id: submission.id,
      p_source_id: saved.data,
      p_revision: existing?.configuration_revision || 1,
      p_checked_at: result.preview.checkedAt,
      p_new_source: !existing,
    });
    if (accepted.error || !accepted.data) {
      const attention = await db
        .from("job_url_submissions")
        .update({
          issue:
            "The source changed or was paused during checking. Review its current settings before enabling imports.",
        })
        .eq("id", submission.id)
        .eq("source_id", saved.data)
        .eq("status", "ready");
      if (attention.error) throw new Error("The source handoff could not be recorded.");
      return { checked: 1, held: 1 };
    }
    return { checked: 1, accepted: 1 };
  } catch (error) {
    const retry = retryableImportError(error);
    const saved = await db
      .from("job_url_submissions")
      .update({
        status: retry ? "received" : "needs_review",
        issue: sourceError(error).message,
        ...(preview ? { check_result: preview as unknown as Json } : {}),
        next_check_at: new Date(Date.now() + 15 * 60000).toISOString(),
        lease_token: null,
        lease_until: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", submission.id)
      .eq("lease_token", submission.lease_token!)
      .eq("status", "checking");
    if (saved.error) throw new Error("The submission check could not be saved.");
    return { checked: 1, ...(retry ? { pending: 1 } : { held: 1 }) };
  }
}
