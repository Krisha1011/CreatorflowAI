# ADR 0004 — LLM provider and vector store

- Status: accepted (embeddings decided 2026-11-24)
- Date: 2026-11-24

## Decision
1. **Generation, routing, judging and vision use Anthropic Claude**, called through our own `LLMProvider` interface (`generate_structured`, `stream_text`). Agent code never imports a vendor SDK, so the provider can be swapped (e.g. OpenAI, as named in the original brief) by adding one adapter.
   - The default model is configured by `LLM_MODEL`. A smaller/cheaper model can be set for the supervisor and judge.
2. **Vector store: pgvector inside PostgreSQL 16** with an HNSW index. That is one less service than FAISS/Qdrant, and it lets brand/workspace filters run in the same SQL query.
3. **Embeddings: Google `gemini-embedding-001` at 768 dimensions** (Anthropic has no embeddings API). Vectors are truncated to 768 dims and L2-normalised, with `RETRIEVAL_DOCUMENT` / `RETRIEVAL_QUERY` task types. Behind an `Embedder` interface (`app/ai/rag/embeddings.py`); a deterministic offline embedder is used in tests. The model name is stored with every chunk so the corpus can be re-embedded later. Measured on the demo set: hit@5 1.00, MRR 0.92 (`docs/eval/retrieval.md`).
4. **Generation LLM: Gemini for now** (no Claude API key is available yet); Claude stays a drop-in adapter for Phase 4.
5. **Budget:** `LLM_MONTHLY_BUDGET_USD` caps spend, and every call is logged to `llm_calls` (tokens, cost estimate, latency).

## Consequences
Structured outputs use Pydantic models converted to JSON schema, with one "repair" retry when validation fails.
