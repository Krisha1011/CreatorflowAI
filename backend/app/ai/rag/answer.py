"""Answer a question from a brand's knowledge base (retrieve → grounded generation).

Retrieved text is untrusted: it goes only into the user turn, wrapped in a
<retrieved_context> block with markup neutralised, never into the system
instruction. Documents flagged for prompt injection are left out of answers.
"""

import uuid
from dataclasses import dataclass, field
from pathlib import Path
from string import Template

from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.llm.provider import get_llm
from app.ai.rag.retrieval import Retrieved, retrieve

PROMPT_VERSION = "knowledge_answer/v1"
_PROMPT = Template(
    (Path(__file__).resolve().parents[1] / "llm" / "prompts" / "knowledge_answer_v1.md").read_text(
        encoding="utf-8"
    )
)
NOT_FOUND = "I couldn't find that in this brand's documents."
NO_DOCUMENTS = "This brand has no ready documents yet. Upload files in the Knowledge tab first."

# Gemini structured-output schema (OpenAPI subset).
ANSWER_SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "found": {"type": "BOOLEAN"},
        "answer": {"type": "STRING"},
        "sources": {"type": "ARRAY", "items": {"type": "INTEGER"}},
    },
    "required": ["found", "answer", "sources"],
    "propertyOrdering": ["found", "answer", "sources"],
}


@dataclass
class Answer:
    answer: str
    found: bool
    model: str | None
    prompt_version: str
    passages: list[Retrieved] = field(default_factory=list)
    cited: set[int] = field(default_factory=set)  # 1-based passage numbers


def _neutralise(text: str) -> str:
    """Stop passage text from closing or faking our tags."""
    return text.replace("<", "&lt;").replace(">", "&gt;")


def context_block(passages: list[Retrieved]) -> str:
    """Numbered passages (S1, S2...) inside <retrieved_context>, markup neutralised."""
    blocks = []
    for i, p in enumerate(passages, 1):
        where = p.section or "-"
        if p.page:
            where = f"{where}, page {p.page}"
        blocks.append(
            f'<source id="S{i}" file="{_neutralise(p.filename)}" section="{_neutralise(where)}">\n'
            f"{_neutralise(p.text)}\n</source>"
        )
    return "<retrieved_context>\n" + "\n".join(blocks) + "\n</retrieved_context>"


def build_user_prompt(question: str, passages: list[Retrieved]) -> str:
    return f"{context_block(passages)}\n\nQuestion: {question.strip()}"


async def answer_question(
    session: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    brand_id: uuid.UUID,
    brand_name: str,
    question: str,
    k: int = 5,
) -> Answer:
    passages = await retrieve(
        session,
        workspace_id=workspace_id,
        brand_id=brand_id,
        query=question,
        k=k,
        exclude_flagged=True,
    )
    if not passages:
        return Answer(NO_DOCUMENTS, False, None, PROMPT_VERSION)

    llm = get_llm()
    result = await llm.generate_json(
        system=_PROMPT.safe_substitute(brand=brand_name),
        user=build_user_prompt(question, passages),
        schema=ANSWER_SCHEMA,
    )
    found = bool(result.data.get("found"))
    text = str(result.data.get("answer") or "").strip() or NOT_FOUND
    # Keep only citations that point at a passage we actually sent.
    cited = {
        int(n)
        for n in result.data.get("sources") or []
        if isinstance(n, int) and 1 <= n <= len(passages)
    }
    if not found:
        text, cited = NOT_FOUND, set()
    return Answer(text, found, result.model, PROMPT_VERSION, passages, cited)
