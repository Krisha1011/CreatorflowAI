import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

DocType = Literal["guideline", "product", "faq", "past_post"]
KnowledgeStatus = Literal["uploaded", "extracting", "chunking", "embedding", "ready", "failed"]


class KnowledgeDocumentRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    brand_id: uuid.UUID
    filename: str
    mime_type: str
    size_bytes: int
    doc_type: DocType
    status: KnowledgeStatus
    chunk_count: int
    error: str | None
    flagged_injection: bool
    created_at: datetime


class KnowledgeList(BaseModel):
    items: list[KnowledgeDocumentRead]
    next_cursor: str | None = None


class SearchIn(BaseModel):
    query: str = Field(min_length=2, max_length=500)
    k: int = Field(default=5, ge=1, le=20)
    doc_types: list[DocType] | None = None


class RetrievedChunkRead(BaseModel):
    chunk_id: uuid.UUID
    document_id: uuid.UUID
    filename: str
    doc_type: DocType
    section: str | None
    page: int | None
    score: float
    text: str


class SearchOut(BaseModel):
    items: list[RetrievedChunkRead]


class AskIn(BaseModel):
    question: str = Field(min_length=3, max_length=500)
    k: int = Field(default=5, ge=1, le=10)


class AskSource(RetrievedChunkRead):
    n: int  # passage number, as cited in the answer: [S1], [S2] ...
    cited: bool


class AskOut(BaseModel):
    answer: str
    found: bool
    model: str | None
    prompt_version: str
    sources: list[AskSource]
