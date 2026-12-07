import { z } from "zod";

const target = z.object({
  url: z.string().url().max(2048),
  purpose: z.enum(["page", "job", "pdf"]),
  render: z.boolean().default(false),
  clicks: z.number().int().min(0).max(100).default(0),
  attempts: z.number().int().min(0).max(3).default(0),
  lastError: z.string().max(500).optional(),
});
const recipe = z.object({
  url: z.string().url().max(2048),
  render: z.boolean(),
  jobLinkSelector: z.string().max(300),
  nextSelector: z.string().max(300),
  kind: z.enum(["hub", "listing"]),
});
export const discoveryStateSchema = z.object({
  version: z.literal(1),
  root: z.string().url().max(2048),
  cycleStartedAt: z.string().datetime(),
  queue: z.array(target).max(1500),
  visited: z.array(z.string().max(2200)).max(2000),
  seenIds: z.array(z.string().max(2200)).max(1500),
  recipes: z.array(recipe).max(20),
  issues: z.array(z.object({ url: z.string().max(2048), reason: z.string().max(500) })).max(50),
  verified: z.boolean(),
  feedWindow: z.boolean().default(false),
  phase: z.enum(["discovering", "watching"]).default("discovering"),
  expectedCount: z.number().int().min(0).max(1500).default(0),
  excludedUrls: z.array(z.string().max(2048)).max(1500).default([]),
  seenUrls: z.array(z.string().max(2048)).max(1500).default([]),
});
export type DiscoveryState = z.infer<typeof discoveryStateSchema>;
export type DiscoveryTarget = z.infer<typeof target>;
export type DiscoveryRecipe = z.infer<typeof recipe>;
export type DiscoveryObservation = {
  url: string;
  title: string;
  blocks: { id: number; text: string; heading: boolean }[];
  links: { id: number; label: string; url: string; context: string; selector?: string }[];
  truncated: boolean;
  reportedCount?: number;
  interactive?: boolean;
  previousRecipe?: DiscoveryRecipe;
};
const fact = z.object({ value: z.string().max(500), evidence: z.string().max(600) });
export const discoveryPlanSchema = z.object({
  kind: z.enum(["advert", "listing", "hub", "empty", "non_job"]),
  evidence: z.string().max(600),
  jobs: z
    .array(
      z.object({
        title: z.string().min(3).max(180),
        startBlock: z.number().int().nonnegative(),
        endBlock: z.number().int().nonnegative(),
        advertEvidence: z.string().min(25).max(600),
        organisation: fact,
        location: fact,
        country: fact,
        salary: fact,
        closesAt: fact,
        postedAt: fact,
        engagement: z.enum(["Paid", "Volunteer", "Not specified"]),
        engagementEvidence: z.string().max(600),
        fee: fact,
      }),
    )
    .max(40),
  follow: z
    .array(z.object({ linkId: z.number().int().nonnegative(), purpose: z.enum(["page", "job", "pdf"]) }))
    .max(300),
  needsRendering: z.boolean(),
  jobLinkSelector: z.string().max(300),
  nextSelector: z.string().max(300),
});
export type DiscoveryPlan = z.infer<typeof discoveryPlanSchema>;
export type DiscoveryPlanner = (
  page: DiscoveryObservation,
  purpose: DiscoveryTarget["purpose"],
  organisation: string,
  deadline: number,
) => Promise<DiscoveryPlan>;
