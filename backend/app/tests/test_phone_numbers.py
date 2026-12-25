import pytest

from app.schemas.auth import to_indian_e164


@pytest.mark.parametrize("typed", [
    "9876543210",
    "+919876543210",
    "+91 98765 43210",
    " +91-98765-43210 ",
    "+91 (98765) 43210",
    "919876543210",
    "0091 98765 43210",
    "098765 43210",
    "+91 098765 43210",
])
def test_ten_digits_or_country_code_become_e164(typed):
    assert to_indian_e164(typed) == "+919876543210"


@pytest.mark.parametrize("typed", [
    "",
    "12345",
    "5876543210",  # Indian mobile numbers start with 6 to 9.
    "98765432101",
    "+44 7911 123456",
    "+9100000000000",  # The placeholder number of an administrator without a phone.
    "phone 9876543210",
    "९८७६५४३२१०",  # Only ASCII digits are accepted.
])
def test_other_input_is_left_for_the_format_check_to_reject(typed):
    assert to_indian_e164(typed) == typed.strip()
