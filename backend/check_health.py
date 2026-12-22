"""Exercise Nginx routes or the internal readiness socket."""

import socket
import sys
from http.client import HTTPConnection
from urllib.error import HTTPError
from urllib.request import urlopen


def check(url: str, expected: int) -> None:
    try:
        response = urlopen(url, timeout=8)
    except HTTPError as error:
        response = error  # 503 is an expected response while Redis is down.
    with response:
        print(f"{url} {response.status}", flush=True)
        if response.status != expected or not response.headers.get("X-Request-ID", "").strip():
            raise SystemExit(f"Expected HTTP {expected} and a request ID from {url}")


def check_socket():
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as stream:
        stream.settimeout(3)
        stream.connect("/run/relay/api.sock")
        conn = HTTPConnection("localhost")
        conn.sock = stream
        conn.request("GET", "/health/ready")
        if conn.getresponse().status != 200:
            raise SystemExit(1)


if __name__ == "__main__":
    if sys.argv[1] == "socket":
        check_socket()
    else:
        with urlopen("http://nginx:8080/", timeout=8) as page:
            if page.status != 200 or "text/html" not in page.headers["Content-Type"]:
                raise SystemExit("Nginx web route failed")
        check("http://nginx:8080/health/live", 200)
        check("http://nginx:8080/health/ready", int(sys.argv[1]))
