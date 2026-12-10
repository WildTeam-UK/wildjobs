import { PGlite } from "@electric-sql/pglite";
import { readFile, readdir } from "node:fs/promises";
import { expect, it } from "vitest";
import { jobBenefits, jobBenefitLimit } from "../lib/job-attributes";

it("retains all 15 recognised benefit categories while rejecting unknown and oversized lists", async () => {
  const db = new PGlite();
  try {
    await db.exec(
      "create table public.directory_jobs(benefit_slugs text[] not null default '{}' constraint directory_benefit_terms_valid check(cardinality(benefit_slugs)<=5));",
    );
    const directory = new URL("../supabase/migrations/", import.meta.url);
    const name = (await readdir(directory)).find((n) => n.endsWith("_improve_advertised_benefits.sql"));
    if (!name) throw new Error("Benefits migration not found");
    await db.exec(await readFile(new URL(name, directory), "utf8"));
    await db.query("insert into public.directory_jobs(benefit_slugs) values($1)", [
      jobBenefits.map((t) => t.slug),
    ]);
    expect(jobBenefits.length).toBe(jobBenefitLimit);
    await expect(
      db.query("insert into public.directory_jobs(benefit_slugs) values($1)", [["invented"]]),
    ).rejects.toThrow();
    await expect(
      db.query("insert into public.directory_jobs(benefit_slugs) values($1)", [
        Array(jobBenefitLimit + 1).fill("pension"),
      ]),
    ).rejects.toThrow();
  } finally {
    await db.close();
  }
}, 30000);
