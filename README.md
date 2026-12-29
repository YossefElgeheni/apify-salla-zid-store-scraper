# Salla & Zid Store Product & Price Extractor (MENA E-Commerce)

Lightweight **HTTP-only** Apify Actor built for fast competitor price monitoring, catalog tracking, and **AI Agent / MCP** workflows across **Salla (`سلة`)**, **Zid (`زد`)**, and **Shopify** storefronts in Saudi Arabia, UAE, Egypt, and the Gulf.

## Why HTTP-Only?
- **No heavy headless browser overhead** — runs fast with minimal compute cost.
- Extracts structured fields cleanly from **JSON-LD (`schema.org/Product`)**, **OpenGraph product metadata**, and **XML sitemaps**.
- **MCP / AI Agent Ready:** Works out of the box with Claude, ChatGPT, and n8n Apify nodes.

## Pay-Per-Event Pricing (Recommended)
- **Event:** `product-scraped`
- **Price:** `$0.003` per product (`$3.00` per 1,000 products extracted)

## Input Example
```json
{
  "storeUrls": ["https://example-store.sa"],
  "maxProducts": 100,
  "includeOutOfStock": true,
  "defaultCurrency": "SAR",
  "requestDelayMs": 400
}
```

## Output Example
```json
{
  "title": "عطر العود الملكي 100 مل",
  "price": 249,
  "salePrice": null,
  "currency": "SAR",
  "sku": "SALLA-OUD-100",
  "inStock": true,
  "platform": "salla",
  "url": "https://example-store.sa/p123456",
  "imageUrl": "https://cdn.salla.sa/images/oud-royal.webp",
  "scrapedAt": "2026-12-29T19:50:00.000Z"
}
```

## Local Validation
```bash
npm test
```
