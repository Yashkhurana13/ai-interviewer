"""The first fixed-purpose handler has no external side effect."""


def run(client, receipt):
    client.post('heartbeat', receipt)
