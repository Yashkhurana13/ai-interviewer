"""Execute retention_sweep through the authenticated owning web service."""


def run(client, receipt):
    client.post('retention_sweep', receipt)
