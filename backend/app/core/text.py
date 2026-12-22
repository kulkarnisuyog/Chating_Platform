"""Plain text shared by profiles and device labels."""

import regex

# Permit join controls within text, but never count them as visible content.
UNSAFE = regex.compile(r"[\p{Bidi_Control}\p{Cc}\p{Cs}\p{Zl}\p{Zp}]")
VISIBLE = regex.compile(
    r"(?V1)[[\p{Letter}\p{Number}\p{Punctuation}\p{Symbol}]--[\p{Default_Ignorable_Code_Point}\u2800]]"
)


def plain_text(value: str) -> str:
    if UNSAFE.search(value) or not VISIBLE.search(value):
        raise ValueError("A visible, single-line value is required")
    return value.strip()
