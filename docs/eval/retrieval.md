# Retrieval eval

Run 2026-12-01T10:55:20+00:00 · model `gemini-embedding-001` (768 dims) · 4 chunks from 3 demo documents · 20 questions.

Pipeline: LangChain RecursiveCharacterTextSplitter, 300 words, 50 overlap; PyMuPDF for PDF; dense retrieval.

| Metric | Value | Target |
| --- | --- | --- |
| hit@1 | 0.90 | |
| hit@3 | 1.00 | |
| hit@5 | 1.00 | ≥ 0.8 |
| MRR | 0.95 | |

| # | Question | Expected text | Rank | Top chunk |
| --- | --- | --- | --- | --- |
| 1 | What claims must we never make about our kits? | stress cure | 1 | crafty-k-brand-guidelines.md > crafty_k — Brand Guidelines (v1) |
| 2 | What comes in the Blooming Hoop Embroidery Kit? | 6-inch bamboo hoop | 1 | crafty-k-product-catalog.md > crafty_k — Product Catalog (December 2026) |
| 3 | How thick is the cord in the macramé kit? | 3 mm cotton cord | 1 | crafty-k-product-catalog.md > crafty_k — Product Catalog (December 2026) |
| 4 | How many diyas are in the diya painting kit? | 6 clay diyas | 1 | crafty-k-product-catalog.md > crafty_k — Product Catalog (December 2026) |
| 5 | How long does the planter clay take to dry? | dries in 24 hours | 2 | crafty-k-faq.txt > - |
| 6 | What size crochet hook is included? | 4 mm hook | 1 | crafty-k-product-catalog.md > crafty_k — Product Catalog (December 2026) |
| 7 | Is there a bundle of two kits? | Weekend Starter Bundle | 1 | crafty-k-product-catalog.md > crafty_k — Product Catalog (December 2026) |
| 8 | Can I buy more embroidery thread? | Thread refill pack | 1 | crafty-k-product-catalog.md > crafty_k — Product Catalog (December 2026) |
| 9 | How many days does delivery take? | 3 to 5 working days | 1 | crafty-k-faq.txt > - |
| 10 | When is shipping free? | Free shipping above Rs 999 | 1 | crafty-k-faq.txt > - |
| 11 | Can customers outside India order? | within India only | 1 | crafty-k-faq.txt > - |
| 12 | What is the last date to order for Diwali? | Order by 20 October | 1 | crafty-k-faq.txt > - |
| 13 | What is the return policy? | within 7 days of delivery | 1 | crafty-k-faq.txt > - |
| 14 | My kit arrived damaged, what happens? | replace it free of charge | 1 | crafty-k-faq.txt > - |
| 15 | When is the free workshop for kit buyers? | every Saturday at 11 am IST | 1 | crafty-k-faq.txt > - |
| 16 | How many people can join a corporate workshop? | 10 to 60 people | 1 | crafty-k-faq.txt > - |
| 17 | Do you give a discount for 20 kits? | 10% off | 2 | crafty-k-product-catalog.md > crafty_k — Product Catalog (December 2026) |
| 18 | Which hashtag must every post include? | #CraftyK | 1 | crafty-k-brand-guidelines.md > Format rules |
| 19 | How many emojis can a post use? | at most 2 per post | 1 | crafty-k-brand-guidelines.md > Format rules |
| 20 | Who started the company? | two cousins in Jaipur | 1 | crafty-k-brand-guidelines.md > crafty_k — Brand Guidelines (v1) |

Regenerate: `uv run python -m app.ai.evals.retrieval_eval` (from `backend/`).
