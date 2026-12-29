import assert from 'node:assert/strict';
import {
    detectPlatform,
    extractProductFromHtml,
    extractSitemapUrls,
    filterProductUrls,
} from '../src/parser.js';

const sallaMockHtml = `
<!DOCTYPE html>
<html lang="ar">
<head>
  <title>عطر العود الملكي</title>
  <script src="https://cdn.salla.sa/themes/default/app.js"></script>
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
      "price": "249.00",
      "priceCurrency": "SAR",
      "availability": "https://schema.org/InStock"
    }
  }
  </script>
</head>
<body></body>
</html>
`;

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
</head>
<body></body>
</html>
`;

const mockSitemapXml = `
<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://demo-store.sa/p123456</loc></url>
  <url><loc>https://demo-store.sa/products/royal-oud</loc></url>
  <url><loc>https://demo-store.sa/blog/how-to-choose-oud</loc></url>
  <url><loc>https://other-site.com/products/ignored</loc></url>
</urlset>
`;

const sallaProduct = extractProductFromHtml(sallaMockHtml, 'https://demo-store.sa/p123456', 'SAR');
assert.equal(detectPlatform(sallaMockHtml, 'https://demo-store.sa/p123456'), 'salla');
assert.equal(sallaProduct.title, 'عطر العود الملكي 100 مل');
assert.equal(sallaProduct.price, 249);
assert.equal(sallaProduct.currency, 'SAR');
assert.equal(sallaProduct.sku, 'SALLA-OUD-100');
assert.equal(sallaProduct.inStock, true);
assert.equal(sallaProduct.platform, 'salla');
assert.equal(sallaProduct.imageUrl, 'https://cdn.salla.sa/images/oud-royal.webp');

const zidProduct = extractProductFromHtml(zidMockHtml, 'https://demo-zid.store/products/v60', 'SAR');
assert.equal(detectPlatform(zidMockHtml, 'https://demo-zid.store/products/v60'), 'zid');
assert.equal(zidProduct.title, 'ماكينة قهوة مختصة V60');
assert.equal(zidProduct.price, 399.5);
assert.equal(zidProduct.currency, 'AED');
assert.equal(zidProduct.inStock, false);
assert.equal(zidProduct.platform, 'zid');
assert.equal(zidProduct.imageUrl, 'https://cdn.zid.sa/images/v60.jpg');

const locs = extractSitemapUrls(mockSitemapXml);
const filtered = filterProductUrls(locs, 'https://demo-store.sa');
assert.deepEqual(filtered, [
    'https://demo-store.sa/p123456',
    'https://demo-store.sa/products/royal-oud',
]);

console.log('PASS: Salla JSON-LD, Zid OpenGraph, and Sitemap discovery tests passed (0 errors).');
