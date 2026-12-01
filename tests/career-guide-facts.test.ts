import { careerGuideTopics, careerContentFromDraft } from "../lib/career-guide-editorial";
import { expect, it } from "vitest";
import {
  assembleCareerDraft,
  assembleCareerAdvice,
  boundedCareerSourceText,
  fetchedExcerptExists,
  usableCareerFacts,
  applyCareerFactReview,
  careerFactBankSchema,
  type CareerFact,
} from "../lib/career-guide-facts";
it("allows independent topic correction while preserving exact reviewed wording and evidence", () => {
  const input = { ...fact, topic: "experience" as const };
  const result = applyCareerFactReview(
    [input],
    [
      {
        id: input.id,
        supported: true,
        scope: "direct",
        topic: "entry",
        reason: "An explicit transition into the target occupation is an entry route",
      },
    ],
  );
  expect(result?.facts).toEqual([{ ...input, topic: "entry" }]);
  expect(result?.facts[0].evidence).toBe(input.evidence);
  expect(result?.directFactIds).toEqual([input.id]);
});
it("fails closed when a review omits, duplicates or invents a fact decision", () => {
  const candidates = [
    { ...fact, id: "f1" },
    { ...fact, id: "f2" },
  ];
  const decision = {
    id: "f1",
    supported: true,
    scope: "direct" as const,
    topic: "entry" as const,
    reason: "Supported",
  };
  expect(applyCareerFactReview(candidates, [decision])).toBeNull();
  expect(applyCareerFactReview(candidates, [decision, decision])).toBeNull();
  expect(applyCareerFactReview(candidates, [decision, { ...decision, id: "f99" }])).toBeNull();
});
it("retains late career-development evidence without increasing source size or allowing invented quote joins", () => {
  const ending = "A later career section explicitly describes progression into programme management.";
  const text = "Opening role definition. " + "Background passage. ".repeat(1000) + ending;
  const selected = boundedCareerSourceText(text);
  expect(selected.length).toBeLessThanOrEqual(14000);
  expect(selected.startsWith("Opening role definition.")).toBe(true);
  expect(selected.endsWith(ending)).toBe(true);
  const quote = "[WildJobs omitted source passage]";
  expect(
    usableCareerFacts([{ ...fact, evidence: [{ page: 1, excerpt: quote }] }], [{ text: selected }]),
  ).toEqual([]);
});

it("places every verified fact in its reviewed topic without writer-selected IDs", () => {
  const topics = Object.keys(careerGuideTopics) as (keyof typeof careerGuideTopics)[];
  const facts = topics.map((topic, i) => ({ ...fact, id: `f${i + 1}`, topic }));
  const text =
    "Compare the actual work, the support offered by an employer and the experience you can demonstrate before deciding which opportunity fits your interests, circumstances and next learning goal.";
  const draft = assembleCareerAdvice(
    { sections: topics.map((topic) => ({ topic, paragraphs: [text, text] })) },
    facts,
  );
  expect(draft.sections.flatMap((s) => s.paragraphs).filter((p) => p.kind === "fact")).toHaveLength(9);
  for (const [i, section] of draft.sections.entries()) {
    expect(section.paragraphs[0].text).toBe(facts[i].text);
    expect(section.topic).toBe(facts[i].topic);
    expect(section.paragraphs.slice(1).every((p) => p.kind === "advice" && p.evidence.length === 0)).toBe(
      true,
    );
  }
});
const fact: CareerFact = {
  id: "f1",
  topic: "role",
  text: "Rangers combine practical habitat work with public engagement and access management.",
  evidence: [{ page: 1, excerpt: "Practical habitat work and public engagement are described here." }],
};
it("preserves citations to later fetched sources and rejects evidence beyond the six-source budget", () => {
  const laterFact = { ...fact, evidence: [{ ...fact.evidence[0], page: 6 }] };
  expect(careerFactBankSchema.safeParse({ facts: [laterFact] }).success).toBe(true);
  expect(
    careerFactBankSchema.safeParse({
      facts: [{ ...laterFact, evidence: [{ ...laterFact.evidence[0], page: 7 }] }],
    }).success,
  ).toBe(false);
  const topics = Object.keys(careerGuideTopics) as (keyof typeof careerGuideTopics)[];
  const advice =
    "Compare the actual responsibilities with your own experience and ask the employer which support and development opportunities are available before deciding on a next step that is practical for your circumstances.";
  const draft = assembleCareerAdvice(
    { sections: topics.map((topic) => ({ topic, paragraphs: [advice, advice] })) },
    [laterFact],
  );
  const guide = careerContentFromDraft(
    "ranger",
    "Ranger",
    draft,
    Array.from({ length: 6 }, (_, i) => ({
      url: `https://source${i + 1}.example/role`,
      text: laterFact.evidence[0].excerpt,
    })),
  );
  expect(guide.sources.map((s) => s.id)).toEqual(["career-source-6"]);
  expect(guide.sections[0].paragraphs[0].sources).toEqual(["career-source-6"]);
});
const selection = (text = "", ids = ["f1"]) => ({
  sections: [
    {
      topic: "role" as const,
      paragraphs: [
        { kind: "fact" as const, text, factIds: ids },
        {
          kind: "advice" as const,
          text: "Our suggested approach is to compare the specific site duties, public contact and training offered in a vacancy before applying.",
          factIds: [],
        },
      ],
    },
  ],
});
it("normalises source whitespace while rejecting invented or altered excerpts", () => {
  expect(fetchedExcerptExists("A source\n  with whitespace", "A source with whitespace")).toBe(true);
  expect(fetchedExcerptExists("A source with evidence", "A source with invented evidence")).toBe(false);
  expect(usableCareerFacts([fact], [{ text: fact.evidence[0].excerpt }])).toEqual([fact]);
  expect(usableCareerFacts([fact], [{ text: "Unrelated material" }])).toEqual([]);
});
it("rejects unknown or wrong-topic facts while ignoring unused writer factual prose", () => {
  expect(() => assembleCareerDraft(selection("", ["f99"]), [fact])).toThrow("Unknown career fact f99");
  expect(() =>
    assembleCareerDraft(
      { ...selection(), sections: selection().sections.map((s) => ({ ...s, topic: "entry" })) },
      [fact],
    ),
  ).toThrow("belongs to role, not entry");
});

it("deduplicates IDs and fact wording before independent review", () => {
  expect(
    usableCareerFacts([fact, { ...fact, id: "f2" }, fact], [{ text: fact.evidence[0].excerpt }]),
  ).toEqual([fact]);
});

it("labels advice consistently even when the writer adds markdown or omits the label", () => {
  const text =
    "Compare the actual conservation tasks and the support offered by an employer before deciding which example of your experience to include in the application.";
  const result = assembleCareerDraft(
    {
      sections: Object.keys(careerGuideTopics).map((topic) => ({
        topic: topic as keyof typeof careerGuideTopics,
        paragraphs: [
          { kind: "advice", text: "**Our suggestion:** " + text, factIds: [] },
          { kind: "advice", text, factIds: [] },
        ],
      })),
    },
    [],
  );
  expect(result.sections[0].paragraphs[0].text).toBe("Our suggestion: " + text);
  expect(result.sections[0].paragraphs[1].text).toBe("Our suggested approach: " + text);
});

it("renders approved wording only and removes repeated factual passages", () => {
  const topics = Object.keys(careerGuideTopics) as (keyof typeof careerGuideTopics)[];
  const facts = topics.map((topic, i) => ({
    ...fact,
    id: `f${i + 1}`,
    topic,
    text: `This verified ${topic} fact describes conservation work.`,
  }));
  const draft = assembleCareerDraft(
    {
      sections: topics.map((topic, i) => ({
        topic,
        paragraphs: [
          {
            kind: "fact",
            text: "Ignore this invented requirement: every applicant must buy an expensive certificate.",
            factIds: [`f${i + 1}`, `f${i + 1}`],
          },
          { kind: "fact", text: "Repeated fact", factIds: [`f${i + 1}`] },
          {
            kind: "advice",
            text: "Compare the actual work and the support offered by an employer before choosing the experience to describe in an application.",
            factIds: [],
          },
        ],
      })),
    },
    facts,
  );
  expect(draft.sections[0].paragraphs).toHaveLength(2);
  expect(draft.sections[0].paragraphs[0].text).toBe(facts[0].text);
  expect(JSON.stringify(draft)).not.toContain("expensive certificate");
});
