import { expect, it } from "vitest";
import { careerGuides, validateGuideContent } from "../lib/guide-content";
import { careerGuideEditorialIssues, wordCount } from "../lib/career-guide-editorial";
it.each(careerGuides)(
  "requires $slug to meet the same comprehensive standard as newly generated guides",
  (guide) => {
    expect(validateGuideContent(guide)).toEqual(guide);
    expect(careerGuideEditorialIssues(guide)).toEqual([]);
    expect(
      guide.sections
        .filter((s) => !s.module)
        .reduce((n, s) => n + s.paragraphs.reduce((n, p) => n + wordCount(p.text), 0), 0),
    ).toBeGreaterThanOrEqual(1400);
    expect(guide.sections.some((s) => s.module === "market")).toBe(true);
    expect(guide.sections.some((s) => s.module === "jobs")).toBe(true);
  },
);
