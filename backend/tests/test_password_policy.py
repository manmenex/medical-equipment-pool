"""The password rules (Owner decision 2026-11-29, option ข), as pure functions.

No DB, no HTTP. End-to-end wiring lives in test_auth.py.
"""
import pytest

from app.services.password_policy import (
    MAXIMUM_PASSWORD_BYTES,
    MINIMUM_PASSWORD_LENGTH,
    CommonPasswordError,
    PasswordContainsIdentifierError,
    RepetitivePasswordError,
    WeakPasswordError,
    validate_password,
)

GOOD = "harbour7lantern"


def test_the_baseline_password_is_accepted():
    validate_password(GOOD)


@pytest.mark.parametrize("password", ["", "a1b2c"])
def test_too_short_is_refused(password):
    with pytest.raises(WeakPasswordError):
        validate_password(password)


def test_six_characters_is_accepted():
    assert len("harbor") == MINIMUM_PASSWORD_LENGTH
    validate_password("harbor")


def test_the_hashing_limit_is_enforced_in_bytes():
    validate_password("x1" * 36)  # 72 bytes
    with pytest.raises(WeakPasswordError):
        validate_password("x1" * 36 + "y")
    # Thai is 3 bytes per character: 24 fit, 25 do not.
    validate_password("ก" * 12 + "ข" * 12)
    with pytest.raises(WeakPasswordError):
        validate_password("ก" * 12 + "ข" * 13)


@pytest.mark.parametrize(
    "password",
    [
        pytest.param("รหัสผ่านของฉัน", id="thai"),
        pytest.param("harbour lantern", id="internal-space"),
        pytest.param(" harbour7 ", id="surrounding-spaces"),
        pytest.param("harbour!7", id="symbol"),
        pytest.param("harbourlantern", id="no-digit"),
        pytest.param("harbour", id="letters-only"),
        pytest.param("HARBOUR", id="uppercase-only"),
        pytest.param("907142", id="digits-only-not-a-run"),
        pytest.param("ward01", id="formerly-blocked-variation"),
        pytest.param("P@ssw0rd", id="formerly-blocked-leetspeak"),
        pytest.param("password1", id="common-word-plus-digit"),
        pytest.param("aa11aa", id="few-distinct-characters"),
        pytest.param("abcd12", id="short-letter-run"),
    ],
)
def test_any_characters_are_accepted(password):
    validate_password(password)


@pytest.mark.parametrize(
    "password",
    [
        "123456", "1234567", "12345678", "123456789", "111111", "000000",
        "password", "PASSWORD", "Password", "qwerty", "QWERTY", "abc123",
        "ABC123", "654321", "123123", "admin", "Admin",
    ],
)
def test_common_passwords_are_refused_case_insensitively(password):
    # "admin" is 5 characters; pad via the length rule being checked first.
    if len(password) < MINIMUM_PASSWORD_LENGTH:
        with pytest.raises(WeakPasswordError):
            validate_password(password)
        return
    with pytest.raises((CommonPasswordError, RepetitivePasswordError)):
        validate_password(password)


@pytest.mark.parametrize("password", ["password", "PassWord", "qwerty", "abc123", "123123"])
def test_common_list_hits_raise_the_common_error(password):
    with pytest.raises(CommonPasswordError):
        validate_password(password)


@pytest.mark.parametrize("password", ["aaaaaa", "111111", "000000", "ก" * 8, "      "])
def test_a_single_repeated_character_is_refused(password):
    with pytest.raises(RepetitivePasswordError):
        validate_password(password)


@pytest.mark.parametrize("password", ["123456", "234567", "012345", "654321", "987654", "23456789"])
def test_simple_digit_runs_are_refused(password):
    with pytest.raises(RepetitivePasswordError):
        validate_password(password)


def test_the_blocklist_is_exact_not_fuzzy():
    validate_password("password12")
    validate_password("p4ssword")
    validate_password("qwerty7")


@pytest.mark.parametrize(
    "password",
    ["BME001", "bme001", " BME001 ", "Somchai Jaidee", "SOMCHAI JAIDEE", "somchai@hospital.local"],
)
def test_the_employee_code_or_name_is_refused(password):
    with pytest.raises(PasswordContainsIdentifierError):
        validate_password(
            password,
            identifiers=("BME001", "Somchai Jaidee", "somchai@hospital.local"),
        )


def test_thai_name_equal_is_refused():
    with pytest.raises(PasswordContainsIdentifierError):
        validate_password("สมชาย ใจดี", identifiers=("EMP9", "สมชาย ใจดี"))


def test_identifier_only_matters_when_equal():
    validate_password("BME001x", identifiers=("BME001", "Somchai Jaidee"))
    validate_password("somchai2540", identifiers=("BME001", "Somchai Jaidee"))


def test_identifiers_are_optional_and_none_is_tolerated():
    validate_password(GOOD)
    validate_password(GOOD, identifiers=(None, "", "BME001"))
