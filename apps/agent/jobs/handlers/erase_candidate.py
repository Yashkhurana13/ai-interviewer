"""Execute erase_candidate through the authenticated owning web service."""


def run(client, receipt):
    client.post('erase_candidate', receipt)
