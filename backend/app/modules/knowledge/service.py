"""Knowledge ingestion: upload → extract → scan → chunk → embed → index (per brand)."""

import hashlib
import logging
import re
import uuid
from datetime import UTC, datetime

from langchain_core.documents import Document
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.guardrails.injection import find_injection
from app.ai.llm.provider import LLMError
from app.ai.rag.answer import Answer, answer_question
from app.ai.rag.embeddings import EmbeddingError
from app.ai.rag.extract import ALLOWED, UnsupportedFile, detect_kind
from app.ai.rag.pipeline import (
    BrandFileLoader,
    BrandRetriever,
    GeminiLangChainEmbeddings,
    approx_tokens,
    split_documents,
)
from app.core.audit import audit
from app.core.config import get_settings
from app.core.errors import AppError
from app.core.storage import get_store
from app.modules.brands.service import get_brand
from app.modules.jobs import service as jobs
from app.modules.knowledge.models import KnowledgeChunk, KnowledgeDocument

log = logging.getLogger(__name__)

NOT_FOUND = AppError(404, "not_found", "Document not found")


def _safe_name(name: str) -> str:
    name = name.replace("\\", "/").rsplit("/", 1)[-1]
    return re.sub(r"[^A-Za-z0-9._-]+", "_", name)[:120] or "file"


async def list_documents(
    session: AsyncSession, workspace_id: uuid.UUID, brand_id: uuid.UUID
) -> list[KnowledgeDocument]:
    await get_brand(session, workspace_id, brand_id)
    rows = await session.scalars(
        select(KnowledgeDocument)
        .where(
            KnowledgeDocument.workspace_id == workspace_id,
            KnowledgeDocument.brand_id == brand_id,
            KnowledgeDocument.deleted_at.is_(None),
        )
        .order_by(KnowledgeDocument.created_at.desc())
    )
    return list(rows.all())


async def upload(
    session: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
    brand_id: uuid.UUID,
    filename: str,
    data: bytes,
    doc_type: str,
) -> KnowledgeDocument:
    await get_brand(session, workspace_id, brand_id)
    if len(data) > get_settings().knowledge_max_bytes:
        raise AppError(413, "file_too_large", "Files must be 10 MB or smaller")
    if not data:
        raise AppError(422, "empty_file", "The file is empty")
    try:
        kind = detect_kind(filename, data)
    except UnsupportedFile as exc:
        raise AppError(415, "unsupported_type", str(exc)) from None

    sha = hashlib.sha256(data).hexdigest()
    dupe = await session.scalar(
        select(KnowledgeDocument.id).where(
            KnowledgeDocument.brand_id == brand_id,
            KnowledgeDocument.sha256 == sha,
            KnowledgeDocument.deleted_at.is_(None),
        )
    )
    if dupe:
        raise AppError(409, "duplicate", "This file is already in the brand's knowledge base")

    doc_id = uuid.uuid4()
    key = f"workspaces/{workspace_id}/brands/{brand_id}/knowledge/{doc_id}/{_safe_name(filename)}"
    await get_store().put(key, data, ALLOWED[kind])
    doc = KnowledgeDocument(
        id=doc_id,
        workspace_id=workspace_id,
        brand_id=brand_id,
        filename=filename[:255],
        mime_type=ALLOWED[kind],
        size_bytes=len(data),
        sha256=sha,
        storage_key=key,
        doc_type=doc_type,
        status="uploaded",
        created_by=user_id,
    )
    session.add(doc)
    audit(
        session,
        actor_id=user_id,
        workspace_id=workspace_id,
        action="upload",
        entity="knowledge_document",
        entity_id=doc_id,
        diff={"filename": filename, "doc_type": doc_type},
    )
    await session.commit()
    try:
        await jobs.enqueue(
            session,
            workspace_id=workspace_id,
            user_id=user_id,
            job_type="ingest_document",
            function="ingest_document_job",
            document_id=str(doc_id),
        )
    except AppError:
        doc.status, doc.error = "failed", "Couldn't queue processing. Delete and upload again."
        await session.commit()
        raise
    await session.refresh(doc)
    return doc


async def delete_document(
    session: AsyncSession, workspace_id: uuid.UUID, user_id: uuid.UUID, doc_id: uuid.UUID
) -> None:
    doc = await session.scalar(
        select(KnowledgeDocument).where(
            KnowledgeDocument.id == doc_id,
            KnowledgeDocument.workspace_id == workspace_id,
            KnowledgeDocument.deleted_at.is_(None),
        )
    )
    if not doc:
        raise NOT_FOUND
    doc.deleted_at = datetime.now(UTC)
    await session.execute(delete(KnowledgeChunk).where(KnowledgeChunk.document_id == doc.id))
    audit(
        session,
        actor_id=user_id,
        workspace_id=workspace_id,
        action="delete",
        entity="knowledge_document",
        entity_id=doc.id,
    )
    await session.commit()
    try:
        await get_store().delete(doc.storage_key)
    except Exception:  # the DB row is gone either way; storage cleanup is best effort
        log.warning("could not delete object %s", doc.storage_key)


async def _set_status(session: AsyncSession, doc: KnowledgeDocument, status: str) -> None:
    doc.status = status
    await session.commit()


async def run_ingestion(session: AsyncSession, doc_id: uuid.UUID) -> KnowledgeDocument:
    """The worker's pipeline. Idempotent: re-running replaces the document's chunks."""
    doc = await session.get(KnowledgeDocument, doc_id)
    if not doc or doc.deleted_at is not None:
        raise NOT_FOUND
    try:
        await _set_status(session, doc, "extracting")
        data = await get_store().get(doc.storage_key)
        kind = detect_kind(doc.filename, data)
        pages = BrandFileLoader(kind, data, {"filename": doc.filename}).load()
        full_text = "\n\n".join(p.page_content for p in pages).strip()
        if not full_text:
            raise UnsupportedFile(
                "No text found. Scanned PDFs (images of text) aren't supported yet."
            )
        doc.extracted_text = full_text
        doc.flagged_injection = find_injection(full_text) is not None

        await _set_status(session, doc, "chunking")
        chunks = split_documents(pages)

        await _set_status(session, doc, "embedding")
        embeddings = GeminiLangChainEmbeddings()
        vectors = await embeddings.aembed_documents([c.page_content for c in chunks])

        await session.execute(delete(KnowledgeChunk).where(KnowledgeChunk.document_id == doc.id))
        for i, (c, v) in enumerate(zip(chunks, vectors, strict=True)):
            section = c.metadata.get("section")
            session.add(
                KnowledgeChunk(
                    workspace_id=doc.workspace_id,
                    brand_id=doc.brand_id,
                    document_id=doc.id,
                    chunk_index=i,
                    text=c.page_content,
                    section=str(section)[:300] if section else None,
                    page=c.metadata.get("page"),
                    doc_type=doc.doc_type,
                    token_count=approx_tokens(c.page_content),
                    embedding=v,
                    embedding_model=embeddings.model_name,
                )
            )
        doc.chunk_count = len(chunks)
        doc.error = None
        doc.status = "ready"
        await session.commit()
    except (UnsupportedFile, EmbeddingError) as exc:
        await session.rollback()
        doc.status, doc.error = "failed", str(exc)[:500]
        await session.commit()
    except Exception:
        log.exception("ingestion failed for %s", doc_id)
        await session.rollback()
        doc.status, doc.error = "failed", "Processing failed unexpectedly. Try uploading again."
        await session.commit()
    return doc


async def search(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    brand_id: uuid.UUID,
    query: str,
    k: int,
    doc_types: list[str] | None,
) -> list[Document]:
    """Semantic search through the LangChain retriever (brand-scoped in SQL)."""
    await get_brand(session, workspace_id, brand_id)
    retriever = BrandRetriever(
        session=session,
        workspace_id=workspace_id,
        brand_id=brand_id,
        k=k,
        doc_types=doc_types or None,
    )
    try:
        return await retriever.ainvoke(query)
    except EmbeddingError as exc:
        raise AppError(503, "embeddings_unavailable", str(exc)) from None


async def ask(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    brand_id: uuid.UUID,
    question: str,
    k: int,
) -> Answer:
    """Grounded answer from this brand's documents (retrieve, then Gemini)."""
    brand = await get_brand(session, workspace_id, brand_id)
    try:
        return await answer_question(
            session,
            workspace_id=workspace_id,
            brand_id=brand_id,
            brand_name=brand.name,
            question=question,
            k=k,
        )
    except EmbeddingError as exc:
        raise AppError(503, "embeddings_unavailable", str(exc)) from None
    except LLMError as exc:
        raise AppError(503, "llm_unavailable", str(exc)) from None
