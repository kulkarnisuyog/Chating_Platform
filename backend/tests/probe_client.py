"""Compare the address FastAPI uses with this client's actual TCP source."""

import json
import sys
from http.client import HTTPConnection


def probe(spoof):
    conn = HTTPConnection("nginx", 8080, timeout=8)
    conn.putrequest("GET", "/api/v1/ingress-probe")
    if spoof:
        for value in ("192.0.2.99", "2001:db8::42"):
            conn.putheader("X-Forwarded-For", value)
            conn.putheader("X-Real-IP", value)
            conn.putheader("Forwarded", "for=" + value)
    conn.endheaders()
    source = conn.sock.getsockname()[0]
    response = conn.getresponse()
    assert response.status == 200, response.status
    result = json.load(response)
    conn.close()
    assert result == {"ip": source, "xff": [source], "real": [], "forwarded": []}, result
    return source


def check_quota(index, expected):
    conn = HTTPConnection("nginx", 8080, timeout=8)
    body = json.dumps({"phone": f"+120255501{index:02d}"})
    headers = {"Content-Type": "application/json", "X-Forwarded-For": f"192.0.2.{index}"}
    conn.request("POST", "/api/v1/auth/otp/request", body, headers)
    response = conn.getresponse()
    assert response.status == expected, (response.status, expected)
    response.read()
    conn.close()


if __name__ == "__main__":
    source = probe(False)
    assert probe(True) == source
    if sys.argv[1:] == ["first"]:
        for index in range(10):
            check_quota(index, 202)
        check_quota(10, 429)
    elif sys.argv[1:] == ["second"]:
        check_quota(11, 202)
    print(source)
