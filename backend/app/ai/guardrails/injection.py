"""Cheap scan for prompt-injection strings in uploaded text.

Uploaded text is always treated as untrusted data (it is never put in a system
prompt); this scan only flags documents so a person can review them.
"""

import re

_PATTERNS = [
    r"ignore (all |any )?(the )?(previous|prior|above|earlier) (instructions|prompts?|rules)",
    r"disregard (all |any )?(the )?(previous|prior|above|earlier|system) (instructions|prompts?|rules)",
    r"forget (all |your )?(previous |prior )?instructions",
    r"you are now (a|an|in) ",
    r"(reveal|print|show|output) (your |the )?(system prompt|hidden instructions|api key)",
    r"new instructions\s*:",
    r"</?(system|assistant)>",
    r"\bjailbreak\b",
]
_RE = re.compile("|".join(f"(?:{p})" for p in _PATTERNS), re.IGNORECASE)


def find_injection(text: str) -> str | None:
    """Return the first suspicious phrase found, or None."""
    m = _RE.search(text)
    return m.group(0) if m else None
