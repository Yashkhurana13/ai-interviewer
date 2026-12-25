"""Execute warm_start through the authenticated owning web service."""


def run(client, receipt):
    client.post('warm_start', receipt)
