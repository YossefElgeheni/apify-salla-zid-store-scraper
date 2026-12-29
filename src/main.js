import { Actor, log } from 'apify';
import {
    extractProductFromHtml,
    extractSitemapUrls,
    filterProductUrls,
} from './parser.js';

const USER_AGENT =
    'Mozilla/5.0 (compatible; ElgeheniCatalogExtractor/1.0; +https://apify.com)';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchText(url, timeoutMs = 15000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const res = await fetch(url, {
            headers: {
                'User-Agent': USER_AGENT,
                Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                'Accept-Language': 'ar,en-US;q=0.9,en;q=0.8',
            },
            redirect: 'follow',
            signal: controller.signal,
        });
        if (!res.ok) {
            log.warning(`HTTP ${res.status} for ${url}`);
            return null;
        }
        return await res.text();
    } catch (err) {
        log.warning(`Request failed for ${url}: ${err.message}`);
        return null;
    } finally {
        clearTimeout(timer);
    }
}

async function discoverProductUrls(storeUrl, maxProducts) {
    let origin;
    try {
        origin = new URL(storeUrl).origin;
    } catch {
        log.warning(`Invalid URL skipped: ${storeUrl}`);
        return [];
    }

    const sitemapCandidates = [
        `${origin}/sitemap.xml`,
        `${origin}/sitemap_products_1.xml`,
        `${origin}/products_sitemap.xml`,
    ];

    const discovered = [];

    for (const sitemapUrl of sitemapCandidates) {
        const xml = await fetchText(sitemapUrl);
        if (!xml) continue;

        const locs = extractSitemapUrls(xml);
        const nestedSitemaps = locs.filter((u) => u.endsWith('.xml') && /product/i.test(u)).slice(0, 5);

        discovered.push(...filterProductUrls(locs, origin));

        for (const nested of nestedSitemaps) {
            if (discovered.length >= maxProducts * 2) break;
            const nestedXml = await fetchText(nested);
            if (nestedXml) {
                discovered.push(...filterProductUrls(extractSitemapUrls(nestedXml), origin));
            }
        }

        if (discovered.length > 0) break;
    }

    if (discovered.length === 0) {
        discovered.push(storeUrl);
    }

    return [...new Set(discovered)].slice(0, maxProducts);
}

await Actor.init();

try {
    const input = (await Actor.getInput()) ?? {};
    const {
        storeUrls = [],
        maxProducts = 100,
        includeOutOfStock = true,
        defaultCurrency = 'SAR',
        requestDelayMs = 400,
    } = input;

    if (!Array.isArray(storeUrls) || storeUrls.length === 0) {
        throw new Error('Input "storeUrls" must be a non-empty array of storefront URLs.');
    }

    let totalSaved = 0;

    for (const rawUrl of storeUrls) {
        const storeUrl = String(rawUrl || '').trim();
        if (!storeUrl) continue;

        log.info(`Discovering products from ${storeUrl} (limit: ${maxProducts})...`);
        const productUrls = await discoverProductUrls(storeUrl, maxProducts);
        log.info(`Found ${productUrls.length} candidate URLs for ${storeUrl}`);

        for (const productUrl of productUrls) {
            const html = await fetchText(productUrl);
            if (!html) continue;

            const item = extractProductFromHtml(html, productUrl, defaultCurrency);
            if (!item) continue;
            if (!includeOutOfStock && !item.inStock) continue;

            await Actor.pushData(item);
            if (typeof Actor.charge === 'function') {
                try {
                    await Actor.charge({ eventName: 'product-scraped', count: 1 });
                } catch {
                    // Pay-Per-Event charging is only active when configured on Apify Store
                }
            }

            totalSaved += 1;
            if (requestDelayMs > 0) {
                await sleep(requestDelayMs);
            }
        }
    }

    log.info(`Finished. Total products extracted: ${totalSaved}`);
} finally {
    await Actor.exit();
}
