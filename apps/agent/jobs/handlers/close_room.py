"""Execute close_room through the authenticated owning web service."""


def run(client, receipt):
    client.post('close_room', receipt)
