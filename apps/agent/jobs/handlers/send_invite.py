"""Execute send_invite through the authenticated owning web service."""


def run(client, receipt):
    client.post('send_invite', receipt)
