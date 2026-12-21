import base64
import hashlib
import hmac
import json
import os
import time

from inventory.errors import ApiError


def _b64(value):
    return base64.urlsafe_b64encode(value).decode().rstrip("=")


def _unb64(value):
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))


def hash_password(password, iterations):
    salt = os.urandom(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, iterations)
    return "pbkdf2_sha256$%s$%s$%s" % (iterations, _b64(salt), _b64(digest))


def verify_password(password, stored):
    try:
        algorithm, rounds, salt_b64, digest_b64 = stored.split("$")
        if algorithm != "pbkdf2_sha256":
            return False
        digest = hashlib.pbkdf2_hmac("sha256", password.encode(), _unb64(salt_b64), int(rounds))
        return hmac.compare_digest(digest, _unb64(digest_b64))
    except (TypeError, ValueError):
        return False


def make_token(user_id, secret, ttl=12 * 60 * 60):
    payload = {"sub": user_id, "exp": int(time.time()) + ttl}
    body = _b64(json.dumps(payload, separators=(",", ":")).encode())
    signature = hmac.new(secret.encode(), body.encode(), hashlib.sha256).hexdigest()
    return "{}.{}".format(body, signature)


def read_user_id(token, secret):
    if not isinstance(token, str) or token.count(".") != 1:
        raise ApiError(401, "Sign in again.")
    body, signature = token.split(".")
    expected = hmac.new(secret.encode(), body.encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, signature):
        raise ApiError(401, "Sign in again.")
    try:
        payload = json.loads(_unb64(body))
        if int(payload.get("exp", 0)) < time.time():
            raise ApiError(401, "Your session expired. Sign in again.")
        subject = payload.get("sub")
        if not isinstance(subject, str) or not subject:
            raise ApiError(401, "Sign in again.")
        return subject
    except ApiError:
        raise
    except (TypeError, ValueError, json.JSONDecodeError):
        raise ApiError(401, "Sign in again.")
