"""Execute send_booking_confirmation through the authenticated owning web service."""


def run(client, receipt):
    client.post('send_booking_confirmation', receipt)
