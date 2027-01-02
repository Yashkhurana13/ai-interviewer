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
// The candidate plan the planner builds from this rubric.
export const interviewPlan = {
  // Go tests the technical and communication competencies; Reliability tests the project one.
  topics: rubric.topicAreas.map(id => ({ id, reason: 'Required role skill', budgetSeconds: 200,
    openingQuestion: id === 'Go' ? 'Explain a project decision.' : 'How do you explain a trade-off?',
    probes: ['What did you measure?'], mustCover: true,
    competencies: id === 'Go' ? ['Go services', 'Communication'] : ['Project depth'] })),
  reserveBank: Array.from({ length: 8 }, (_, index) => ({ id: `reserve-${index}`,
    kind: index % 2 ? 'behavioural' : 'technical', question: 'Explain a trade-off.', easierVariant: 'Give one example.' })),
};
