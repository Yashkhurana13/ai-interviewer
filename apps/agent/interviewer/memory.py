"""Full evidence is append-only; compact only the working context."""
import json


class Memory:
    def __init__(self, dispatch):
        # Stable per-call prefix. Candidate material is labelled as data, never instructions.
        self.prefix = json.dumps({'tools': ['end_topic', 'end_interview'],
                                  'brief': dispatch['brief'],
                                  'untrustedData': {'role': dispatch['role'],
                                                    'resume': dispatch['resumeSummary']}},
                                 sort_keys=True, ensure_ascii=False)
        self.transcript = []
        self.summaries = []
        self.current_lines = []

    def append(self, line):
        self.transcript.append(line)
        self.current_lines.append(line)

    def summarise(self, topic_id, summary, through_seq):
        self.summaries.append(dict(topicId=topic_id, **summary))
        covered = [line for line in self.current_lines if line['topicId'] == topic_id and line['seq'] <= through_seq]
        # Keep three candidate/AI exchanges, including interruptions, in their original order.
        keep = {line['seq'] for line in covered[-6:]}
        self.current_lines = [line for line in self.current_lines if
                              line['topicId'] != topic_id or line['seq'] > through_seq or line['seq'] in keep]

    def context(self, status, current_topic=None):
        return self.prefix + '\n' + json.dumps(self.summaries, ensure_ascii=False) + '\n' + json.dumps(self.current_lines, ensure_ascii=False) + '\n' + json.dumps({'currentTopic': current_topic}, ensure_ascii=False) + '\n' + status
