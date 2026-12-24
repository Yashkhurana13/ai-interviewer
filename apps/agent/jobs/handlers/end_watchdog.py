"""Execute end_watchdog through the authenticated owning web service."""


def run(client, receipt):
    client.post('end_watchdog', receipt)
