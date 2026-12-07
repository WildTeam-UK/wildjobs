import { it, expect } from "vitest";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { readSource } from "../lib/source-reader";
import type { SourceInput } from "../lib/source-config";

// Opt-in real transport audit. Contains no credentials or submitter details.
it.skipIf(!process.env.WILDJOBS_AUDIT_INPUT)(
  "audits the explicitly supplied public recruitment sources",
  async () => {
    const input = JSON.parse(await readFile(process.env.WILDJOBS_AUDIT_INPUT!, "utf8")) as (SourceInput & {
      id: number;
    })[];
    const output = process.env.WILDJOBS_AUDIT_OUTPUT!;
    expect(input.length).toBeGreaterThan(0);
    await mkdir(output, { recursive: true });
    const results: unknown[] = [];
    for (let offset = 0; offset < input.length; offset += 4) {
      const batch = await Promise.all(
        input.slice(offset, offset + 4).map(async (source) => {
          const started = Date.now();
          try {
            const run = async (memory?: unknown) =>
              process.env.WILDJOBS_AUDIT_FORCE_DISCOVERY === "1"
                ? (await import("../lib/source-discovery")).discoverRecruitment(source, { memory })
                : readSource(source, { adaptive: process.env.WILDJOBS_AUDIT_ADAPTIVE === "1", memory });
            let read = await run();
            const items = new Map(read.items.map((item) => [item.feed_id, item]));
            for (
              let pass = 0;
              pass < 10 && !read.preview.complete && read.preview.adaptive?.queue.length;
              pass++
            ) {
              await writeFile(join(output, `${source.id}.progress.json`), JSON.stringify(read, null, 2));
              read = await run(read.preview.adaptive);
              for (const item of read.items) items.set(item.feed_id, item);
            }
            read.items = [...items.values()];
            await writeFile(join(output, `${source.id}.json`), JSON.stringify(read, null, 2));
            return {
              id: source.id,
              name: source.name,
              url: source.url,
              status: read.preview.complete ? "complete" : "partial",
              count: read.items.length,
              reader: read.preview.kind,
              seconds: Math.round((Date.now() - started) / 1000),
            };
          } catch (error) {
            return {
              id: source.id,
              name: source.name,
              url: source.url,
              status: "failed",
              reason: error instanceof Error ? error.message : String(error),
              seconds: Math.round((Date.now() - started) / 1000),
            };
          }
        }),
      );
      results.push(...batch);
      await writeFile(join(output, "results.json"), JSON.stringify(results, null, 2));
      console.log(JSON.stringify({ completed: results.length, total: input.length, batch }));
    }
  },
  3600000,
);
