"""Originality check: our drafts must not copy what competitors posted, nor name them.

- Error when a draft shares a run of RUN_WORDS or more words with a stored competitor
  caption, or when most of its word triples appear in one (a light rewording of it).
- Warning when a draft names a competitor we follow or tags its handle.

Plain word matching (no model), so the result is the same every time and explains itself.
Words are read in any script (Hindi, Tamil, accented Latin...); in scripts written without
spaces (Chinese, Japanese) each character counts as a word.
"""

import re
import unicodedata
from dataclasses import dataclass, field

RUN_WORDS = 8  # this many words in a row from a competitor caption = copied
SHINGLE = 3  # word triples for the "reworded" test
REWORDED = 0.6  # share of our triples found in one caption
MIN_WORDS = 12  # too short to judge as reworded
_TAG = re.compile(r"[#@][^\s#@]+")


@dataclass
class Originals:
    captions: list[tuple[str, str]] = field(default_factory=list)  # (caption, username)
    names: list[tuple[str, str]] = field(default_factory=list)  # (username, display name)


def _fold(text: str) -> str:
    """Same letters, same text: NFKC (full-width, ligatures) and case-folded."""
    return unicodedata.normalize("NFKC", text).casefold().replace("’", "'")  # noqa: RUF001 (curly apostrophe)


def words(text: str) -> list[str]:
    """Words in any script, folded; hashtags and mentions dropped (checked separately).
    A word is a run of letters, digits and combining marks (Devanagari vowel signs are
    marks), or an apostrophe inside one."""
    out: list[str] = []
    cur: list[str] = []
    for ch in _TAG.sub(" ", _fold(text)) + " ":
        kind = unicodedata.category(ch)[0]
        if kind == "L" and unicodedata.east_asian_width(ch) in ("W", "F"):
            if cur:
                out.append("".join(cur))
                cur = []
            out.append(ch)  # Chinese, Japanese: one character, one word
        elif kind in "LNM" or (ch == "'" and cur):
            cur.append(ch)
        elif cur:
            out.append("".join(cur).strip("'"))
            cur = []
    return [w for w in out if w]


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
    low = _fold(text)
    for username, name in names:
        if username and re.search(rf"@{re.escape(_fold(username))}(?![\w.])", low):
            return f"@{username}"
        # The name as a word, or as a hashtag (#nike tags the brand too).
        for n in {_fold(username), _fold(name.strip())}:
            if len(n) >= 4 and re.search(rf"(?<![\w@]){re.escape(n)}(?!\w)", low):
                return name or f"@{username}"
    return None
