"""Execute send_reminder through the authenticated owning web service."""


def run(client, receipt):
    client.post('send_reminder', receipt)
