const anchors = { "1": "Gives a vague example.", "3": "Explains a concrete example.", "5": "Explains trade-offs using evidence." };
export const rubric = {
  competencies: [
    { name: "Go services", description: "Designs reliable Go services.", area: "technical", weight: 60, anchors },
    { name: "Project depth", description: "Explains a shipped project.", area: "projects", weight: 25, anchors },
    { name: "Communication", description: "Explains decisions clearly.", area: "communication", weight: 15, anchors },
  ],
  sectionMinutes: { intro: 2, technical: 6, projects: 5, close: 2 },
  topicAreas: ["Go", "Reliability"],
};
