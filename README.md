# Salla & Zid Store Scraper Pro (MENA E-Commerce & MCP)

**Dual-mode Batch + Multi-Tenant MCP Server Actor** for **Salla (`سلة`)**, **Zid (`زد`)**, and **Shopify** storefronts across Saudi Arabia, UAE, Egypt, and the Gulf. Built on **Apify SDK v4**, **Crawlee v4**, and Rust-based **`ImpitHttpClient`** (TLS/HTTP2/HTTP3 browser impersonation).

> **أداة احترافية لاستخراج أسعار ومنتجات متاجر سلة وزد وشوبيفاي** مع تتبع تغييرات الأسعار والخصومات (`price_drop` / `restocked`)، وكشف بوابات التقسيط والدفع (**Tabby, Tamara, Mada, STC Pay, Apple Pay, Paymob, Fawry**) وبكسلات الإعلانات (**Meta, TikTok, Snap, GTM, GA4, Klaviyo**).

---

## USE WHEN / DO NOT USE WHEN

- **USE WHEN:** You need fast, low-cost competitor price monitoring, variant extraction, MENA BNPL/payment audits, Delta price-drop alerts, or live AI agent lookups via **`/mcp`** on public Salla, Zid, or Shopify storefronts.
- **DO NOT USE WHEN:** You need to scrape private merchant dashboards behind login credentials, bypass CAPTCHAs manually, or extract stores that have zero public product metadata.

---

## Transparent Pay-Per-Event Pricing

Platform compute costs are **included** in the event price (no hidden surprise compute fees). Failed requests (`404`, WAF blocks, timeouts) and unchanged Delta items cost **`$0.00`**.

| Mode / Volume | Event | Unit Price | Estimated Cost |
| :--- | :--- | :--- | :--- |
| **Free Tier Trial** | `product-scraped` | Up to **25 items** | **$0.00** (clean exit) |
| **100 Products (Batch)** | `product-scraped` | `$0.006` | **$0.60** |
| **1,000 Products (Batch)** | `product-scraped` | `$0.006` | **$6.00** |
| **10,000 Products (Batch)** | `product-scraped` | `$0.006` | **$60.00** |
| **Live MCP / HTTP Lookup** | `live-product-check` | `$0.008` | **$0.008 / call** |
| **Errors / Unchanged Delta** | — | `$0.000` | **$0.00** |

*Volume discounts enabled: **Bronze (`-10%`)**, **Silver (`-20%`)**, **Gold (`-30%`)**.*

---

## Features (v2.0 Pro)

1. **Dual-Mode Architecture:** Run large sitemap/dataset batches via Crawlee v4 **OR** call live HTTP/MCP endpoints (`/v1/product`, `/v1/audit`, `/mcp`) in Multi-Tenant Server mode.
2. **Delta Change Monitoring (`monitorName` + `onlyChanges`):** Persist snapshots in a Named Key-Value Store and output/bill only `new`, `price_drop`, `price_increase`, `restocked`, or `out_of_stock` items.
3. **MENA BNPL & Marketing Pixel Intelligence:** Detects `Tabby`, `Tamara`, `Mada`, `STC Pay`, `Apple Pay`, `Paymob`, `Fawry`, `Moyasar`, `HyperPay`, `MisPay`, `Madfu`, `Stripe`, plus `Meta Pixel`, `TikTok Pixel`, `Snap Pixel`, `GTM`, `GA4`, `Klaviyo`, and `Google Ads`.
4. **Token-Efficient Flat Schema (Draft 2020-12):** Designed specifically for Claude, ChatGPT, Cursor, and n8n agents with top-level decision fields (`price`, `price_sar`, `discount_pct`, `in_stock`, `confidence_score`, `status`).
5. **Selective Residential Proxy Escalation:** Tier 1 runs fast direct `ImpitHttpClient` requests; Tier 2 retries via Residential Proxy **only** on `403`/`429` or WAF challenges (never on `404`).

---

## Batch Input Example

```json
{
  "storeUrls": ["https://www.gymshark.com"],
  "maxProducts": 50,
  "includeOutOfStock": true,
  "detectBnplAndPixels": true,
  "monitorName": "competitor-q1",
  "onlyChanges": false,
  "defaultCurrency": "SAR"
}
```

## Output Record Example

```json
{
  "url": "https://example-store.sa/p123456",
  "canonical_url": "https://example-store.sa/p123456",
  "store_domain": "example-store.sa",
  "platform": "salla",
  "title": "عطر العود الملكي 100 مل",
  "description_short": "عطر عود ملكي فاخر ثابت لمدة 24 ساعة.",
  "price": 199,
  "regular_price": 249,
  "sale_price": 199,
  "price_sar": 199,
  "discount_pct": 20.08,
  "currency": "SAR",
  "in_stock": true,
  "sku": "SALLA-OUD-100",
  "variants": [{ "name": "100ml", "price": 199, "sku": "SALLA-OUD-100", "in_stock": true }],
  "bnpl_gateways": ["Tabby", "Tamara", "Mada", "Apple Pay"],
  "marketing_pixels": ["Meta Pixel", "TikTok Pixel", "GTM"],
  "change_type": "price_drop",
  "previous_price": 249,
  "confidence_score": 1,
  "status": "verified",
  "charged": true,
  "image_url": "https://cdn.salla.sa/images/oud-royal.webp",
  "scraped_at": "2026-12-30T14:30:00.000Z"
}
```

---

## MCP Integration (Claude Code / Cursor / ChatGPT)

Add this snippet to your `mcp.json` using your Apify API token:

```json
{
  "mcpServers": {
    "salla-zid-pro": {
      "url": "https://elgeheni--salla-zid-store-scraper.apify.actor/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_APIFY_TOKEN"
      }
    }
  }
}
```

### Live `curl` Example (`/v1/product`)

```bash
curl -X POST "https://elgeheni--salla-zid-store-scraper.apify.actor/v1/product" \
  -H "Authorization: Bearer YOUR_APIFY_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://example-store.sa/p123456","defaultCurrency":"SAR"}'
```

---

## FAQ

**Does this Actor work with both Salla (`سلة`) and Zid (`زد`)?**
Yes. It auto-detects Salla Twilight, Zid Vitrin, and Shopify storefronts, extracting structured titles, prices, variants, SKU, stock status, BNPL gateways, and marketing pixels without running a slow browser on every URL.

**Am I charged if a product URL returns 404 or is blocked?**
No. You are only billed for `verified` or `partial` records. Missing pages (`404`/`410`), WAF blocks, timeouts, and unchanged Delta items cost `$0.00` and are logged in the free `RUN_SUMMARY` record.

**How does Delta price-drop monitoring work?**
Set `monitorName` (for example `ramadan-watch`) and optionally `onlyChanges: true`. Each run compares live prices and stock against the previous snapshot stored in a Named Key-Value Store and flags `new`, `price_drop`, `price_increase`, `restocked`, or `out_of_stock`.

**Can I chain this Actor after Google Maps Scraper?**
Yes. Pass the output dataset ID into `inputDatasetId` and set `urlField` (default `url`) to automatically crawl every discovered storefront in one pipeline.
