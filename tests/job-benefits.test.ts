import { expect, it } from "vitest";
import { groundedJobBenefits, jobBenefitLimit } from "../lib/job-benefits";

it("recovers advertised packages even when the AI returns an empty list", () => {
  const advert =
    "Benefits: We offer medical, dental, and employer-matched retirement savings. Paid vacation days start at 15 days, plus paid holidays. Housing will be provided to the employee at no cost.";
  const result = groundedJobBenefits([], advert);
  expect(result.benefit_slugs).toEqual(
    expect.arrayContaining(["health-cover", "pension", "paid-leave", "accommodation"]),
  );
  for (const quote of Object.values(result.evidence)) expect(advert).toContain(quote);
});
it("does not treat 'at no cost' as a denial, including alongside other benefits", () => {
  const advert =
    "Salary and benefits: Low-cost health coverage, life insurance at no cost, nine paid holidays, a choice of retirement plans, and a tuition waiver.";
  expect(groundedJobBenefits([], advert).benefit_slugs).toEqual(
    expect.arrayContaining([
      "health-cover",
      "life-assurance",
      "paid-leave",
      "pension",
      "training-development",
    ]),
  );
});
it("rejects actual exclusions and cropped quotes hiding a denial", () => {
  for (const advert of [
    "No visa sponsorship is available.",
    "Visa sponsorship is not offered.",
    "We are unable to provide visa sponsorship.",
  ]) {
    expect(
      groundedJobBenefits([{ slug: "visa-support", evidence: "visa sponsorship" }], advert).benefit_slugs,
    ).toEqual([]);
  }
  expect(
    groundedJobBenefits([], "We do not offer private healthcare, but we offer a pension scheme.")
      .benefit_slugs,
  ).toEqual(["pension"]);
});
it("does not infer employee benefits from duties, public services or work expenses", () => {
  const advert =
    "You will administer pension plans and annual leave. Provide counselling services for clients. Duties include arranging relocation assistance for households. Lodging and transportation are covered for business travel. We reimburse mileage and work-related travel expenses. You must work flexible hours, including holidays. You will deliver professional development for clients.";
  expect(groundedJobBenefits([], advert).benefit_slugs).toEqual([]);
});
it("does not confuse maternity cover, accessibility accommodations or business development with benefits", () => {
  const advert =
    "This is maternity leave cover. Reasonable accommodation is provided to applicants during interviews. Grow our practice and drive business development opportunities. Most of our roles can be done remotely, and many of our people choose to work from home.";
  expect(groundedJobBenefits([], advert).benefit_slugs).toEqual([]);
});

it("rejects housing marked none or N/A and unrelated housing development", () => {
  for (const advert of [
    "Benefits: Housing: None provided.",
    "Benefits: Housing: N/A.",
    "Our programme provides a strategic approach to mitigating the impacts of new housing development.",
  ]) {
    expect(groundedJobBenefits([], advert).benefit_slugs).toEqual([]);
  }
});
it("keeps eligibility conditions with benefits", () => {
  const advert = "Benefits: Visa sponsorship may be available depending on eligibility.";
  const result = groundedJobBenefits([{ slug: "visa-support", evidence: "Visa sponsorship" }], advert);
  expect(result.evidence["visa-support"]).toContain("may be available depending on eligibility");
});

it("does not borrow benefits from permanent employees when this role is explicitly excluded", () => {
  const advert =
    "Benefits: Our permanent staff receive a pension scheme. This temporary role is not eligible for the pension scheme.";
  expect(groundedJobBenefits([], advert).benefit_slugs).not.toContain("pension");
});

it("keeps exclusions scoped to the denied benefit and preserves conditional offers", () => {
  expect(
    groundedJobBenefits([], "This role is not eligible for visa sponsorship, but we offer a pension scheme.")
      .benefit_slugs,
  ).toEqual(["pension"]);
  const conditional = groundedJobBenefits([], "We offer a pension scheme, but only after probation.");
  expect(conditional.evidence.pension).toContain("only after probation");
  expect(
    groundedJobBenefits([], "Housing is provided, but you must pay a monthly fee.").benefit_slugs,
  ).toEqual([]);
});
it("accepts short genuine evidence and rejects unknown or mismatched selections", () => {
  const advert = "Benefits: Pension. Paid holidays. We offer medical insurance.";
  expect(groundedJobBenefits([{ slug: "pension", evidence: "Pension" }], advert).benefit_slugs).toContain(
    "pension",
  );
  const result = groundedJobBenefits(
    [
      { slug: "constructor", evidence: "Pension" },
      { slug: "life-assurance", evidence: "Paid holidays" },
    ],
    advert,
  );
  expect(result.benefit_slugs).not.toContain("life-assurance");
});
it("keeps all recognised benefits rather than silently stopping after five", () => {
  const advert =
    "Benefits: We offer a pension scheme. Paid holidays. Medical insurance is provided. Employee assistance programme. We offer professional development. Enhanced parental leave. Company sick pay. Life assurance is provided. Cycle to work scheme. Relocation assistance is available. Visa sponsorship is available. Housing is provided. Staff discounts are available. Annual bonus is offered. We offer flexible working.";
  expect(groundedJobBenefits([], advert).benefit_slugs).toHaveLength(jobBenefitLimit);
  expect(jobBenefitLimit).toBe(15);
});
it("preserves decimal contribution figures and benefits at the end of long lists", () => {
  const advert =
    "Benefits: 7.5% employer pension contribution. " +
    "We offer a long benefits package with generous holiday policies and support for our employees, their families and their wellbeing, a welcoming culture, flexible arrangements and ".repeat(
      2,
    ) +
    "a state university and college tuition waiver.";
  const result = groundedJobBenefits([], advert);
  expect(result.evidence.pension).toContain("7.5%");
  expect(result.benefit_slugs).toContain("training-development");
});
it("retains offered training even when no previous experience is necessary", () => {
  expect(
    groundedJobBenefits([], "No previous experience is necessary as full training is provided.")
      .benefit_slugs,
  ).toContain("training-development");
});
