import { isAutomationRequestAuthorized } from "@/lib/admin/automation-auth";
import {
  runGuideAutomation,
  previewCareerGuide,
  previewCareerResearch,
  replayCareerGuideExpansion,
  publishReviewedCareerGuide,
} from "@/lib/guide-automation";
export const maxDuration = 300;
export async function POST(request: Request) {
  if (!isAutomationRequestAuthorized(request.headers.get("authorization"), process.env.AUTOMATION_SECRET))
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const body = await request.json().catch(() => ({}));
    if (
      body.mode === "preview" ||
      body.mode === "replay-expansion" ||
      body.mode === "preview-research" ||
      body.mode === "publish-reviewed"
    ) {
      if (typeof body.slug !== "string" || !/^[a-z][a-z0-9-]{0,79}$/.test(body.slug))
        return Response.json({ error: "A known career slug is required." }, { status: 400 });
      const result =
        body.mode === "publish-reviewed"
          ? await publishReviewedCareerGuide(body.slug)
          : body.mode === "preview-research"
            ? await previewCareerResearch(body.slug)
            : body.mode === "preview"
              ? await previewCareerGuide(body.slug)
              : await replayCareerGuideExpansion(body.slug);
      return Response.json(result, {
        status: ["unknown_career", "unsupported_replay", "correction_not_ready"].includes(result.status)
          ? 400
          : 200,
        headers: { "Cache-Control": "no-store" },
      });
    }
    if (body.mode) return Response.json({ error: "Unknown guide operation." }, { status: 400 });
    return Response.json(await runGuideAutomation());
  } catch {
    return Response.json({ error: "Guide maintenance failed. See staff diagnostics." }, { status: 500 });
  }
}
