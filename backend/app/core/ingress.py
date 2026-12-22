"""The API listens only on a Unix socket mounted by Nginx."""

from ipaddress import ip_address

from fastapi import HTTPException, Request


def client_ip(request: Request) -> str:
    # Uvicorn supplies no TCP peer on the private Unix socket. Never trust
    # forwarding headers if someone launches a TCP listener instead.
    if request.client is not None:
        return str(ip_address(request.client.host))
    values = request.headers.getlist("x-forwarded-for")
    if len(values) == 1 and "%" not in values[0]:
        try:
            return str(ip_address(values[0]))
        except ValueError:
            pass
    raise HTTPException(400, "Missing or invalid proxy address")
