"""Retrieval eval: 20 questions over the Ember & Wick demo documents.

Runs the real pipeline (extract → chunk → embed with the configured provider) and
ranks chunks by cosine similarity, the same measure the database query uses.
A question is a hit@k when any of the top-k chunks contains its expected answer.

    uv run python -m app.ai.evals.retrieval_eval            # writes docs/eval/retrieval.{json,md}

Exit code 1 when hit@5 < 0.8 (the Phase 3 target), so CI or `make eval` can gate on it.
"""

import asyncio
import json
import sys
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

from langchain_core.documents import Document

from app.ai.rag.extract import detect_kind
from app.ai.rag.pipeline import (
    CHUNK_OVERLAP_WORDS,
    CHUNK_SIZE_WORDS,
    BrandFileLoader,
    GeminiLangChainEmbeddings,
    split_documents,
)

ROOT = Path(__file__).resolve().parents[4]  # repo root (creatorflow/)
DOCS = ROOT / "docs" / "demo"
OUT = ROOT / "docs" / "eval"
FILES = {
    "ember-and-wick-guidelines.md": "guideline",
    "ember-and-wick-product-catalog.md": "product",
    "ember-and-wick-faq.txt": "faq",
}
TARGET_HIT_AT_5 = 0.8


@dataclass
class Case:
    question: str
    expect: str  # substring that must appear in a retrieved chunk (case-insensitive)


CASES = [
    Case("What claims must we never make about our candles?", "cures anxiety"),
    Case("How long does the Jasmine Courtyard candle burn?", "Jasmine Courtyard"),
    Case("How much does the Kesar Mithai candle cost?", "Kesar Mithai"),
    Case("What wax are the candles made from?", "soy and coconut wax"),
    Case("How many days does delivery take?", "working days"),
    Case("Can customers outside India order?", "pan-India only"),
    Case("What is the minimum order for a cafe or hotel?", "Minimum order is 25"),
    Case("What is the return policy?", "within 7 days"),
    Case("My candle is tunnelling, what should I do?", "tunnelling"),
    Case("What safety reminder must burning-tips posts include?", "Trim the wick to 5 mm"),
    Case("How many emojis can a post use?", "Light emoji use"),
    Case("Which hashtags should every post include?", "#EmberAndWick"),
    Case("What calls to action do we use?", "Gift a glow"),
    Case("What should our photos look like?", "terracotta"),
    Case("What comes in the Diya Glow Festive Box?", "floating diyas"),
    Case("Do you sell candles without fragrance?", "Lotus Bloom"),
    Case("When is shipping free?", "Free shipping above"),
    Case("What is the last date to order for the festive season?", "order by 20 December"),
    Case("Who started the company?", "founded by two friends"),
    Case("Which words are banned in our captions?", "toxic-free"),
]


def cosine(a: list[float], b: list[float]) -> float:
    return sum(x * y for x, y in zip(a, b, strict=True))  # vectors are L2-normalised


async def run(k_values: tuple[int, ...] = (1, 3, 5)) -> dict[str, object]:
    chunks: list[tuple[str, Document]] = []
    for name in FILES:
        data = (DOCS / name).read_bytes()
        pages = BrandFileLoader(detect_kind(name, data), data).load()
        chunks.extend((name, c) for c in split_documents(pages))

    embedder = GeminiLangChainEmbeddings()
    chunk_vecs = await embedder.aembed_documents([c.page_content for _, c in chunks])
    query_vecs = await embedder.embedder.embed([c.question for c in CASES], task="query")

    results = []
    for case, qv in zip(CASES, query_vecs, strict=True):
        ranked = sorted(range(len(chunks)), key=lambda i: cosine(qv, chunk_vecs[i]), reverse=True)
        rank = next(
            (
                pos + 1
                for pos, i in enumerate(ranked)
                if case.expect.lower() in chunks[i][1].page_content.lower()
            ),
            None,
        )
        top = chunks[ranked[0]]
        results.append(
            {
                "question": case.question,
                "expect": case.expect,
                "rank": rank,
                "top_file": top[0],
                "top_section": top[1].metadata.get("section"),
            }
        )

    n = len(results)
    ranks: list[int] = [r for r in (res["rank"] for res in results) if isinstance(r, int)]
    metrics: dict[str, float] = {f"hit@{k}": sum(r <= k for r in ranks) / n for k in k_values}
    metrics["mrr"] = sum(1 / r for r in ranks) / n
    return {
        "run_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "embedding_model": embedder.model_name,
        "dim": embedder.embedder.dim,
        "pipeline": (
            f"LangChain RecursiveCharacterTextSplitter, {CHUNK_SIZE_WORDS} words, "
            f"{CHUNK_OVERLAP_WORDS} overlap; PyMuPDF for PDF; dense retrieval"
        ),
        "documents": list(FILES),
        "chunks": len(chunks),
        "questions": n,
        "metrics": {k: round(v, 3) for k, v in metrics.items()},
        "target": {"hit@5": TARGET_HIT_AT_5},
        "results": results,
    }


def to_markdown(report: dict[str, object]) -> str:
    m = report["metrics"]
    assert isinstance(m, dict)
    lines = [
        "# Retrieval eval",
        "",
        f"Run {report['run_at']} · model `{report['embedding_model']}` ({report['dim']} dims) · "
        f"{report['chunks']} chunks from {len(report['documents'])} demo documents · "  # type: ignore[arg-type]
        f"{report['questions']} questions.",
        "",
        f"Pipeline: {report['pipeline']}.",
        "",
        "| Metric | Value | Target |",
        "| --- | --- | --- |",
        f"| hit@1 | {m['hit@1']:.2f} | |",
        f"| hit@3 | {m['hit@3']:.2f} | |",
        f"| hit@5 | {m['hit@5']:.2f} | ≥ {TARGET_HIT_AT_5} |",
        f"| MRR | {m['mrr']:.2f} | |",
        "",
        "| # | Question | Expected text | Rank | Top chunk |",
        "| --- | --- | --- | --- | --- |",
    ]
    results = report["results"]
    assert isinstance(results, list)
    for i, r in enumerate(results, 1):
        rank = r["rank"] if r["rank"] else "miss"
        lines.append(
            f"| {i} | {r['question']} | {r['expect']} | {rank} | "
            f"{r['top_file']} > {r['top_section'] or '-'} |"
        )
    lines.append("")
    lines.append("Regenerate: `uv run python -m app.ai.evals.retrieval_eval` (from `backend/`).")
    return "\n".join(lines) + "\n"


def main() -> None:
    report = asyncio.run(run())
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "retrieval.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    (OUT / "retrieval.md").write_text(to_markdown(report), encoding="utf-8")
    m = report["metrics"]
    assert isinstance(m, dict)
    print(json.dumps(m))
    sys.exit(0 if m["hit@5"] >= TARGET_HIT_AT_5 else 1)


if __name__ == "__main__":
    main()
