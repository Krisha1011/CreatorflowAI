"""Heading-aware chunking: split on markdown headings first, then pack paragraphs.

Token counts are approximated as characters / 4 (good enough for sizing; no tokenizer dep).
Target ~600 tokens per chunk with ~80 tokens of overlap, as the plan specifies.
"""

import re
from dataclasses import dataclass

from app.ai.rag.extract import Section

TARGET_TOKENS = 600
OVERLAP_TOKENS = 80
CHARS_PER_TOKEN = 4

_HEADING = re.compile(r"^(#{1,6})\s+(.+?)\s*#*\s*$", re.MULTILINE)
# FAQ-style "Q: ..." lines act as level-6 headings, so each Q&A pair is its own chunk.
_FAQ_Q = re.compile(r"^(?:Q|Question)\s*[:.]\s*(.+?)\s*$", re.MULTILINE | re.IGNORECASE)


def approx_tokens(text: str) -> int:
    return max(1, len(text) // CHARS_PER_TOKEN)


@dataclass
class Chunk:
    text: str
    section: str | None
    page: int | None
    token_count: int


def _split_by_headings(text: str) -> list[tuple[str | None, str]]:
    """[(heading path, body)] — heading path like 'Voice' or 'Guidelines > Voice'."""
    if not _HEADING.search(text) and len(_FAQ_Q.findall(text)) >= 2:
        text = _FAQ_Q.sub(lambda m: f"###### {m.group(1)}", text)
    matches = list(_HEADING.finditer(text))
    if not matches:
        return [(None, text)]
    out: list[tuple[str | None, str]] = []
    preamble = text[: matches[0].start()].strip()
    # A lone title line before the first section is noise as its own chunk.
    is_title_line = len(preamble) <= 80 and len(preamble.splitlines()) == 1
    if preamble and not is_title_line:
        out.append((None, preamble))
    stack: list[tuple[int, str]] = []
    for i, m in enumerate(matches):
        level, title = len(m.group(1)), m.group(2).strip()
        stack = [(lv, t) for lv, t in stack if lv < level] + [(level, title)]
        end = matches[i + 1].start() if i + 1 < len(matches) else len(text)
        body = text[m.end() : end]
        if not body.strip():
            continue  # a heading with no body of its own (e.g. the document title)
        path = " > ".join(t for _, t in stack[-2:])
        out.append((path, f"{title}\n{body}"))
    return out


def _pack(paragraphs: list[str], max_chars: int, overlap_chars: int) -> list[str]:
    chunks: list[str] = []
    current = ""
    for para in paragraphs:
        # A single oversized paragraph is hard-split.
        while len(para) > max_chars:
            cut = para.rfind(" ", 0, max_chars)
            cut = cut if cut > max_chars // 2 else max_chars
            if current:
                chunks.append(current)
                current = ""
            chunks.append(para[:cut].strip())
            para = para[cut:].strip()
        candidate = f"{current}\n\n{para}" if current else para
        if len(candidate) > max_chars and current:
            chunks.append(current)
            tail = current[-overlap_chars:]
            tail = tail[tail.find(" ") + 1 :] if " " in tail else tail
            current = f"{tail}\n\n{para}"
        else:
            current = candidate
    if current.strip():
        chunks.append(current)
    return [c.strip() for c in chunks if c.strip()]


def chunk_sections(
    sections: list[Section],
    target_tokens: int = TARGET_TOKENS,
    overlap_tokens: int = OVERLAP_TOKENS,
) -> list[Chunk]:
    max_chars = target_tokens * CHARS_PER_TOKEN
    overlap_chars = overlap_tokens * CHARS_PER_TOKEN
    out: list[Chunk] = []
    for sec in sections:
        if not sec.text.strip():
            continue
        for heading, body in _split_by_headings(sec.text):
            paragraphs = [p.strip() for p in re.split(r"\n\s*\n", body) if p.strip()]
            for text in _pack(paragraphs, max_chars, overlap_chars):
                label = heading or sec.heading
                # Prefix the heading so the chunk embeds with its context.
                full = (
                    f"{label}\n{text}"
                    if label and not text.startswith(label.split(" > ")[-1])
                    else text
                )
                out.append(
                    Chunk(text=full, section=label, page=sec.page, token_count=approx_tokens(full))
                )
    return out
