import type { GuideContent } from "./guide-content";
import { careerGuideTopics } from "./career-guide-editorial";

const p = (text: string, ...sources: string[]) => ({ text, sources });
const section = (id: keyof typeof careerGuideTopics, title: string, paragraphs: ReturnType<typeof p>[]) => ({
  id,
  label: careerGuideTopics[id],
  title,
  paragraphs,
});

// Replaces the inadequate first generated revision. Sources were read on 30 November;
// practical exercises are separately labelled advice, not universal employer requirements.
export const rangerGuide: GuideContent = {
  slug: "ranger",
  kind: "career",
  matchSlug: "ranger",
  version: 2,
  title: "Become a",
  accent: "Ranger",
  description:
    "Care for habitats, help people enjoy nature and turn conservation plans into work on the ground. Explore ranger responsibilities, routes in, practical skills, working life and your next career move.",
  image: "/images/design/woodland.jpg",
  imageAlt: "Sunlight falling through woodland trees",
  photoCredit: { label: "Darren Bockman / Unsplash", url: "https://unsplash.com/photos/pN3Z2usSIQw" },
  sources: [
    {
      id: "ranger-occupation",
      title: "Skills England · Countryside ranger occupation profile",
      url: "https://skillsengland.education.gov.uk/occupations/OCC0926",
      checkedAt: "2026-11-30",
      supports:
        "Countryside employer settings, habitat and access work, equipment and survey skills; this profile links to the current apprenticeship standard",
    },
    {
      id: "ranger-ncs",
      title: "National Careers Service · Countryside ranger",
      url: "https://nationalcareers.service.gov.uk/job-profiles/countryside-ranger",
      checkedAt: "2026-11-30",
      supports:
        "UK entry routes, skills, working conditions and possible progression; requirements vary between employers",
    },
    {
      id: "ranger-standard",
      title: "Skills England · Countryside ranger apprenticeship standard",
      url: "https://skillsengland.education.gov.uk/apprenticeships/st0926-v1-3",
      checkedAt: "2026-11-30",
      supports:
        "England apprenticeship context: habitat management, surveys, public access, safe delivery, planning and team responsibilities; not a universal hiring specification",
    },
    {
      id: "ranger-trust",
      title: "National Trust Jobs · Countryside careers",
      url: "https://www.nationaltrustjobs.org.uk/where-you-could-work/countryside/",
      checkedAt: "2026-11-30",
      supports:
        "One employer's practical conservation, public access, apprentice, assistant, ranger and management roles",
    },
    {
      id: "ranger-volunteering",
      title: "The Wildlife Trusts · Volunteering opportunities",
      url: "https://www.wildlifetrusts.org/about-us/what-we-do/helping-everyone-take-action-nature/volunteer",
      checkedAt: "2026-11-30",
      supports:
        "Examples of surveying, reserve care, identification, mapping and other volunteering activities; not a requirement to work unpaid",
    },
  ],
  sections: [
    section("role", "Is ranger work the conservation career for you?", [
      p(
        "Ranger work brings together care for places and engagement with people. Skills England's countryside ranger standard covers managing the natural environment and helping people connect with green spaces. The National Trust describes its countryside teams as combining conservation, public access and visitor experience.",
        "ranger-standard",
        "ranger-trust",
      ),
      p(
        "Our suggested approach is to start with the balance of work you would enjoy, rather than the appeal of a job title. Compare a reserve-focused vacancy with one in a busy country park: which tasks would you want to do repeatedly, including the routine ones? Look for the actual split between site work, visitor contact, survey work, administration and supervision. A beautiful workplace is a reason to investigate a role; it is not enough information to decide whether the job fits your interests and circumstances.",
      ),
      p(
        "Our suggestion is to make a short fit checklist before choosing training: the places you can realistically reach, your preferred amount of public contact, the support you would need and the responsibilities you are ready to take on. Read countryside ranger, park ranger, estate ranger and reserve warden adverts, but compare their person specifications rather than assuming those titles are interchangeable. This guide uses UK career sources; overseas ranger roles need separate checks of local qualifications, work permissions and responsibilities.",
      ),
    ]),
    section("duties", "What would you actually do on the ground?", [
      p(
        "The Skills England occupation profile places rangers in councils, conservation charities, National Park Authorities and private estates, across urban green spaces and rural landscapes. It describes habitat management alongside access infrastructure and public engagement: caring for a place includes helping people use it responsibly.",
        "ranger-occupation",
      ),
      p(
        "The Skills England standard spans practical habitat work, maintaining paths and site infrastructure, conducting and reporting surveys, organising work programmes, supporting volunteers and explaining the environment to visitors. It also covers safe delivery and responding to incidents. These describe the scope of an England apprenticeship standard, not tasks that every ranger performs every day.",
        "ranger-standard",
      ),
      p(
        "Our suggested approach is to investigate a vacancy through four questions. What condition is the site in now? What does the team want to change? Which tasks would you deliver yourself? How would the team know the work helped? For example, a hypothetical access project could involve identifying a damaged route, agreeing a safe work plan, helping deliver an approved repair and recording what changed. Treat that as a way to understand responsibilities, not instructions to carry out engineering or conservation work without appropriate supervision.",
      ),
      p(
        "Our suggestion is to ask how the team balances planned habitat tasks with visitor needs and unexpected problems. Request an example of an ordinary week and a demanding week. Find out who makes ecological decisions, who authorises work and where a new employee can seek help. In your own experience, collect examples of careful preparation, accurate observations and reliable follow-through. Those examples are more useful to discuss than a broad claim that you enjoy being outdoors.",
      ),
    ]),
    section("working-life", "Understand the practical realities before you apply", [
      p(
        "The National Careers Service describes outdoor work in varied weather, possible protective clothing and working patterns that can include evenings, weekends and bank holidays. It says some jobs may require a driving licence. Check the individual vacancy: these are possibilities, not conditions attached to every ranger post.",
        "ranger-ncs",
      ),
      p(
        "Our suggested approach is to turn working conditions into specific questions. Where does the working day begin? Is travel between sites part of the job, and how is it arranged? What are the rota, overtime or time-off arrangements? Which tasks involve lifting, uneven terrain or lone working? What clothing, equipment, communication systems, induction and supervision are provided? Ask the employer about adjustments and accessible ways of demonstrating competence. Do not decide you are unsuitable on the basis of a stereotype about who works outdoors.",
      ),
      p(
        "Our suggestion is to calculate the practical cost of accepting an offer, including commuting, any relocation and the hours actually stated in the contract. Compare permanent, fixed-term and seasonal vacancies on their own terms; the directory's default labels are not a substitute for the original advert. If a driving requirement is unclear, ask whether it relates to a particular task and whether another arrangement is possible. If you can visit a public site beforehand, observe it respectfully as a visitor and use the experience to prepare informed questions, not to assess staff or undertake work.",
      ),
    ]),
    section("entry", "Choose a route that fits your starting point", [
      p(
        "The National Careers Service describes foundation degrees, higher national diplomas and degrees, as well as land-based college courses. It lists environmental studies, rural resource management, countryside management and conservation among relevant study areas. Check individual providers' current admissions requirements.",
        "ranger-ncs",
      ),
      p(
        "The National Trust describes apprentice ranger work as paid learning alongside experienced colleagues, and assistant ranger work as supporting the team while developing towards a ranger role. That offers two distinct starting points to investigate: a structured learning vacancy or an assistant post with its own person specification. Availability and the support attached to an advertised post still need checking.",
        "ranger-trust",
      ),
      p(
        "The National Careers Service lists university, college, apprenticeship and direct-application routes, including assistant ranger work. Relevant study examples include countryside management and conservation. Skills England publishes a Level 4 countryside ranger apprenticeship standard for England. The National Trust also describes an apprentice ranger route with paid learning. These are options to investigate, not proof of a local vacancy or a universal degree requirement.",
        "ranger-ncs",
        "ranger-standard",
        "ranger-trust",
      ),
      p(
        "Our suggested approach is to compare three real entry-level adverts before paying for a course. Record what each employer calls essential, what is desirable and what can be learned after appointment. Then ask a prospective training provider how its course relates to those tasks, what practical access and support it offers, what the total cost is and whether work experience is included. Check current entry and funding rules with the provider; apprenticeship arrangements differ across the UK, and an occupational standard is not a list of available places.",
      ),
      p(
        "Our suggestion for a school or college leaver is to compare paid apprenticeships, assistant roles and further study side by side. If you already have a degree, test which practical or public-facing gaps actually matter before adding another qualification. If you are changing career, translate your existing evidence first: organising a team, handling customers, maintaining equipment or keeping reliable records may give you relevant examples to discuss. Ask each employer how it assesses equivalent experience instead of assuming that a particular certificate or previous job title is the only route in.",
      ),
    ]),
    section("experience", "Build useful experience without an unpaid-work trap", [
      p(
        "The Wildlife Trusts lists volunteering activities including species surveys, reserve care, plant identification and GPS mapping, alongside office-based opportunities. The National Careers Service identifies paid or voluntary countryside experience as relevant to direct applications. Neither point means everyone must complete a long unpaid placement.",
        "ranger-volunteering",
        "ranger-ncs",
      ),
      p(
        "Our suggested approach is to choose an experience opportunity for the skill it lets you practise and the support it provides. Before committing, ask what you would do, who supervises you, whether expenses are available, what the time commitment is and how the activity is made accessible. A manageable recurring session may fit your life better than a residential placement. If unpaid activity is unaffordable, prioritise paid work and look for ways to demonstrate relevant skills through responsibilities you already hold. Do not take on debt simply to accumulate volunteering days.",
      ),
      p(
        "Our suggestion is to keep a small learning record after each relevant activity: the task, your own contribution, any instruction you followed, the result and what you would improve. Record only observations you can substantiate, and respect the host organisation's rules about photographs, sensitive wildlife locations and personal information. If you helped record a survey, explain your part accurately rather than claiming to have designed it. Over time, use the record to identify a specific next step, such as supervised practice in an unfamiliar task or an opportunity to help explain an activity to visitors.",
      ),
    ]),
    section("skills", "Develop practical judgement as well as field skills", [
      p(
        "In Skills England's occupation profile, practical techniques include planting, mowing, coppicing and vegetation management. Infrastructure work can involve gates, fences, steps and drainage. Its equipment examples include hand and power tools, vehicles, GPS and tablets; its survey skills connect collecting observations with interpreting and reporting results. These are examples of the standard's breadth, not permission to use machinery or undertake regulated work without training and authorisation.",
        "ranger-occupation",
      ),
      p(
        "Skills England's standard includes habitat and species knowledge, practical land management, surveys, work planning, resource use and safe working. The National Careers Service also highlights communication, teamwork, initiative and basic digital skills. Use these sources as a map of the occupation; the actual person specification determines what a particular employer is assessing.",
        "ranger-standard",
        "ranger-ncs",
      ),
      p(
        "Our suggested approach is to build evidence in four areas. For field knowledge, practise describing what you observed and the limits of your identification. For practical work, explain how you prepared, followed instruction and checked the result. For people skills, record how you listened, adapted an explanation or helped a group work together. For organisation, show how you prioritised tasks, kept usable records and communicated a change of plan. You can prepare examples from several settings, provided you make the connection to the advertised responsibilities explicit.",
      ),
      p(
        "Our suggestion is to distinguish confidence from competence. Do not describe equipment, machinery or a safety-sensitive task as a skill you can perform independently if you have only observed it. Ask the employer which training, authorisation and supervision it provides and which evidence it needs before appointment. Before buying a specialist course, check whether the roles you want actually request it and whether an employer-supported route exists. Choose one genuine skill gap to address next; a long list of unrelated certificates is not a substitute for explaining what you can safely contribute.",
      ),
    ]),
    section("applications", "Show your contribution with clear, credible examples", [
      p(
        "Our suggested approach is to build your application around the employer's criteria, not around a generic statement of passion for wildlife. Make a table with one requirement per row and your best evidence beside it. Choose examples that show your own decisions and actions. Explain the context, what you did, the outcome and what you learned. If you lack a desirable skill, say so clearly and explain your plan for developing it; do not quietly turn observation into experience or a team result into an individual achievement.",
      ),
      p(
        "Our suggestion for a hypothetical example is: 'During a supervised volunteer task, I helped prepare the work area, checked that I understood the instructions and raised a problem with the team leader before continuing. Afterwards, I recorded the work completed and the issue that needed a follow-up visit.' That is an illustration of the kind of detail to include, not a script to copy or an account of a real applicant. Replace it with your own evidence and an accurate result. A modest, specific example is stronger than an impressive claim you cannot explain.",
      ),
      p(
        "Our suggested approach to an interview is to prepare questions about the site, the team's priorities, supervision and how success is assessed during induction. Rehearse explaining a practical task, a difficult conversation and a time you changed a plan after receiving new information. Ask in advance what any practical assessment involves and what adjustments or preparation materials are available. Use a portfolio only when useful and permitted: a concise work log or approved example may help, but never share confidential employer records, identifiable visitor information or sensitive species locations.",
      ),
    ]),
    section("progression", "Choose development by responsibility, not title alone", [
      p(
        "At the National Trust, an area ranger takes responsibility for day-to-day management of places and delivery of conservation and public benefit. A lead ranger leads a ranger team, while a countryside manager has wider strategic and management responsibility. This employer example helps distinguish increased delivery responsibility from team leadership and wider planning; another organisation may use different titles.",
        "ranger-trust",
      ),
      p(
        "The National Trust distinguishes apprentice and assistant roles, practical ranger and area ranger work, and lead ranger or countryside management responsibilities. The National Careers Service describes possible moves into head ranger, countryside officer or estate management posts, as well as specialisms such as forestry or coastal management. These are examples of possible directions, not a guaranteed promotion sequence.",
        "ranger-trust",
        "ranger-ncs",
      ),
      p(
        "Our suggested approach is to decide which additional responsibility you want before choosing your next qualification or job. Would you rather deepen habitat expertise, coordinate work on a site, support community participation or manage people and budgets? Compare the actual duties of your next target role with your current evidence. A more senior title may involve less of the field work you enjoy, while a lateral move could offer a different habitat, an accessible location or better-supported specialist learning. Use those trade-offs to define what progression means for you.",
      ),
      p(
        "Our suggestion is to agree one development objective with a supervisor or mentor and make the evidence observable. A hypothetical objective might be helping plan and evaluate a small approved activity, with clear boundaries on what you can decide and when you must seek advice. Review what you learned, the support you still need and whether the work suits you. Revisit your plan when your circumstances change. There is no need to treat management as the only successful outcome, and no course or length of service can guarantee the next role.",
      ),
    ]),
    section("questions", "Questions to answer before you spend money or commit", [
      p(
        "Our suggestion if you are asking 'Do I need a degree?' is to compare the specific roles you want and ask employers about equivalent experience. Use the entry-route sources above to explore alternatives; do not interpret either a degree advertisement or an apprenticeship standard as a rule for every ranger job. If you are asking 'Which certificates should I buy?', identify the actual task and employer requirement first, then ask whether training is included after appointment. Avoid paying for a bundle of courses solely because it sounds like the route into conservation.",
      ),
      p(
        "Our suggested approach if you cannot volunteer regularly is to identify what evidence you can develop within paid work, study, caring responsibilities or a small, affordable commitment. Focus on the task and what you learned rather than the prestige of an organisation. If transport, disability, health or caring commitments affect your choices, prepare concrete questions about working locations, rotas, adjustments and supervision. Let a conversation about the real role inform your decision; this guide cannot decide whether a particular arrangement will work for you.",
      ),
      p(
        "Our suggestion for the next month is to keep the plan small and testable. First, compare three suitable vacancies and list the repeated requirements without treating a tiny sample as a market-wide rule. Next, identify one relevant example you already have and one important gap. Then contact an employer or provider with focused questions before committing money or time. Review the answer against your budget, access needs and interests. Use the live salary sample and original adverts below to inform that decision, while remembering that a collected directory sample cannot establish demand or predict your earnings.",
      ),
    ]),
    {
      id: "market",
      label: "Job and salary evidence",
      title: "What our advert sample shows",
      paragraphs: [
        p(
          "The figures describe the ranger-family adverts collected by WildJobs, not every ranger vacancy or employee. Compare career levels and locations in the source adverts. The live calculator explains its UK salary rules and suppresses medians when too few comparable salaries are available.",
        ),
      ],
      module: "market",
    },
    {
      id: "jobs",
      label: "Current opportunities",
      title: "Compare current ranger opportunities",
      paragraphs: [
        p(
          "Read the original advert for the exact duties, person specification, contract, hours, location and application process. Closed adverts can remain part of the historical evidence sample but do not appear as current opportunities.",
        ),
      ],
      module: "jobs",
    },
    {
      id: "career-course",
      label: "Plan your next step",
      title: "Turn your research into a career plan",
      paragraphs: [],
      module: "career-course",
    },
  ],
};
