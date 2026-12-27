"""The password rules, in one place, as pure functions.

Owner decision 2026-11-29 (option ข, docs/DECISION_LOG.md): the earlier rules
were too hard -- users forgot passwords and wrote them down. The policy is now
deliberately small:

  * length: at least 6 characters, and at most 72 bytes (bcrypt's own limit,
    not a policy choice -- bcrypt.hashpw raises above 72 bytes);
  * any characters at all (Thai, spaces, symbols); no character-class rules;
  * reject only VERY easy passwords: an exact match on a small list of the
    most common ones, a single repeated character, a plain ascending or
    descending digit run, and the account's own employee code or name.

There is intentionally no fuzzy matching ("slight variation", leetspeak,
digit stripping). Existing passwords are never re-validated: this runs only
when a password is being set.
"""
from collections.abc import Iterable

from app.core.exceptions import DomainError


class WeakPasswordError(DomainError):
    """Structural: too short, or over bcrypt's byte limit."""

    code = "WEAK_PASSWORD"
    status_code = 400


class RepetitivePasswordError(DomainError):
    """One repeated character, or a simple digit run such as 123456."""

    code = "PASSWORD_TOO_REPETITIVE"
    status_code = 400


class CommonPasswordError(DomainError):
    """Exactly one of the most common passwords."""

    code = "PASSWORD_TOO_COMMON"
    status_code = 400


class PasswordContainsIdentifierError(DomainError):
    """Equal to the account's own employee code or name."""

    code = "PASSWORD_CONTAINS_IDENTIFIER"
    status_code = 400


# Owner decision (2026-11-29).
MINIMUM_PASSWORD_LENGTH = 6

# NOT a policy choice: bcrypt.hashpw raises ValueError above 72 bytes.
MAXIMUM_PASSWORD_BYTES = 72

# Exact, case-insensitive matches only. The previous list held no Thai
# entries, so none are added here.
_COMMON_PASSWORDS = frozenset(
    {
        "123456", "1234567", "12345678", "123456789", "1234567890",
        "111111", "000000", "654321", "123123", "112233", "121212",
        "password", "qwerty", "abc123", "admin", "12345", "iloveyou",
    }
)


def _is_digit_run(password: str) -> bool:
    """All ASCII digits, each one more (or each one less) than the last."""
    if len(password) < 2 or not (password.isascii() and password.isdigit()):
        return False
    steps = {int(b) - int(a) for a, b in zip(password, password[1:])}
    return steps == {1} or steps == {-1}


def validate_password(new_password: str, *, identifiers: Iterable[str | None] = ()) -> None:
    """Raises the specific DomainError for the first rule the password fails.

    `identifiers` is the account's own employee code, name (and email);
    passing nothing skips only the identifier rule.
    """
    if not new_password or len(new_password) < MINIMUM_PASSWORD_LENGTH:
        raise WeakPasswordError(
            f"New password must be at least {MINIMUM_PASSWORD_LENGTH} characters long."
        )
    if len(new_password.encode("utf-8")) > MAXIMUM_PASSWORD_BYTES:
        raise WeakPasswordError(
            f"New password must be at most {MAXIMUM_PASSWORD_BYTES} bytes when encoded as "
            "UTF-8 (Thai characters take 3 bytes each). This is a limit of the password "
            "hashing algorithm, not a policy choice."
        )

    if len(set(new_password)) == 1:
        raise RepetitivePasswordError("New password must not be a single character repeated.")
    if _is_digit_run(new_password):
        raise RepetitivePasswordError(
            "New password must not be a simple run of digits such as 123456 or 654321."
        )

    lowered = new_password.casefold()
    if lowered in _COMMON_PASSWORDS:
        raise CommonPasswordError(
            "New password is one of the most commonly used passwords. Choose another."
        )

    for identifier in identifiers:
        if identifier and lowered.strip() == identifier.strip().casefold():
            raise PasswordContainsIdentifierError(
                "New password must not be the same as your employee code or name."
            )
