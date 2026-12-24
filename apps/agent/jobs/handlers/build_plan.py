"""Execute build_plan through the authenticated owning web service."""


def run(client, receipt):
    client.post('build_plan', receipt)
