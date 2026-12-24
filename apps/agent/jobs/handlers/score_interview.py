"""Execute score_interview through the authenticated owning web service."""


def run(client, receipt):
    client.post('score_interview', receipt)
