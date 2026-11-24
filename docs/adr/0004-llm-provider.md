# ADR 0004 — LLM provider and vector store

- Status: accepted (embeddings: open)
- Date: 2026-11-24

## Decision
1. **Generation, routing, judging and vision use Anthropic Claude**, called through our own `LLMProvider` interface (`generate_structured`, `stream_text`). Agent code never imports a vendor SDK, so the provider can be swapped (e.g. OpenAI, as named in the original brief) by adding one adapter.
   - The default model is configured by `LLM_MODEL`. A smaller/cheaper model can be set for the supervisor and judge.
2. **Vector store: pgvector inside PostgreSQL 16** with an HNSW index. That is one less service than FAISS/Qdrant, and it lets brand/workspace filters run in the same SQL query.
3. **Embeddings: still to decide (before Phase 3).** Anthropic has no embeddings API. The options are Voyage AI, OpenAI `text-embedding-3-small`, or a local model (e.g. fastembed/bge-small). The model name is stored with every vector so the corpus can be re-embedded later.
4. **Budget:** `LLM_MONTHLY_BUDGET_USD` caps spend, and every call is logged to `llm_calls` (tokens, cost estimate, latency).

## Consequences
Structured outputs use Pydantic models converted to JSON schema, with one "repair" retry when validation fails.
