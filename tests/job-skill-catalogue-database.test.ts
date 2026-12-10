import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";
import { jobSkills, jobSkillLimit } from "../lib/job-attributes";

it("accepts the expanded catalogue and ten grounded skills but rejects unknown or oversized lists", async () => {
  const db = new PGlite();
  try {
    await db.exec(
      "create table public.directory_jobs(skill_slugs text[] not null default '{}' constraint directory_skill_terms_valid check(cardinality(skill_slugs)<=6));",
    );
    await db.exec(
      await readFile(
        new URL("../supabase/migrations/20261210132411_improve_grounded_job_skills.sql", import.meta.url),
        "utf8",
      ),
    );
    for (const term of jobSkills) {
      await db.query("insert into public.directory_jobs(skill_slugs) values($1)", [[term.slug]]);
    }
    await db.query("insert into public.directory_jobs(skill_slugs) values($1)", [
      jobSkills.slice(0, jobSkillLimit).map((t) => t.slug),
    ]);
    await expect(
      db.query("insert into public.directory_jobs(skill_slugs) values($1)", [["invented"]]),
    ).rejects.toThrow();
    await expect(
      db.query("insert into public.directory_jobs(skill_slugs) values($1)", [
        jobSkills.slice(0, jobSkillLimit + 1).map((t) => t.slug),
      ]),
    ).rejects.toThrow();
  } finally {
    await db.close();
  }
}, 30000);
