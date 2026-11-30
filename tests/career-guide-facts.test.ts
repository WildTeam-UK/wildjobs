import { careerGuideTopics } from "../lib/career-guide-editorial";
import { expect, it } from "vitest";
import {
  assembleCareerDraft,
  fetchedExcerptExists,
  usableCareerFacts,
  type CareerFact,
} from "../lib/career-guide-facts";
const fact: CareerFact = {
  id: "f1",
  topic: "role",
  text: "Rangers combine practical habitat work with public engagement and access management.",
  evidence: [{ page: 1, excerpt: "Practical habitat work and public engagement are described here." }],
};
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
it("cannot add factual wording, invent IDs, reuse a fact or place it in the wrong topic", () => {
  expect(() => assembleCareerDraft(selection("Rangers must buy this qualification."), [fact])).toThrow(
    "verified facts only",
  );
  expect(() => assembleCareerDraft(selection("", ["f99"]), [fact])).toThrow("Unknown");
  expect(() => assembleCareerDraft(selection("", ["f1", "f1"]), [fact])).toThrow("repeated");
  expect(() =>
    assembleCareerDraft(
      { ...selection(), sections: selection().sections.map((s) => ({ ...s, topic: "entry" })) },
      [fact],
    ),
  ).toThrow("wrong-topic");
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
