# Retrieval eval

Run 2026-11-24T12:00:59+00:00 · model `gemini-embedding-001` (768 dims) · 20 chunks from 3 demo documents · 20 questions.

| Metric | Value | Target |
| --- | --- | --- |
| hit@1 | 0.85 | |
| hit@3 | 1.00 | |
| hit@5 | 1.00 | ≥ 0.8 |
| MRR | 0.92 | |

| # | Question | Expected text | Rank | Top chunk |
| --- | --- | --- | --- | --- |
| 1 | What claims must we never make about our candles? | cures anxiety | 1 | ember-and-wick-guidelines.md > Ember & Wick — Brand Guidelines (v1) > Words and claims we never use |
| 2 | How long does the Jasmine Courtyard candle burn? | Jasmine Courtyard | 2 | ember-and-wick-faq.txt > How long does a jar candle burn? |
| 3 | How much does the Kesar Mithai candle cost? | Kesar Mithai | 1 | ember-and-wick-product-catalog.md > Ember & Wick — Product Catalog (Winter 2026) > Scented jar candles (220 g, amber glass with wooden lid) |
| 4 | What wax are the candles made from? | soy and coconut wax | 1 | ember-and-wick-faq.txt > What wax do you use? |
| 5 | How many days does delivery take? | working days | 1 | ember-and-wick-product-catalog.md > Ember & Wick — Product Catalog (Winter 2026) > Shipping |
| 6 | Can customers outside India order? | pan-India only | 1 | ember-and-wick-faq.txt > Do you ship outside India? |
| 7 | What is the minimum order for a cafe or hotel? | Minimum order is 25 | 1 | ember-and-wick-faq.txt > Do you make custom or bulk orders? |
| 8 | What is the return policy? | within 7 days | 1 | ember-and-wick-faq.txt > Can I return a candle? |
| 9 | My candle is tunnelling, what should I do? | tunnelling | 1 | ember-and-wick-faq.txt > Why is my candle tunnelling? |
| 10 | What safety reminder must burning-tips posts include? | Trim the wick to 5 mm | 1 | ember-and-wick-guidelines.md > Ember & Wick — Brand Guidelines (v1) > Safety line (required on burning-tips posts) |
| 11 | How many emojis can a post use? | Light emoji use | 3 | ember-and-wick-guidelines.md > Ember & Wick — Brand Guidelines (v1) > Hashtags |
| 12 | Which hashtags should every post include? | #EmberAndWick | 1 | ember-and-wick-guidelines.md > Ember & Wick — Brand Guidelines (v1) > Hashtags |
| 13 | What calls to action do we use? | Gift a glow | 1 | ember-and-wick-guidelines.md > Ember & Wick — Brand Guidelines (v1) > Calls to action |
| 14 | What should our photos look like? | terracotta | 1 | ember-and-wick-guidelines.md > Ember & Wick — Brand Guidelines (v1) > Visual style |
| 15 | What comes in the Diya Glow Festive Box? | floating diyas | 1 | ember-and-wick-product-catalog.md > Ember & Wick — Product Catalog (Winter 2026) > Gift sets |
| 16 | Do you sell candles without fragrance? | Lotus Bloom | 2 | ember-and-wick-faq.txt > Can I return a candle? |
| 17 | When is shipping free? | Free shipping above | 1 | ember-and-wick-product-catalog.md > Ember & Wick — Product Catalog (Winter 2026) > Shipping |
| 18 | What is the last date to order for the festive season? | order by 20 December | 1 | ember-and-wick-product-catalog.md > Ember & Wick — Product Catalog (Winter 2026) > Shipping |
| 19 | Who started the company? | founded by two friends | 1 | ember-and-wick-guidelines.md > Ember & Wick — Brand Guidelines (v1) > Who we are |
| 20 | Which words are banned in our captions? | toxic-free | 1 | ember-and-wick-guidelines.md > Ember & Wick — Brand Guidelines (v1) > Words and claims we never use |

Regenerate: `uv run python -m app.ai.evals.retrieval_eval` (from `backend/`).
