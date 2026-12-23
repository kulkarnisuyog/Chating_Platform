"""Compare the address FastAPI uses with this client's actual TCP source."""

import json
import os
import sys
from http.cookies import SimpleCookie

from check_health import Gateway


def probe(spoof):
    conn = Gateway()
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
    conn = Gateway()
    body = json.dumps({"phone": f"+120255501{index:02d}"})
    headers = {"Content-Type": "application/json", "X-Forwarded-For": f"192.0.2.{index}"}
    conn.request("POST", "/api/v1/auth/otp/request", body, headers)
    response = conn.getresponse()
    assert response.status == expected, (response.status, expected)
    response.read()
    conn.close()


def check_https_session():
    origin = os.environ["WEB_ORIGIN"]

    def post(path, body, expected, cookie="", site=origin):
        headers = {"Content-Type": "application/json", "X-Relay-CSRF": "1", "Origin": site}
        if cookie:
            headers["Cookie"] = cookie
        conn = Gateway()
        try:
            conn.request("POST", "/api/v1/auth/" + path, json.dumps(body), headers)
            response = conn.getresponse()
            assert response.status == expected, (path, response.status)
            return response.read(), response.getheader("Set-Cookie", "")
        finally:
            conn.close()

    phone = "+12025550112"
    challenge = json.loads(post("otp/request", {"phone": phone}, 202)[0])
    _, header = post("otp/verify", {
        "phone": phone, "challenge_id": challenge["challenge_id"], "code": challenge["development_otp"]
    }, 200)
    token = SimpleCookie(header)["__Host-relay_refresh"]
    assert token["secure"] and token["httponly"] and token["samesite"].lower() == "strict"
    assert token["path"] == "/" and not token["domain"]
    cookie = f"{token.key}={token.value}"
    post("refresh", {}, 403, cookie, "https://unrelated.invalid")
    _, rotated = post("refresh", {}, 200, cookie)
    assert SimpleCookie(rotated)[token.key].value != token.value


if __name__ == "__main__":
    source = probe(False)
    assert probe(True) == source
    if sys.argv[1:] == ["first"]:
        for index in range(10):
            check_quota(index, 202)
        check_quota(10, 429)
    elif sys.argv[1:] == ["second"]:
        check_quota(11, 202)
        check_https_session()
    print(source)
