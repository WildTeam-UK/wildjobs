import { z } from "zod";
import { isAutomationRequestAuthorized } from "@/lib/admin/automation-auth";
import { createTrustedClient } from "@/lib/supabase/trusted";
import { readSource } from "@/lib/source-reader";
import { sourceConfigSchema, sourceError } from "@/lib/source-config";

export const maxDuration = 300;
const requestSchema = z
  .object({
    sourceId: z.number().int().positive().optional(),
    url: z.string().url().max(2048).optional(),
    organisation: z.string().trim().max(160).default(""),
    adaptive: z.boolean().default(false),
    memory: z.unknown().optional(),
  })
  .refine((v) => !!v.sourceId !== !!v.url, { message: "Supply one source ID or public URL." });

// Authenticated, read-only diagnostic surface for the real production reader.
// It cannot change source settings, bypass staff pauses or publish a job.
export async function POST(request: Request) {
  if (!isAutomationRequestAuthorized(request.headers.get("authorization"), process.env.AUTOMATION_SECRET))
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  try {
    if (Number(request.headers.get("content-length") || 0) > 1000000)
      return Response.json({ error: "Request too large" }, { status: 413 });
    const body = requestSchema.parse(await request.json());
    let input = {
      url: body.url!,
      name: body.organisation,
      config: sourceConfigSchema.parse({ organisation: body.organisation }),
    };
    if (body.sourceId) {
      const source = await createTrustedClient()
        .from("directory_sources")
        .select("feed_url,name,configuration")
        .eq("id", body.sourceId)
        .is("removed_at", null)
        .single();
      if (source.error) return Response.json({ error: "Source not found" }, { status: 404 });
      input = {
        url: source.data.feed_url,
        name: source.data.name,
        config: sourceConfigSchema.parse(source.data.configuration),
      };
    }
    if (body.adaptive) {
      const { discoverRecruitment } = await import("@/lib/source-discovery");
      return Response.json(await discoverRecruitment(input, { memory: body.memory }));
    }
    return Response.json(await readSource(input, { memory: body.memory }));
  } catch (error) {
    return Response.json({ error: sourceError(error) }, { status: 422 });
  }
}
