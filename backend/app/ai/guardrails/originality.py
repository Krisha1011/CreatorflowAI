"""Originality check: our drafts must not copy what competitors posted, nor name them.

- Error when a draft shares a run of RUN_WORDS or more words with a stored competitor
  caption, or when most of its word triples appear in one (a light rewording of it).
- Warning when a draft names a competitor we follow or tags its handle.

Plain word matching (no model), so the result is the same every time and explains itself.
"""

import re
from dataclasses import dataclass, field

RUN_WORDS = 8  # this many words in a row from a competitor caption = copied
SHINGLE = 3  # word triples for the "reworded" test
REWORDED = 0.6  # share of our triples found in one caption
MIN_WORDS = 12  # too short to judge as reworded
_WORD = re.compile(r"[a-z0-9']+")


@dataclass
class Originals:
    captions: list[tuple[str, str]] = field(default_factory=list)  # (caption, username)
    names: list[tuple[str, str]] = field(default_factory=list)  # (username, display name)


def words(text: str) -> list[str]:
    """Lowercase words, hashtags and mentions dropped (they're checked separately)."""
    clean = re.sub(r"[#@][\w.]+", " ", text.lower().replace("’", "'"))  # noqa: RUF001 (curly apostrophe)
    return _WORD.findall(clean)


def _grams(ws: list[str], n: int) -> set[tuple[str, ...]]:
    return {tuple(ws[i : i + n]) for i in range(len(ws) - n + 1)}


def copied(draft: str, caption: str) -> str | None:
    """The copied words if the draft takes RUN_WORDS in a row from the caption, or the
    reason if it's a light rewording of it; None if it's original."""
    ours, theirs = words(draft), words(caption)
    if len(ours) >= RUN_WORDS and len(theirs) >= RUN_WORDS:
        runs = _grams(theirs, RUN_WORDS)
        for i in range(len(ours) - RUN_WORDS + 1):
            if tuple(ours[i : i + RUN_WORDS]) in runs:
                return "“" + " ".join(ours[i : i + RUN_WORDS]) + "…”"
    if len(ours) >= MIN_WORDS and len(theirs) >= SHINGLE:
        mine = _grams(ours, SHINGLE)
        if mine and len(mine & _grams(theirs, SHINGLE)) / len(mine) >= REWORDED:
            return "most of its wording"
    return None


def named(text: str, names: list[tuple[str, str]]) -> str | None:
    """The competitor a draft names or tags, if any."""
    low = text.lower()
    for username, name in names:
        if username and re.search(rf"@{re.escape(username.lower())}(?![\w.])", low):
            return f"@{username}"
        for n in {username.lower(), name.strip().lower()}:
            if len(n) >= 4 and re.search(rf"(?<![\w@#]){re.escape(n)}(?!\w)", low):
                return name or f"@{username}"
    return None
