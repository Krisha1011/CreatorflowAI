"""LangChain RAG pipeline: load → split → embed, plus a brand-scoped retriever.

- Loading: PyMuPDF for PDFs (one Document per page), python-docx for DOCX,
  plain UTF-8 for TXT/MD. Each becomes a LangChain `Document` with metadata.
- Splitting: `RecursiveCharacterTextSplitter`, chunk_size=300 WORDS,
  chunk_overlap=50 WORDS (length measured in words, not characters).
- Embedding: Gemini `gemini-embedding-001` (768-d) through a LangChain
  `Embeddings` adapter over our provider (keeps task types + normalisation).
- Retrieval: semantic (dense) similarity search via `BrandRetriever`, a LangChain
  `BaseRetriever` whose SQL always filters workspace + brand (ADR 0002). We keep our
  own pgvector table rather than LangChain's PGVector store, whose JSON-metadata
  filtering and own tables would weaken that guarantee.
"""

import asyncio
import io
import re
import uuid
from bisect import bisect_right
from collections.abc import Iterator
from typing import Any

import pymupdf
from docx import Document as DocxDocument
from langchain_core.callbacks import (
    AsyncCallbackManagerForRetrieverRun,
    CallbackManagerForRetrieverRun,
)
from langchain_core.document_loaders import BaseLoader
from langchain_core.documents import Document
from langchain_core.embeddings import Embeddings
from langchain_core.retrievers import BaseRetriever
from langchain_text_splitters import RecursiveCharacterTextSplitter
from pydantic import ConfigDict
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.rag.embeddings import Embedder, get_embedder
from app.ai.rag.extract import UnsupportedFile

CHUNK_SIZE_WORDS = 300
CHUNK_OVERLAP_WORDS = 50
_MD_HEADING = re.compile(r"^#{1,6}\s+(.+?)\s*#*\s*$", re.MULTILINE)


def word_count(text: str) -> int:
    return len(text.split())


def approx_tokens(text: str) -> int:
    """~4 characters per token; stored per chunk for budgeting prompts later."""
    return max(1, len(text) // 4)


# ---------------------------------------------------------------- loading
class BrandFileLoader(BaseLoader):
    """Loads an uploaded file (bytes) into LangChain Documents."""

    def __init__(self, kind: str, data: bytes, metadata: dict[str, object] | None = None) -> None:
        self.kind = kind
        self.data = data
        self.metadata = metadata or {}

    def lazy_load(self) -> Iterator[Document]:
        if self.kind == "pdf":
            yield from self._pdf()
        elif self.kind == "docx":
            yield Document(page_content=self._docx(), metadata={**self.metadata, "page": None})
        else:
            yield Document(
                page_content=self.data.decode("utf-8"), metadata={**self.metadata, "page": None}
            )

    def _pdf(self) -> Iterator[Document]:
        try:
            # PyMuPDF's bundled type hints are incomplete; treat the handle as Any.
            doc: Any = pymupdf.open(stream=self.data, filetype="pdf")  # type: ignore[no-untyped-call]
        except Exception as exc:  # PyMuPDF raises its own FileDataError types
            raise UnsupportedFile(f"Couldn't read the PDF: {exc}") from exc
        with doc:
            for page in doc:
                # sort=True orders text blocks top-left to bottom-right (better reading order).
                text = page.get_text("text", sort=True).strip()
                yield Document(
                    page_content=text, metadata={**self.metadata, "page": page.number + 1}
                )

    def _docx(self) -> str:
        d = DocxDocument(io.BytesIO(self.data))
        lines: list[str] = []
        for p in d.paragraphs:
            text = p.text.strip()
            if not text:
                continue
            style = (p.style.name if p.style is not None else "") or ""
            if style.lower().startswith("heading"):
                level = "".join(ch for ch in style if ch.isdigit()) or "2"
                lines.append(f"{'#' * min(int(level), 6)} {text}")
            else:
                lines.append(text)
        for table in d.tables:
            for row in table.rows:
                lines.append(" | ".join(c.text.strip() for c in row.cells))
        return "\n\n".join(lines)


# ---------------------------------------------------------------- splitting
def make_splitter() -> RecursiveCharacterTextSplitter:
    return RecursiveCharacterTextSplitter(
        chunk_size=CHUNK_SIZE_WORDS,
        chunk_overlap=CHUNK_OVERLAP_WORDS,
        length_function=word_count,  # sizes are in words, as specified
        add_start_index=True,
    )


def _nearest_heading(text: str, start: int) -> str | None:
    """Label a chunk with the last markdown heading above it (for citations only)."""
    headings = [(m.start(), m.group(1).strip()) for m in _MD_HEADING.finditer(text)]
    if not headings:
        return None
    i = bisect_right([pos for pos, _ in headings], start)
    # A chunk that starts with a heading belongs to that heading.
    first_line = text[start : start + 200].lstrip().splitlines()[:1]
    m = _MD_HEADING.match(first_line[0]) if first_line else None
    if m:
        return m.group(1).strip()
    return headings[i - 1][1] if i else None


def split_documents(docs: list[Document]) -> list[Document]:
    """Recursive split; each chunk keeps page + gets a `section` label for citations."""
    splitter = make_splitter()
    chunks: list[Document] = []
    for doc in docs:
        if not doc.page_content.strip():
            continue
        for c in splitter.split_documents([doc]):
            start = int(c.metadata.get("start_index", 0))
            c.metadata["section"] = _nearest_heading(doc.page_content, start)
            chunks.append(c)
    return chunks


# ---------------------------------------------------------------- embeddings
class GeminiLangChainEmbeddings(Embeddings):
    """LangChain `Embeddings` over our provider (Gemini 768-d, document/query task types)."""

    def __init__(self, embedder: Embedder | None = None) -> None:
        self.embedder = embedder or get_embedder()

    @property
    def model_name(self) -> str:
        return self.embedder.model_name

    async def aembed_documents(self, texts: list[str]) -> list[list[float]]:
        return await self.embedder.embed(texts, task="document")

    async def aembed_query(self, text: str) -> list[float]:
        [v] = await self.embedder.embed([text], task="query")
        return v

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        return asyncio.run(self.aembed_documents(texts))

    def embed_query(self, text: str) -> list[float]:
        return asyncio.run(self.aembed_query(text))


# ---------------------------------------------------------------- retrieval
class BrandRetriever(BaseRetriever):
    """Semantic retriever over one brand's chunks; usable in LangChain chains (Phase 4)."""

    model_config = ConfigDict(arbitrary_types_allowed=True)

    session: AsyncSession
    workspace_id: uuid.UUID
    brand_id: uuid.UUID
    k: int = 5
    doc_types: list[str] | None = None

    async def _aget_relevant_documents(
        self, query: str, *, run_manager: AsyncCallbackManagerForRetrieverRun
    ) -> list[Document]:
        from app.ai.rag.retrieval import retrieve  # avoid an import cycle

        hits = await retrieve(
            self.session,
            workspace_id=self.workspace_id,
            brand_id=self.brand_id,
            query=query,
            k=self.k,
            doc_types=self.doc_types,
        )
        return [
            Document(
                page_content=h.text,
                metadata={
                    "chunk_id": str(h.chunk_id),
                    "document_id": str(h.document_id),
                    "filename": h.filename,
                    "doc_type": h.doc_type,
                    "section": h.section,
                    "page": h.page,
                    "score": h.score,
                },
            )
            for h in hits
        ]

    def _get_relevant_documents(
        self, query: str, *, run_manager: CallbackManagerForRetrieverRun
    ) -> list[Document]:
        raise NotImplementedError("BrandRetriever is async-only; use ainvoke().")
