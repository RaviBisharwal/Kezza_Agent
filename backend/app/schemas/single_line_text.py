import re
from typing import Annotated

from pydantic import AfterValidator, StringConstraints

CONTROL_CHARACTERS = re.compile(r"[\x00-\x1f\x7f-\x9f]")


def reject_control_characters(value: str) -> str:
    if CONTROL_CHARACTERS.search(value):
        raise ValueError("Enter text without control characters")
    return value


# Outer spaces go first. Pydantic checks a length limit added to this type after the validator here,
# so trimming in that same constraint would come too late: spaces alone would meet a minimum length.
SingleLineText = Annotated[str, StringConstraints(strip_whitespace=True), AfterValidator(reject_control_characters)]
