import { expect, it } from "vitest";
import { groundedJobAttributes, jobSkills, jobBenefits, jobSkillLimit } from "../lib/job-attributes";

it("groups equivalent skill and benefit wording into short controlled labels", () => {
  const advert =
    "Use QGIS to map habitats. Prepare funding bids for restoration. We offer flexitime and a pension scheme.";
  const result = groundedJobAttributes(
    [
      { slug: "gis", evidence: "Use QGIS to map habitats" },
      { slug: "grant-writing", evidence: "Prepare funding bids for restoration" },
      { slug: "gis", evidence: "QGIS to map habitats" },
    ],
    [
      { slug: "flexible-working", evidence: "We offer flexitime" },
      { slug: "pension", evidence: "a pension scheme" },
    ],
    advert,
  );
  expect(result.skill_slugs).toEqual(["gis", "grant-writing"]);
  expect(result.benefit_slugs).toEqual(["flexible-working", "pension"]);
  expect(result.attribute_evidence.skills.gis).toBe("QGIS to map habitats");
  expect(jobSkills.every(({ title }) => title.length < 32 && !title.endsWith("."))).toBe(true);
  expect(jobBenefits).toHaveLength(15);
});
it("rejects invented labels, unsupported or negative evidence and incidental mismatches", () => {
  const advert = "No visa sponsorship is available. Maintain equipment and records. We offer annual leave.";
  const result = groundedJobAttributes(
    [
      { slug: "made-up", evidence: "Maintain equipment" },
      { slug: "gis", evidence: "Maintain equipment and records" },
    ],
    [
      { slug: "visa-support", evidence: "No visa sponsorship is available" },
      { slug: "health-cover", evidence: "private healthcare" },
      { slug: "paid-leave", evidence: "We offer annual leave" },
    ],
    advert,
  );
  expect(result.skill_slugs).toEqual(["equipment-maintenance"]);
  expect(result.benefit_slugs).toEqual(["paid-leave"]);
});
it("safely handles a partial legacy result without guessing attributes", () => {
  expect(groundedJobAttributes(undefined, null, "Project management")).toMatchObject({
    skill_slugs: [],
    benefit_slugs: [],
  });
});

it("rejects a cropped quote which hides an exclusion in its source sentence", () => {
  expect(
    groundedJobAttributes(
      [],
      [{ slug: "visa-support", evidence: "visa sponsorship" }],
      "No visa sponsorship is available.",
    ).benefit_slugs,
  ).toEqual([]);
  expect(
    groundedJobAttributes(
      [],
      [{ slug: "health-cover", evidence: "private healthcare" }],
      "Private healthcare is not offered.",
    ).benefit_slugs,
  ).toEqual([]);
});

it("recovers clearly stated responsibilities even when AI returns no skills", () => {
  const advert =
    "About us: Our research team uses GIS. Position Summary: Lead a team of grounds operatives. Conduct bird surveys. Recruit and train volunteers. Excellent communication and interpersonal skills are required.";
  const result = groundedJobAttributes([], [], advert);
  expect(result.skill_slugs).toEqual(
    expect.arrayContaining([
      "people-management",
      "field-surveys",
      "volunteer-management",
      "training-delivery",
      "communications",
    ]),
  );
  expect(result.skill_slugs).not.toContain("gis");
  expect(result.skill_slugs).not.toContain("research");
  for (const quote of Object.values(result.attribute_evidence.skills)) expect(advert).toContain(quote);
});

it("recovers fundraising and project management from an institutional giving advert", () => {
  const advert =
    "Position Summary: Develop and execute a multi-year institutional fundraising strategy. Partner with Conservation and Finance staff on proposal development, budgets, narratives, and submission. Qualifications and Experience: Strong strategic planning and project management skills. Exceptional written and verbal communication skills.";
  expect(groundedJobAttributes([], [], advert).skill_slugs).toEqual(
    expect.arrayContaining([
      "fundraising",
      "project-management",
      "grant-writing",
      "communications",
      "strategic-planning",
    ]),
  );
});

it("accepts inflected skill wording without relaxing benefit evidence checks", () => {
  const advert = "You will be managing projects and writing reports. We do not offer private healthcare.";
  const result = groundedJobAttributes(
    [
      { slug: "project-management", evidence: "managing projects" },
      { slug: "report-writing", evidence: "writing reports" },
    ],
    [{ slug: "health-cover", evidence: "private healthcare" }],
    advert,
  );
  expect(result.skill_slugs).toEqual(expect.arrayContaining(["project-management", "report-writing"]));
  expect(result.benefit_slugs).toEqual([]);
});

it("does not turn optional training, excluded duties or employer background into requirements", () => {
  const advert =
    "Our mission includes marine research and GIS. The role: You will answer customer enquiries. No bird surveys are required. We offer training opportunities in data analysis. About us: We specialise in software development.";
  const result = groundedJobAttributes([], [], advert);
  expect(result.skill_slugs).toEqual(["customer-service"]);
});

it("includes new practical skills, keeps a bounded list and rejects unsupported labels", () => {
  const advert =
    "You will operate a small vessel and maintain equipment. Applicants need a driving licence and experience of environmental impact assessment.";
  const result = groundedJobAttributes([{ slug: "gis", evidence: "maintain equipment" }], [], advert);
  expect(result.skill_slugs).toEqual(
    expect.arrayContaining(["boat-handling", "equipment-maintenance", "driving", "environmental-assessment"]),
  );
  expect(result.skill_slugs).not.toContain("gis");
  const many = groundedJobAttributes([], [], "You will use " + jobSkills.map((t) => t.aliases[0]).join(", "));
  expect(many.skill_slugs).toHaveLength(jobSkillLimit);
  expect(new Set(jobSkills.map((t) => t.slug)).size).toBe(50);
});

it("does not confuse programmes with programming, a colleague's job title with duties, or figurative driving", () => {
  const advert =
    "Position Summary: Support the Project Manager in driving organisational alignment. Our induction programme includes learning programming skills. Work with administrative agencies.";
  expect(groundedJobAttributes([], [], advert).skill_slugs).toEqual([]);
});

it("recognises the grounds supervisor's team leadership and maintenance duties", () => {
  const advert =
    "We are seeking an experienced Grounds Supervisor to run a team of grounds operatives covering all aspects of Grounds Maintenance. Previous grounds experience is essential.";
  expect(groundedJobAttributes([], [], advert).skill_slugs).toEqual(
    expect.arrayContaining(["people-management", "habitat-management"]),
  );
});
