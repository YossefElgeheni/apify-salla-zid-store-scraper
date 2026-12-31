import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    canonicalizeUrl,
    computeDeltaChange,
    detectBnplAndPayments,
    detectMarketingPixels,
    detectPlatform,
    extractProductFromHtml,
    extractProductLinksFromHtml,
    extractSitemapUrls,
    extractStoreAuditFromHtml,
    filterProductUrls,
    isWafChallengeHtml,
    parseNumber,
} from '../src/parser.js';
import { createRequestHandler } from '../src/server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

// 1. Canonical URL strips tracking params
assert.equal(
    canonicalizeUrl('https://demo-store.sa/p123456/?utm_source=ig&fbclid=abc#reviews'),
    'https://demo-store.sa/p123456'
);

// 2. Salla Twilight + JSON-LD + BNPL + Marketing Pixels + Variants + Discount %
const sallaMockHtml = `
<!DOCTYPE html>
<html lang="ar">
<head>
  <title>عطر العود الملكي</title>
  <script src="https://cdn.salla.sa/themes/default/app.js"></script>
  <script src="https://cdn.tabby.ai/tabby-promo.js"></script>
  <script src="https://cdn.tamara.co/widget/tamara-widget.min.js"></script>
  <script src="https://connect.facebook.net/en_US/fbevents.js"></script>
  <script src="https://analytics.tiktok.com/i18n/pixel/events.js"></script>
  <script src="https://www.googletagmanager.com/gtm.js?id=GTM-XXXX"></script>
  <div>Pay with Mada or Apple Pay</div>
  <meta property="og:description" content="عطر عود ملكي فاخر ثابت لمدة 24 ساعة." />
  <meta property="og:image" content="https://cdn.salla.sa/images/oud-royal.webp" />
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@type": "Product",
    "name": "عطر العود الملكي 100 مل",
    "sku": "SALLA-OUD-100",
    "image": ["https://cdn.salla.sa/images/oud-royal.webp"],
    "offers": {
      "@type": "Offer",
      "highPrice": "249.00",
      "lowPrice": "199.00",
      "priceCurrency": "SAR",
      "availability": "https://schema.org/InStock"
    }
  }
  </script>
  <script>
    window.salla = {};
    window.salla.product = {"name":"عطر العود الملكي 100 مل","variants":[{"name":"50ml","sku":"OUD-50","price":129,"is_available":true},{"name":"100ml","sku":"OUD-100","price":199,"is_available":true}]};
  </script>
</head>
<body></body>
</html>
`;

const sallaProduct = extractProductFromHtml(
    sallaMockHtml,
    'https://demo-store.sa/p123456?utm_source=ads',
    { defaultCurrency: 'SAR', detectBnplAndPixels: true }
);
assert.equal(detectPlatform(sallaMockHtml, 'https://demo-store.sa/p123456'), 'salla');
assert.equal(sallaProduct.canonical_url, 'https://demo-store.sa/p123456');
assert.equal(sallaProduct.store_domain, 'demo-store.sa');
assert.equal(sallaProduct.title, 'عطر العود الملكي 100 مل');
assert.equal(sallaProduct.price, 199);
assert.equal(sallaProduct.regular_price, 249);
assert.equal(sallaProduct.sale_price, 199);
assert.equal(sallaProduct.price_sar, 199);
assert.equal(sallaProduct.discount_pct, 20.08);
assert.equal(sallaProduct.currency, 'SAR');
assert.equal(sallaProduct.sku, 'SALLA-OUD-100');
assert.equal(sallaProduct.in_stock, true);
assert.equal(sallaProduct.platform, 'salla');
assert.equal(sallaProduct.status, 'verified');
assert.equal(sallaProduct.charged, false);
assert.equal(sallaProduct.variants.length, 2);
assert.deepEqual(sallaProduct.bnpl_gateways, ['Tabby', 'Tamara', 'Mada', 'Apple Pay']);
assert.deepEqual(sallaProduct.marketing_pixels, ['Meta Pixel', 'TikTok Pixel', 'GTM']);
assert.ok(sallaProduct.confidence_score >= 0.9);

// 3. Zid OpenGraph + OutOfStock + Variants
const zidMockHtml = `
<!DOCTYPE html>
<html lang="ar">
<head>
  <title>ماكينة قهوة مختصة</title>
  <script src="https://cdn.zid.sa/vitrin/theme.js"></script>
  <meta property="og:title" content="ماكينة قهوة مختصة V60" />
  <meta property="product:price:amount" content="399.50" />
  <meta property="product:price:currency" content="AED" />
  <meta property="product:availability" content="OutOfStock" />
  <meta property="og:image" content="https://cdn.zid.sa/images/v60.jpg" />
  <script>zid.products.getProductOptions([{"name":"Black","sku":"V60-BLK","price":399.5,"in_stock":false}]);</script>
</head>
<body></body>
</html>
`;

const zidProduct = extractProductFromHtml(zidMockHtml, 'https://demo-zid.store/products/v60', 'SAR');
assert.equal(zidProduct.platform, 'zid');
assert.equal(zidProduct.price, 399.5);
assert.equal(zidProduct.price_sar, null);
assert.equal(zidProduct.currency, 'AED');
assert.equal(zidProduct.in_stock, false);
assert.equal(zidProduct.variants.length, 1);

// 4. BNPL & Pixel standalone + Store audit
assert.deepEqual(detectBnplAndPayments('paymob fawry stc pay'), ['STC Pay', 'Paymob', 'Fawry']);
assert.deepEqual(detectMarketingPixels('snaptr("init") static.klaviyo.com'), ['Snap Pixel', 'Klaviyo']);
const audit = extractStoreAuditFromHtml(sallaMockHtml, 'https://demo-store.sa');
assert.equal(audit.platform, 'salla');
assert.equal(audit.status, 'verified');
assert.ok(audit.bnpl_gateways.includes('Tabby'));

// 5. Delta change monitoring transitions
assert.deepEqual(computeDeltaChange(null, { price: 100, in_stock: true }), { change_type: 'new', previous_price: null });
assert.deepEqual(computeDeltaChange({ price: 249, in_stock: true }, { price: 199, in_stock: true }), { change_type: 'price_drop', previous_price: 249 });
assert.deepEqual(computeDeltaChange({ price: 199, in_stock: true }, { price: 249, in_stock: true }), { change_type: 'price_increase', previous_price: 199 });
assert.deepEqual(computeDeltaChange({ price: 199, in_stock: false }, { price: 199, in_stock: true }), { change_type: 'restocked', previous_price: 199 });
assert.deepEqual(computeDeltaChange({ price: 199, in_stock: true }, { price: 199, in_stock: false }), { change_type: 'out_of_stock', previous_price: 199 });
assert.deepEqual(computeDeltaChange({ price: 199, in_stock: true }, { price: 199, in_stock: true }), { change_type: 'unchanged', previous_price: 199 });

// 6. Sitemap discovery
const mockSitemapXml = `
<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://demo-store.sa/p123456</loc></url>
  <url><loc>https://demo-store.sa/products/royal-oud</loc></url>
  <url><loc>https://demo-store.sa/blog/how-to-choose-oud</loc></url>
  <url><loc>https://other-site.com/products/ignored</loc></url>
</urlset>
`;
assert.deepEqual(filterProductUrls(extractSitemapUrls(mockSitemapXml), 'https://demo-store.sa'), [
    'https://demo-store.sa/p123456',
    'https://demo-store.sa/products/royal-oud',
]);

// 6b. Real-world Salla/Zid guards: Arabic-Indic prices, passive CF script, HTML product link fallback
assert.equal(parseNumber('٢٤٩.٥٠ ر.س'), 249.5);
assert.equal(parseNumber('١,٢٥٠'), 1250);
assert.equal(isWafChallengeHtml('<html><head><title>Just a moment...</title></head><body>cf-browser-verification</body></html>'), true);
assert.equal(isWafChallengeHtml(`<html><head><script src="/cdn-cgi/challenge-platform/scripts/jsd/main.js"></script><script src="https://cdn.salla.sa/app.js"></script></head><body>${'x'.repeat(35000)}</body></html>`), false);
assert.deepEqual(
    extractProductLinksFromHtml('<a href="/ar/-/p2021261098">P1</a><a href="/blog/news">B</a><a href="/p999">P2</a>', 'https://matchperfumes.com'),
    ['https://matchperfumes.com/ar/-/p2021261098', 'https://matchperfumes.com/p999']
);

// 7. dataset_schema.json Draft 2020-12 & < 64 KB check
const datasetSchemaPath = path.join(rootDir, '.actor', 'dataset_schema.json');
const datasetSchemaRaw = fs.readFileSync(datasetSchemaPath, 'utf8');
const datasetSchema = JSON.parse(datasetSchemaRaw);
assert.equal(datasetSchema.fields.type, 'object');
assert.ok(Buffer.byteLength(datasetSchemaRaw, 'utf8') < 64000, 'dataset_schema.json must stay < 64 KB');
for (const key of ['price', 'price_sar', 'discount_pct', 'bnpl_gateways', 'marketing_pixels', 'change_type', 'status', 'charged']) {
    assert.ok(datasetSchema.fields.properties[key], `Missing field ${key} in dataset_schema.json`);
}

// 8. Server Actor & /mcp JSON-RPC + PPE timing & idempotency tests
const chargeEvents = [];
const handler = createRequestHandler({
    fetchPage: async (url) => {
        if (url.includes('/404')) {
            return { ok: false, statusCode: 404, html: '', status: 'not_found' };
        }
        return { ok: true, statusCode: 200, html: sallaMockHtml, status: 'ok' };
    },
    charge: async (evt) => {
        chargeEvents.push({ ...evt, at: Date.now() });
        return { eventChargeLimitReached: false };
    },
});

const server = http.createServer(handler);
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}`;

try {
    // Readiness probe
    const probeRes = await fetch(`${baseUrl}/`, {
        headers: { 'x-apify-container-server-readiness-probe': 'true' },
    });
    assert.equal(probeRes.status, 200);

    // Health check
    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.mcpPath, '/mcp');

    // /v1/product success charges BEFORE response with `${requestId}:${canonicalUrl}`
    const prodRes = await fetch(`${baseUrl}/v1/product`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'X-Actor-Request-ID': 'req-abc-123',
        },
        body: JSON.stringify({ url: 'https://demo-store.sa/p123456?utm_source=test' }),
    });
    assert.equal(prodRes.status, 200);
    const prodJson = await prodRes.json();
    assert.equal(prodJson.charged, true);
    assert.equal(prodJson.status, 'verified');
    assert.equal(chargeEvents.length, 1);
    assert.equal(chargeEvents[0].eventName, 'live-product-check');
    assert.equal(chargeEvents[0].requestId, 'req-abc-123');
    assert.equal(chargeEvents[0].idempotencyKey, 'req-abc-123:https://demo-store.sa/p123456');

    // /v1/product 404 does NOT charge
    const errRes = await fetch(`${baseUrl}/v1/product`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'X-Actor-Request-ID': 'req-404',
        },
        body: JSON.stringify({ url: 'https://demo-store.sa/404' }),
    });
    const errJson = await errRes.json();
    assert.equal(errJson.status, 'not_found');
    assert.equal(errJson.charged, false);
    assert.equal(chargeEvents.length, 1, '404 must not trigger a charge');

    // /mcp initialize
    const mcpInit = await (
        await fetch(`${baseUrl}/mcp`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
        })
    ).json();
    assert.equal(mcpInit.result.serverInfo.version, '2.0.0');

    // /mcp tools/list
    const mcpList = await (
        await fetch(`${baseUrl}/mcp`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
        })
    ).json();
    assert.equal(mcpList.result.tools.length, 2);

    // /mcp tools/call audit_store_bnpl
    const mcpCall = await (
        await fetch(`${baseUrl}/mcp`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-Actor-Request-ID': 'req-mcp-9',
            },
            body: JSON.stringify({
                jsonrpc: '2.0',
                id: 3,
                method: 'tools/call',
                params: { name: 'audit_store_bnpl', arguments: { url: 'https://demo-store.sa' } },
            }),
        })
    ).json();
    const auditPayload = JSON.parse(mcpCall.result.content[0].text);
    assert.equal(auditPayload.platform, 'salla');
    assert.equal(auditPayload.charged, true);
    assert.equal(chargeEvents.length, 2);
    assert.equal(chargeEvents[1].idempotencyKey, 'req-mcp-9:audit:https://demo-store.sa/');
} finally {
    await new Promise((resolve) => server.close(resolve));
}

console.log('PASS: All v2.0 Pro parser, BNPL/pixel, delta, Draft 2020-12 schema, MCP, and PPE billing tests passed (0 errors).');
