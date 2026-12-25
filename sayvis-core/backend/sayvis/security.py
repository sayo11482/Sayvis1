"""Password, session and CSRF primitives for a single-owner installation."""

from collections import defaultdict, deque
import hashlib
import hmac
import secrets
import threading
import time


SCRYPT_N = 1 << 15
SCRYPT_R = 8
SCRYPT_P = 1


def password_hash(password: str, salt_hex: str | None = None) -> tuple[str, str]:
    salt = bytes.fromhex(salt_hex) if salt_hex else secrets.token_bytes(16)
    digest = hashlib.scrypt(
        password.encode("utf-8"), salt=salt, n=SCRYPT_N, r=SCRYPT_R, p=SCRYPT_P,
        dklen=32, maxmem=64 * 1024 * 1024,
    )
    return salt.hex(), digest.hex()


def verify_password(password: str, salt: str, expected: str) -> bool:
    try:
        _, actual = password_hash(password, salt)
        return hmac.compare_digest(actual, expected)
    except (ValueError, TypeError):
        return False


def new_session_token() -> str:
    return secrets.token_urlsafe(32)


def session_hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def csrf_for_session(token: str) -> str:
    # Only a client with the HttpOnly session cookie can obtain this value via
    # the same-origin status endpoint. The raw session is never returned in JSON.
    return hmac.new(token.encode("utf-8"), b"sayvis-csrf-v1", hashlib.sha256).hexdigest()


class LoginLimiter:
    """Small process-local brute-force brake; not a distributed production limiter."""

    def __init__(self, maximum: int = 8, period: int = 15 * 60):
        self.maximum = maximum
        self.period = period
        self._attempts: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def _prune(self, key: str, now: float) -> deque[float]:
        items = self._attempts[key]
        while items and items[0] <= now - self.period:
            items.popleft()
        return items

    def allowed(self, key: str) -> bool:
        with self._lock:
            return len(self._prune(key, time.monotonic())) < self.maximum

    def failed(self, key: str) -> None:
        with self._lock:
            self._prune(key, time.monotonic()).append(time.monotonic())

    def clear(self, key: str) -> None:
        with self._lock:
            self._attempts.pop(key, None)
