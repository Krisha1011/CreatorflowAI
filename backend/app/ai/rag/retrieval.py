"""Brand-scoped vector retrieval.

The workspace_id + brand_id filter is part of the SQL query itself (never applied
after the fact), so another brand's chunks can't reach a prompt (ADR 0002).
"""

import uuid
from dataclasses import dataclass

from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.rag.embeddings import get_embedder
from app.modules.knowledge.models import KnowledgeChunk, KnowledgeDocument


@dataclass
class Retrieved:
    chunk_id: uuid.UUID
    document_id: uuid.UUID
    filename: str
    doc_type: str
    section: str | None
    page: int | None
    score: float  # cosine similarity, 1 = identical
    text: str


async def retrieve(
    session: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    brand_id: uuid.UUID,
    query: str,
    k: int = 6,
    doc_types: list[str] | None = None,
    exclude_flagged: bool = False,
) -> list[Retrieved]:
    [vector] = await get_embedder().embed([query], task="query")
    # HNSW + a WHERE filter can return fewer than k rows; pgvector >= 0.8 iterative
    # scans keep searching until enough rows pass the filter.
    await session.execute(text("SET LOCAL hnsw.iterative_scan = relaxed_order"))
    await session.execute(text("SET LOCAL hnsw.ef_search = 100"))
    distance = KnowledgeChunk.embedding.cosine_distance(vector)
    stmt = (
        select(KnowledgeChunk, KnowledgeDocument.filename, distance.label("distance"))
        .join(KnowledgeDocument, KnowledgeDocument.id == KnowledgeChunk.document_id)
        .where(
            KnowledgeChunk.workspace_id == workspace_id,
            KnowledgeChunk.brand_id == brand_id,
            KnowledgeChunk.embedding.is_not(None),
            KnowledgeDocument.deleted_at.is_(None),
            KnowledgeDocument.status == "ready",
        )
        .order_by(distance)
        .limit(k)
    )
    if doc_types:
        stmt = stmt.where(KnowledgeChunk.doc_type.in_(doc_types))
    if exclude_flagged:
        stmt = stmt.where(KnowledgeDocument.flagged_injection.is_(False))
    rows = (await session.execute(stmt)).all()
    return [
        Retrieved(
            chunk_id=c.id,
            document_id=c.document_id,
            filename=filename,
            doc_type=c.doc_type,
            section=c.section,
            page=c.page,
            score=round(1 - float(dist), 4),
            text=c.text,
        )
        for c, filename, dist in rows
    ]
