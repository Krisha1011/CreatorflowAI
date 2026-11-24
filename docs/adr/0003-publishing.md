# ADR 0003 — Publishing is simulated

- Status: accepted
- Date: 2026-11-24

## Context
The real Instagram/LinkedIn publishing APIs require app review, which won't finish within the month.

## Decision
A `Publisher` interface (`publish(item) -> PublishResult(external_id, url)`) gets a `SimulatedPublisher` implementation. It writes a fake external id and URL, and later the seeded metrics. A real integration can be added behind the same interface without changing callers.

The UI labels simulated posts clearly.

## Consequences
Analytics run on seeded data (`source = 'seeded'`). Real platform OAuth tokens (Stretch) must be encrypted at rest and never sent to the frontend or the LLM.
