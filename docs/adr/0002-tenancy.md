# ADR 0002 — Tenancy model

- Status: accepted
- Date: 2026-11-24

## Decision
The hierarchy is **user → workspace → brands**. The workspace is the isolation boundary, and agencies keep several brands in one workspace.

- Every tenant-owned table has `workspace_id NOT NULL` with an index on it.
- The service layer filters every query by the caller's `workspace_id`. Routers never build queries.
- An access to another workspace's resource returns **404**, not 403, so the resource's existence doesn't leak. A wrong role inside your own workspace returns **403**.
- RAG retrieval filters on `workspace_id` and `brand_id` **inside the database query**, never after the results come back.
- Agent tools take `workspace_id` from workflow state, never from LLM output.

## Consequences
A cross-tenant test (user B gets 404 on user A's brand) is required in Phase 2, and every later module copies it.
