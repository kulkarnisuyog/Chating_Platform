"""Exercise both HTTP routes from the Compose network without host tools."""

import sys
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


if __name__ == "__main__":
    readiness = int(sys.argv[1])
    check("http://api:8000/health/live", 200)
    check("http://api:8000/health/ready", readiness)
    check("http://web:3000/health/ready", readiness)
