import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, File, Form, Response, UploadFile

from app.api.deps import Ctx, SessionDep, WorkspaceCtx, require_role
from app.core.config import get_settings
from app.core.errors import AppError
from app.modules.knowledge import service
from app.modules.knowledge.schemas import (
    AskIn,
    AskOut,
    AskSource,
    DocType,
    KnowledgeDocumentRead,
    KnowledgeList,
    RetrievedChunkRead,
    SearchIn,
    SearchOut,
)
from app.modules.workspaces.models import OWNER_ONLY

router = APIRouter(tags=["knowledge"])

BrandAdmin = Annotated[
    WorkspaceCtx,
    # Brand documents are the owner's: everyone else can search and ask, not change.
    Depends(require_role(OWNER_ONLY, "Only the workspace owner can change brand documents")),
]


@router.get("/brands/{brand_id}/knowledge", response_model=KnowledgeList)
async def list_knowledge(brand_id: uuid.UUID, session: SessionDep, ctx: Ctx) -> KnowledgeList:
    docs = await service.list_documents(session, ctx.workspace_id, brand_id)
    return KnowledgeList(items=[KnowledgeDocumentRead.model_validate(d) for d in docs])


@router.post("/brands/{brand_id}/knowledge", response_model=KnowledgeDocumentRead, status_code=202)
async def upload_knowledge(
    brand_id: uuid.UUID,
    session: SessionDep,
    ctx: BrandAdmin,
    file: Annotated[UploadFile, File()],
    doc_type: Annotated[DocType, Form()] = "guideline",
) -> KnowledgeDocumentRead:
    limit = get_settings().knowledge_max_bytes
    data = await file.read(limit + 1)  # never buffer more than limit + 1 bytes
    if len(data) > limit:
        raise AppError(413, "file_too_large", "Files must be 10 MB or smaller")
    doc = await service.upload(
        session,
        workspace_id=ctx.workspace_id,
        user_id=ctx.user.id,
        brand_id=brand_id,
        filename=file.filename or "upload",
        data=data,
        doc_type=doc_type,
    )
    return KnowledgeDocumentRead.model_validate(doc)


@router.delete("/knowledge/{doc_id}", status_code=204)
async def delete_knowledge(doc_id: uuid.UUID, session: SessionDep, ctx: BrandAdmin) -> Response:
    await service.delete_document(session, ctx.workspace_id, ctx.user.id, doc_id)
    return Response(status_code=204)


@router.post("/brands/{brand_id}/knowledge/search", response_model=SearchOut)
async def search_knowledge(
    brand_id: uuid.UUID, data: SearchIn, session: SessionDep, ctx: Ctx
) -> SearchOut:
    hits = await service.search(
        session, ctx.workspace_id, brand_id, data.query, data.k, list(data.doc_types or [])
    )
    return SearchOut(items=[RetrievedChunkRead(text=h.page_content, **h.metadata) for h in hits])


@router.post("/brands/{brand_id}/knowledge/ask", response_model=AskOut)
async def ask_knowledge(brand_id: uuid.UUID, data: AskIn, session: SessionDep, ctx: Ctx) -> AskOut:
    """Answer a question using only this brand's documents, with cited sources."""
    a = await service.ask(session, ctx.workspace_id, brand_id, data.question, data.k)
    return AskOut(
        answer=a.answer,
        found=a.found,
        model=a.model,
        prompt_version=a.prompt_version,
        sources=[
            AskSource(
                n=i,
                cited=i in a.cited,
                chunk_id=p.chunk_id,
                document_id=p.document_id,
                filename=p.filename,
                doc_type=p.doc_type,
                section=p.section,
                page=p.page,
                score=p.score,
                text=p.text,
            )
            for i, p in enumerate(a.passages, 1)
        ],
    )
