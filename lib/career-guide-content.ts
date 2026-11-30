import type { GuideContent } from "./guide-content";
import projectManager from "./career-guides/project-manager.json";
import projectOfficer from "./career-guides/project-officer.json";
import environmentalEducator from "./career-guides/environmental-educator.json";
import biologist from "./career-guides/biologist.json";
import chiefExecutive from "./career-guides/chief-executive.json";

// Maintained editions are reviewed, versioned application content. The catalogue
// validates every JSON document before it can enter routing or publication.
export const additionalCareerGuides: readonly GuideContent[] = [
  projectManager,
  projectOfficer,
  environmentalEducator,
  biologist,
  chiefExecutive,
] as GuideContent[];
