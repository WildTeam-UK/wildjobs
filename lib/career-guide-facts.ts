import { z } from "zod";
import {
  careerTopic,
  fetchedExcerptExists,
  researchedCareerDraftSchema,
  type ResearchedCareerDraft,
} from "./career-guide-editorial";

export const careerFactBankSchema = z.object({
  facts: z
    .array(
      z.object({
        id: z.string().regex(/^f[1-9][0-9]?$/),
        topic: careerTopic,
        text: z.string().min(40).max(700),
        evidence: z
          .array(z.object({ page: z.number().int().min(1).max(6), excerpt: z.string().min(30).max(1800) }))
          .min(1)
          .max(2),
      }),
    )
    .max(32),
});
export type CareerFact = z.infer<typeof careerFactBankSchema>["facts"][number];
export const careerFactDecisionSchema = z.object({
  id: z.string(),
  supported: z.boolean(),
  scope: z.enum(["direct", "related"]),
  topic: careerTopic,
  reason: z.string().max(500),
});
// Every supplied fact needs an explicit decision. The independent reviewer may
// correct its topic, but cannot change its wording or supporting excerpts.
export function applyCareerFactReview(
  candidates: readonly CareerFact[],
  decisions: readonly z.infer<typeof careerFactDecisionSchema>[],
) {
  const ids = new Set(candidates.map((f) => f.id));
  if (
    decisions.length !== candidates.length ||
    new Set(decisions.map((d) => d.id)).size !== candidates.length ||
    decisions.some((d) => !ids.has(d.id))
  )
    return null;
  const facts = candidates.flatMap((fact) => {
    const decision = decisions.find((d) => d.id === fact.id)!;
    return decision.supported ? [{ ...fact, topic: decision.topic }] : [];
  });
  return {
    facts,
    directFactIds: decisions.filter((d) => d.supported && d.scope === "direct").map((d) => d.id),
    issues: decisions
      .filter((d) => !d.supported || d.scope === "related")
      .map((d) => `${d.id}: ${d.reason || "Not directly supported for this occupation"}`),
  };
}
export const careerArticleSelectionSchema = z.object({
  sections: z
    .array(
      z.object({
        topic: careerTopic,
        paragraphs: z
          .array(
            z.object({
              kind: z.enum(["fact", "advice"]),
              text: z.string().max(2400),
              factIds: z.array(z.string()).max(3),
            }),
          )
          .min(2)
          .max(5),
      }),
    )
    .length(9),
});
export type CareerArticleSelection = z.infer<typeof careerArticleSelectionSchema>;
export const careerAdviceSchema = z.object({
  sections: z
    .array(z.object({ topic: careerTopic, paragraphs: z.array(z.string().min(160).max(1500)).length(2) }))
    .length(9),
});

// Facts keep their reviewed topic and wording. The writer supplies advice only.
export function assembleCareerAdvice(
  advice: z.infer<typeof careerAdviceSchema>,
  facts: readonly CareerFact[],
): ResearchedCareerDraft {
  return assembleCareerDraft(
    {
      sections: advice.sections.map((section) => {
        const paragraphs: CareerArticleSelection["sections"][number]["paragraphs"] = [];
        const topicFacts = facts.filter((f) => f.topic === section.topic);
        for (let i = 0; i < topicFacts.length; i += 3)
          paragraphs.push({ kind: "fact", text: "", factIds: topicFacts.slice(i, i + 3).map((f) => f.id) });
        paragraphs.push(
          ...section.paragraphs.map((text) => ({ kind: "advice" as const, text, factIds: [] })),
        );
        return { topic: section.topic, paragraphs };
      }),
    },
    facts,
  );
}
const normaliseEvidence = (text: string) => text.normalize("NFC").replace(/\s+/gu, " ").trim();
export { fetchedExcerptExists };
const sourceOmission = "\n[WildJobs omitted source passage]\n";
export function boundedCareerSourceText(text: string, max = 14000) {
  if (text.length <= max) return text;
  const head = Math.floor((max - sourceOmission.length) / 2);
  return text.slice(0, head) + sourceOmission + text.slice(-(max - head - sourceOmission.length));
}

export function usableCareerFacts(facts: readonly CareerFact[], pages: readonly { text: string }[]) {
  const ids = new Set<string>(),
    texts = new Set<string>();
  return facts.filter((fact) => {
    const text = normaliseEvidence(fact.text).toLowerCase();
    if (
      ids.has(fact.id) ||
      texts.has(text) ||
      fact.evidence.some(
        (e) =>
          !pages[e.page - 1] ||
          e.excerpt.includes("[WildJobs omitted source passage]") ||
          !fetchedExcerptExists(pages[e.page - 1].text, e.excerpt),
      )
    )
      return false;
    ids.add(fact.id);
    texts.add(text);
    return true;
  });
}
export function careerFactCoverageIssues(
  facts: readonly CareerFact[],
  pages: readonly { url: string }[],
  directFactIds?: readonly string[],
) {
  const issues: string[] = [];
  const substantive = directFactIds ? facts.filter((f) => directFactIds.includes(f.id)) : facts;
  if (facts.length < 14) issues.push("Research needs at least fourteen distinct verified facts");
  for (const topic of ["role", "duties", "working-life", "entry", "experience", "skills", "progression"])
    if (
      substantive.filter((f) => f.topic === topic).length <
      (["duties", "entry", "skills"].includes(topic) ? 2 : 1)
    )
      issues.push(`${topic}: insufficient ${directFactIds ? "direct occupation" : "verified"} research`);
  if (
    new Set(substantive.flatMap((f) => f.evidence.map((e) => new URL(pages[e.page - 1].url).hostname))).size <
    2
  )
    issues.push("Research needs substantive occupation evidence from two hosts");
  return issues;
}

// The article writer cannot add, paraphrase or mis-cite a factual paragraph.
// It selects independently verified facts; application code assembles their exact approved wording.
export function assembleCareerDraft(
  selection: CareerArticleSelection,
  facts: readonly CareerFact[],
): ResearchedCareerDraft {
  const used = new Set<string>();
  return researchedCareerDraftSchema.parse({
    sections: selection.sections.map((section) => ({
      topic: section.topic,
      paragraphs: section.paragraphs
        .map((p) => {
          if (p.kind === "advice") {
            if (p.factIds.length) throw new Error("Advice cannot disguise selected facts");
            let text = p.text
              .trim()
              .replace(/^\*\*(Our (?:suggested approach|suggestion)):?\*\*:?[ \t]*/i, "$1: ");
            if (!/^Our suggest(?:ed approach|ion)\b/.test(text)) text = `Our suggested approach: ${text}`;
            return { text, kind: p.kind, evidence: [] };
          }
          // Discard any writer-supplied factual wording. Only approved bank text is rendered.
          if (!p.factIds.length)
            throw new Error(`Factual paragraph in ${section.topic} selected no verified facts`);
          const selected = [...new Set(p.factIds)].flatMap((id) => {
            const fact = facts.find((f) => f.id === id);
            if (!fact) throw new Error(`Unknown career fact ${id}`);
            if (fact.topic !== section.topic)
              throw new Error(`Career fact ${id} belongs to ${fact.topic}, not ${section.topic}`);
            if (used.has(id)) return [];
            used.add(id);
            return [fact];
          });
          if (!selected.length) return null;
          return {
            text: selected.map((f) => f.text).join(" "),
            kind: p.kind,
            evidence: selected.flatMap((f) => f.evidence),
          };
        })
        .filter((p) => p !== null),
    })),
  });
}
