import re
from typing import Annotated

from pydantic import AfterValidator

CONTROL_CHARACTERS = re.compile(r"[\x00-\x1f\x7f-\x9f]")


def reject_control_characters(value: str) -> str:
    if CONTROL_CHARACTERS.search(value):
        raise ValueError("Enter text without control characters")
    return value


SingleLineText = Annotated[str, AfterValidator(reject_control_characters)]
