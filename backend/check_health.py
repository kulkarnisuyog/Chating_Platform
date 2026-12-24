"""Exercise Nginx routes or the internal readiness socket."""

import socket
import ssl
import sys
from http.client import HTTPConnection

class Gateway(HTTPConnection):
    """Use the Compose service address with the actual TLS name and Host."""

    def __init__(self):
        super().__init__("localhost", 8080, timeout=8)

    def connect(self):
        context = ssl.create_default_context(cafile="/run/frape-ca/root.crt")
        with socket.create_connection(("nginx", 8080), timeout=self.timeout) as raw:
            self.sock = context.wrap_socket(raw, server_hostname=self.host)


def check(path: str, expected: int) -> None:
    conn = Gateway()
    try:
        conn.request("GET", path)
        with conn.getresponse() as response:
            print(f"HTTPS {path} {response.status}", flush=True)
            if response.status != expected:
                raise SystemExit(f"Expected HTTP {expected} from {path}")
            if path == "/":
                if "text/html" not in response.headers.get("Content-Type", ""):
                    raise SystemExit("Nginx web route failed")
            elif not response.headers.get("X-Request-ID", "").strip():
                raise SystemExit("Missing request ID")
    finally:
        conn.close()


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
        check("/", 200)
        check("/health/live", 200)
        check("/health/ready", int(sys.argv[1]))
