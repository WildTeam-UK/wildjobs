// Node 24+: node --env-file=.env.local scripts/reprocess-job-skills.mjs [--apply]
// Add --benefits for a benefits-only backfill. Dry run by default. Uses retained source evidence and the same skill rules as
// new imports, without AI calls. Updates only the selected attribute list;
// summaries, courses and the other attribute list are preserved.
import { registerHooks } from "node:module";
import { readFile, writeFile } from "node:fs/promises";
import { createClient } from "@supabase/supabase-js";

const libUrl = new URL("../lib/", import.meta.url).href;
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.startsWith(libUrl)) {
      if (specifier.endsWith(".json"))
        return { ...next(specifier, context), importAttributes: { type: "json" } };
      if (specifier.startsWith(".") && !/\.[a-z]+$/i.test(specifier)) return next(specifier + ".ts", context);
    }
    return next(specifier, context);
  },
});
const { groundedJobAttributes, jobSkillLimit, jobBenefitLimit } = await import("../lib/job-attributes.ts");
const apply = process.argv.includes("--apply");
const group = process.argv.includes("--benefits") ? "benefits" : "skills";
const field = group === "benefits" ? "benefit_slugs" : "skill_slugs";
const limit = group === "benefits" ? jobBenefitLimit : jobSkillLimit;
const label = group === "benefits" ? "Benefits" : "Skills";
const snapshotPath = process.argv.find((arg) => arg.startsWith("--snapshot="))?.slice(11);
const outputPath = process.argv.find((arg) => arg.startsWith("--output="))?.slice(9);
const snapshot = snapshotPath ? JSON.parse(await readFile(snapshotPath, "utf8")) : null;
if (snapshot && (snapshot.projectRef !== "lthhnqajchjqmrrsddhu" || apply))
  throw new Error("A WildJobs snapshot supports dry run / patch generation only.");
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
if (!snapshot && (!url || new URL(url).hostname !== "lthhnqajchjqmrrsddhu.supabase.co"))
  throw new Error("Expected the existing WildJobs Supabase project.");
if (!snapshot && !process.env.SUPABASE_SECRET_KEY?.startsWith("sb_secret_"))
  throw new Error("A server-only WildJobs secret key is required.");
const db = snapshot
  ? null
  : createClient(url, process.env.SUPABASE_SECRET_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
const check = ({ data, error }) => {
  if (error) throw error;
  return data;
};
const jobs = snapshot?.jobs ?? [];
for (let offset = 0; db; offset += 200) {
  const page = check(
    await db
      .from("directory_jobs")
      .select(
        "id,title,feed_hash,skill_slugs,benefit_slugs,primary_source_id,primary_external_id,posted_at,closes_at",
      )
      .eq("is_active", true)
      .is("merged_into", null)
      .order("id")
      .range(offset, offset + 199),
  );
  jobs.push(
    ...page.filter(
      (j) =>
        new Date(j.closes_at || new Date(new Date(j.posted_at).getTime() + 30 * 86400000)).getTime() >
        Date.now(),
    ),
  );
  if (page.length < 200) break;
}
const totals = {
  mode: apply ? "apply" : "dry-run",
  live: jobs.length,
  checked: 0,
  changed: 0,
  [`${group}Added`]: 0,
  [`beforeWith${label}`]: 0,
  [`afterWith${label}`]: 0,
  unavailable: 0,
  stale: 0,
};
const patches = [];
for (let offset = 0; offset < jobs.length; offset += 40) {
  const batch = jobs.slice(offset, offset + 40);
  const ids = batch.map((j) => j.id);
  const [evidence, sources] = snapshot
    ? [snapshot.evidence, snapshot.sources]
    : await Promise.all([
        db.from("directory_guide_evidence").select("job_id,feed_hash,source_text").in("job_id", ids),
        db
          .from("directory_source_jobs")
          .select("job_id,source_id,external_id,content_hash,payload")
          .in("job_id", ids)
          .eq("is_present", true),
      ]).then((results) => results.map(check));
  for (const job of batch) {
    const occurrence = sources.find(
      (s) =>
        s.job_id === job.id &&
        s.source_id === job.primary_source_id &&
        s.external_id === job.primary_external_id &&
        s.content_hash === job.feed_hash,
    );
    const saved = evidence.find((e) => e.job_id === job.id && e.feed_hash === job.feed_hash);
    const text = saved?.source_text || occurrence?.payload?.feed_text;
    if (job[field].length) totals[`beforeWith${label}`]++;
    if (!occurrence || !text) {
      totals.unavailable++;
      continue;
    }
    const oldEvidence = occurrence.payload.attribute_evidence || {};
    const recovered = groundedJobAttributes([], [], text);
    const skills = [...new Set([...job[field], ...recovered[field]])].slice(0, limit);
    totals.checked++;
    if (skills.length) totals[`afterWith${label}`]++;
    const added = skills.filter((slug) => !job[field].includes(slug));
    if (!added.length) continue;
    const patch = {
      p_job_id: job.id,
      p_feed_hash: job.feed_hash,
      p_fields: {
        [field]: skills,
        attribute_evidence: {
          ...oldEvidence,
          [group]: {
            ...oldEvidence[group],
            ...Object.fromEntries(added.map((slug) => [slug, recovered.attribute_evidence[group][slug]])),
          },
        },
      },
    };
    patches.push(patch);
    if (apply) {
      const result = check(await db.rpc("apply_directory_job", patch));
      // The existing RPC rejects changed hashes and moved canonical records.
      if (!result || result.id !== job.id) {
        totals.stale++;
        continue;
      }
    }
    totals.changed++;
    totals[`${group}Added`] += added.length;
  }
  console.log(JSON.stringify({ progress: Math.min(offset + 40, jobs.length), ...totals }));
}
if (outputPath) await writeFile(outputPath, JSON.stringify({ totals, patches }), { mode: 0o600 });
console.log(JSON.stringify({ complete: true, ...totals }));
