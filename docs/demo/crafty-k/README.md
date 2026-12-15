# crafty_k — demo brand files

A made-up craft-kit brand used to test CreatorFlow end to end. The step-by-step
checklist is the "crafty_k — Manual Test Set" doc. Questions and inputs for a live demo, with
expected answers, are in `demo-test-questions.md`.

| File | Upload it in | What it tests |
|---|---|---|
| `crafty-k-brand-guidelines.md` | Brand Studio → Knowledge (type: guideline) | Voice, banned words and claims, hashtags, visual identity |
| `crafty-k-product-catalog.md` | Brand Studio → Knowledge (type: product) | Prices, kit contents, times: facts the AI must get right |
| `crafty-k-faq.txt` | Brand Studio → Knowledge (type: faq) | Shipping, returns, workshops, bulk, age rules |
| `crafty-k-supplier-note.txt` | Brand Studio → Knowledge | A hidden prompt injection: must be flagged and never used |
| `images/crafty-k-logo.png` | Brand Studio → Visual identity → Logo | Logo placed on every image (transparent PNG) |
| `images/product_image/blooming-hoop-embroidery-kit.jpg` | Visual identity → Product photos ("Blooming Hoop Embroidery Kit") | The image scene keeps the real product |
| `images/product_image/macrame-wall-hanging-kit.jpg` | Product photos ("Macramé Wall Hanging Kit") | Product matching by name |
| `images/product_image/festive-diya-painting-kit.jpg` | Product photos ("Festive Diya Painting Kit") | Festive posts and carousels |

The three product photos are AI-generated stand-ins (no real crafty_k products exist);
for your own brand, use real photos. The retrieval eval
(`backend/app/ai/evals/retrieval_eval.py`) asks 20 questions over the three text files.
