import { isAutomationRequestAuthorized } from "@/lib/admin/automation-auth";
import { runGuideAutomation } from "@/lib/guide-automation";
export const maxDuration = 300;
export async function POST(request: Request) {
  if (!isAutomationRequestAuthorized(request.headers.get("authorization"), process.env.AUTOMATION_SECRET))
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  try {
    return Response.json(await runGuideAutomation());
  } catch {
    return Response.json({ error: "Guide maintenance failed. See staff diagnostics." }, { status: 500 });
  }
}
