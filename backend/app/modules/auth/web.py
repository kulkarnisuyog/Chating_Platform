from fastapi import Depends, Header, HTTPException, Request, Response
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.modules.auth.tokens import Grant, unauthorized


def require_origin(request: Request, x_relay_csrf: str | None = Header(None)):
    expected = request.app.state.auth.settings.web_origin
    if (request.headers.getlist("origin") != [expected]
            or x_relay_csrf != "1" or len(request.headers.getlist("x-relay-csrf")) != 1):
        raise HTTPException(403, "Invalid origin or CSRF header")


def cookie_options(request: Request):
    secure = request.app.state.auth.settings.web_origin.startswith("https://")
    return dict(key="__Host-relay_refresh" if secure else "relay_refresh",
                path="/" if secure else "/api/v1/auth",
                secure=secure, httponly=True, samesite="strict")


def refresh_cookie(request: Request):
    return request.cookies.get(cookie_options(request)["key"], "")


def deliver(request: Request, response: Response, grant: Grant):
    response.set_cookie(value=grant.refresh, max_age=grant.max_age, **cookie_options(request))
    return grant.public


def bearer(request: Request, credentials: HTTPAuthorizationCredentials | None = Depends(
    HTTPBearer(auto_error=False)
)) -> str:
    if credentials is None or len(request.headers.getlist("authorization")) != 1:
        raise unauthorized()
    return credentials.credentials
