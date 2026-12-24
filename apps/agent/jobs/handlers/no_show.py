"""Execute no_show through the authenticated owning web service."""


def run(client, receipt):
    client.post('no_show', receipt)
