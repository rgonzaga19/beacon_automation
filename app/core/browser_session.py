"""Beacon API authentication shared by the direct HTTP clients.

The module name is retained for compatibility with the existing API layers,
but Beabots no longer creates or manages a browser session. Authentication is
performed directly against Beacon's OAuth2 token endpoint.
"""

import sys
import time
import hashlib
from threading import RLock
from contextlib import contextmanager
from contextvars import ContextVar

import requests

from app.core.logger import logger


BEACON_URLS = {
    "s2": "https://beacon-s2.bizbox.ph/",
    "s4": "https://beacon-s4.bizbox.ph/",
}

_auth_context = ContextVar("beabots_auth_context", default=None)
_auth_tokens = {}
_auth_failures = {}
_http_sessions = {}
_http_sessions_lock = RLock()

# Beacon's token endpoint intermittently returns 5xx responses. Retrying a
# password-token request is safe because it only issues credentials.
TOKEN_RETRY_DELAYS = (1, 3)
TRANSIENT_TOKEN_STATUSES = {429, 500, 502, 503, 504}


def http_request(method, url, **kwargs):
    """Keep routing cookies per account/login, with domain-scoped cookie handling.

    Serialize access because requests.Session is mutable. Authentication headers
    remain request-local so they are never installed globally on the session.
    No automatic retries are added, especially for writes.
    """
    context_key = _context_key()
    identity = auth_context_key(load_login_settings(), context_key)
    with _http_sessions_lock:
        key = (context_key, identity)
        entry = _http_sessions.get(key)
        if entry is None:
            entry = (requests.Session(), RLock())
            _http_sessions[key] = entry
        session, lock = entry
        lock.acquire()
    try:
        return session.request(method, url, **kwargs)
    finally:
        lock.release()


def auth_context_key(settings, user_key=None):
    """Return a cache key scoped to one Beabots user and Beacon login."""
    settings = settings or {}
    identity = "|".join(
        str(part or "")
        for part in (
            user_key or "legacy",
            settings.get("server", "s4"),
            settings.get("username", ""),
            settings.get("password", ""),
        )
    )
    digest = hashlib.sha256(identity.encode("utf-8")).hexdigest()[:16]
    return f"{user_key or 'legacy'}:{settings.get('server', 's4')}:{digest}"


def load_login_settings():
    """Return Beacon settings bound to this job, if any."""
    context = _auth_context.get()
    return dict(context.get("settings", {})) if context is not None else {}


def _context_key():
    context = _auth_context.get()
    if context is None:
        return "legacy"
    return context.get("key") or "legacy"


@contextmanager
def use_auth_context(settings, key=None):
    """Bind Beacon credentials to the current thread/context."""
    token = _auth_context.set({
        "key": key or auth_context_key(settings),
        "settings": dict(settings),
    })
    try:
        yield
    finally:
        _auth_context.reset(token)


def _get_beacon_url(server=None):
    """Return the Beacon URL selected in the user's settings."""
    if server is None:
        settings = load_login_settings()
        server = settings.get("server", "s4")
    return BEACON_URLS.get(server, BEACON_URLS["s4"])


def login_via_api(username, password, server=None):
    """Authenticate against Beacon's OAuth2 password-token endpoint."""
    settings = load_login_settings()
    settings.update(username=username, password=password)
    if server is not None:
        settings["server"] = server
    with use_auth_context(settings, key=_context_key()):
        # Visit the landing page first, as a browser does, to establish ARR affinity
        # before asking a backend instance to issue the token.
        try:
            landing = http_request("GET", _get_beacon_url(server), timeout=15)
            if not landing.ok:
                logger.warning(
                    f"Beacon landing page returned HTTP {landing.status_code}; "
                    "continuing with token login."
                )
        except requests.RequestException:
            logger.warning("Beacon landing page unavailable; continuing with token login.")
        for attempt in range(len(TOKEN_RETRY_DELAYS) + 1):
            try:
                response = http_request("POST",
                    _get_beacon_url(server).rstrip("/") + "/token",
                    data={
                        "grant_type": "password",
                        "username": username,
                        "password": password,
                    },
                    headers={"Content-Type": "application/x-www-form-urlencoded"},
                    timeout=15,
                )
            except requests.RequestException as exc:
                if attempt >= len(TOKEN_RETRY_DELAYS):
                    raise
                delay = TOKEN_RETRY_DELAYS[attempt]
                logger.warning(
                    f"Beacon token request failed ({exc}); retrying in {delay}s."
                )
                time.sleep(delay)
                continue

            if (
                response.status_code in TRANSIENT_TOKEN_STATUSES
                and attempt < len(TOKEN_RETRY_DELAYS)
            ):
                delay = TOKEN_RETRY_DELAYS[attempt]
                logger.warning(
                    f"Beacon token endpoint returned HTTP {response.status_code}; "
                    f"retrying in {delay}s."
                )
                time.sleep(delay)
                continue

            response.raise_for_status()
            return response.json()


def get_current_user_information(server=None):
    """Return the current user using the same token and routing cookies."""
    token = (_auth_tokens.get(_context_key()) or {}).get("access_token")
    response = http_request("GET",
        _get_beacon_url(server).rstrip("/") + "/api/Account/GetCurrentUserInformation",
        headers={"Authorization": f"Bearer {token}"} if token else {},
        timeout=15,
    )
    response.raise_for_status()
    return response.json()


def _store_auth_token(token_data):
    """Cache an API token and the user ID returned with it."""
    _auth_tokens[_context_key()] = {
        "access_token": token_data.get("access_token"),
        "refresh_token": token_data.get("refresh_token"),
        "token_type": token_data.get("token_type", "bearer"),
        "expires_in": token_data.get("expires_in"),
        "user_id": token_data.get("Id"),
        "issued_at": time.time(),
    }
    _auth_failures.pop(_context_key(), None)


def _configured_user_id():
    settings = load_login_settings()
    for key in ("beacon_user_id", "user_id", "Id", "id"):
        value = settings.get(key)
        if value not in (None, ""):
            return str(value)
    return None


def _cache_keys_to_invalidate(cache_key):
    if cache_key is not None:
        return {cache_key}

    context_key = _context_key()
    if context_key != "legacy":
        return {context_key}

    return None


def invalidate_auth_token(cache_key=None):
    """Discard cached authentication after credentials or server change."""
    keys_to_invalidate = _cache_keys_to_invalidate(cache_key)
    with _http_sessions_lock:
        for session_key in list(_http_sessions):
            if keys_to_invalidate is None or session_key[0] in keys_to_invalidate:
                session, lock = _http_sessions.pop(session_key)
                with lock:
                    session.close()
    if keys_to_invalidate is None:
        _auth_tokens.clear()
        _auth_failures.clear()
    else:
        for key in keys_to_invalidate:
            _auth_tokens.pop(key, None)
            _auth_failures.pop(key, None)

    for module_name, cache_names in {
        "app.api.cf2": ("_client_id_cache",),
        "app.api.beacon": (
            "_client_id_cache",
            "_transmittal_cache",
            "_claims_cache",
            "_claim_cache",
            "_cf4_cache",
            "_medicine_search_cache",
        ),
        "app.api.soa": ("_client_ids_cache",),
    }.items():
        module = sys.modules.get(module_name)
        if module is None:
            continue
        for cache_name in cache_names:
            if hasattr(module, cache_name):
                cache = getattr(module, cache_name)
                if isinstance(cache, dict):
                    if keys_to_invalidate is None:
                        cache.clear()
                    else:
                        for context_key in keys_to_invalidate:
                            cache.pop(context_key, None)
                            for key in list(cache):
                                if (
                                    isinstance(key, tuple)
                                    and key
                                    and key[0] == context_key
                                ):
                                    cache.pop(key, None)
                elif keys_to_invalidate is None:
                    setattr(module, cache_name, None)
                else:
                    for key in list(keys_to_invalidate):
                        if cache == key:
                            setattr(module, cache_name, None)
                            break


def _auth_failure_cooldown(exc):
    """Cache credential failures longer than transient network/5xx failures."""
    response = getattr(exc, "response", None)
    status_code = getattr(response, "status_code", None)
    if status_code in (400, 401, 403):
        return 300
    if status_code == 429:
        return 60
    return 15


def _ensure_auth_token(username=None, password=None):
    """Return a valid cached token or obtain a fresh one from Beacon."""
    context_key = _context_key()
    auth_token = _auth_tokens.get(context_key)
    if auth_token is not None:
        issued_at = auth_token.get("issued_at", 0)
        expires_in = auth_token.get("expires_in") or 0
        if time.time() < issued_at + max(expires_in - 60, 0):
            return auth_token.get("access_token")

    failure = _auth_failures.get(context_key)
    if failure and time.time() < failure.get("retry_after", 0):
        return None

    if username is None or password is None:
        settings = load_login_settings()
        username = settings.get("username", "")
        password = settings.get("password", "")

    try:
        token_data = login_via_api(
            username,
            password,
            server=load_login_settings().get("server", "s4"),
        )
    except Exception as exc:
        _auth_failures[context_key] = {
            "retry_after": time.time() + _auth_failure_cooldown(exc),
            "error": str(exc),
        }
        raise

    _store_auth_token(token_data)
    return _auth_tokens[context_key].get("access_token")


def get_auth_token():
    """Return a Beacon bearer token, or ``None`` when login fails."""
    try:
        return _ensure_auth_token()
    except Exception as exc:
        logger.warning(f"get_auth_token(): could not obtain a token ({exc}).")
        return None


def require_auth_token():
    """Prevent API clients from proceeding anonymously after login failure."""
    token = _ensure_auth_token()
    if not token:
        failure = _auth_failures.get(_context_key()) or {}
        detail = failure.get("error") or "login returned no access token"
        raise RuntimeError(f"Beacon authentication unavailable: {detail}")
    return token


def get_user_id():
    """Return Beacon's user ID from the current OAuth2 token response."""
    try:
        _ensure_auth_token()
    except Exception as exc:
        logger.warning(f"get_user_id(): could not obtain a token ({exc}).")

    auth_token = _auth_tokens.get(_context_key())
    token_user_id = auth_token.get("user_id") if auth_token else None
    if token_user_id:
        return token_user_id

    configured_user_id = _configured_user_id()
    if configured_user_id:
        return configured_user_id

    try:
        current_user = get_current_user_information(
            server=load_login_settings().get("server", "s4")
        )
    except Exception as exc:
        logger.warning(f"get_user_id(): current user lookup failed ({exc}).")
        return None

    user_id = current_user.get("id") if isinstance(current_user, dict) else None
    return str(user_id) if user_id not in (None, "") else None
