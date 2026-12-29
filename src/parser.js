/**
 * Zero-dependency HTML / JSON-LD / OpenGraph / Sitemap parser
 * for Salla (سلة), Zid (زد), and Shopify MENA storefronts.
 */

export function detectPlatform(html = '', url = '') {
    const lowerHtml = String(html).toLowerCase();
    const lowerUrl = String(url).toLowerCase();

    if (
        lowerHtml.includes('cdn.salla.sa') ||
        lowerHtml.includes('salla.store') ||
        lowerHtml.includes('window.salla') ||
        lowerHtml.includes('salla-product') ||
        lowerUrl.includes('.salla.sa')
    ) {
        return 'salla';
    }

    if (
        lowerHtml.includes('cdn.zid.sa') ||
        lowerHtml.includes('zid.store') ||
        lowerHtml.includes('vitrin') ||
        lowerHtml.includes('zid-product') ||
        lowerUrl.includes('.zid.store')
    ) {
        return 'zid';
    }

    if (
        lowerHtml.includes('cdn.shopify.com') ||
        lowerHtml.includes('shopify.theme') ||
        lowerUrl.includes('myshopify.com')
    ) {
        return 'shopify';
    }

    return 'unknown';
}

export function extractJsonLdObjects(html = '') {
    const results = [];
    const regex = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
    let match;

    while ((match = regex.exec(html)) !== null) {
        const raw = (match[1] || '').trim();
        if (!raw) continue;
        try {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
                results.push(...parsed);
            } else if (parsed && Array.isArray(parsed['@graph'])) {
                results.push(...parsed['@graph']);
            } else if (parsed) {
                results.push(parsed);
            }
        } catch {
            // Skip malformed JSON-LD blocks gracefully
        }
    }

    return results;
}

export function extractMetaTags(html = '') {
    const tags = {};
    const metaRegex = /<meta\s+[^>]*>/gi;
    let match;

    while ((match = metaRegex.exec(html)) !== null) {
        const tag = match[0];
        const keyMatch = tag.match(/(?:property|name)=["']([^"']+)["']/i);
        const contentMatch = tag.match(/content=["']([^"']*)["']/i);
        if (keyMatch && contentMatch) {
            tags[keyMatch[1].toLowerCase()] = decodeHtmlEntities(contentMatch[1].trim());
        }
    }

    return tags;
}

export function decodeHtmlEntities(str = '') {
    return String(str)
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/\s+/g, ' ')
        .trim();
}

export function parseNumber(value) {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    const cleaned = String(value).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
    return cleaned ? Number(cleaned[0]) : null;
}

export function parseAvailability(value) {
    if (value === undefined || value === null || value === '') return true;
    const s = String(value).toLowerCase();
    if (s.includes('outofstock') || s.includes('out of stock') || s.includes('soldout') || s.includes('discontinued')) {
        return false;
    }
    return true;
}

export function extractSitemapUrls(xml = '') {
    const urls = [];
    const locRegex = /<loc>\s*(?:<!\[CDATA\[)?([^<\]]+)(?:\]\]>)?\s*<\/loc>/gi;
    let match;
    while ((match = locRegex.exec(xml)) !== null) {
        const loc = decodeHtmlEntities(match[1]);
        if (loc.startsWith('http')) urls.push(loc);
    }
    return [...new Set(urls)];
}

export function filterProductUrls(urls = [], storeOrigin = '') {
    const productPatterns = [
        /\/p\d+(?:\/|$|\?)/i,
        /\/products?\//i,
        /\/منتج/i,
        /-p-\d+/i,
    ];
    const skipPatterns = [
        /\/blog\//i,
        /\/pages?\//i,
        /\/cart/i,
        /\/checkout/i,
        /\.(?:jpg|jpeg|png|webp|svg|css|js|xml)$/i,
    ];

    return [...new Set(urls)].filter((u) => {
        if (storeOrigin && !u.startsWith(storeOrigin)) return false;
        if (skipPatterns.some((re) => re.test(u))) return false;
        return productPatterns.some((re) => re.test(u));
    });
}

export function extractProductFromHtml(html = '', url = '', defaultCurrency = 'SAR') {
    const platform = detectPlatform(html, url);
    const jsonLd = extractJsonLdObjects(html);
    const meta = extractMetaTags(html);

    const productLd = jsonLd.find((node) => {
        const type = node?.['@type'];
        if (Array.isArray(type)) return type.some((t) => String(t).toLowerCase() === 'product');
        return String(type || '').toLowerCase() === 'product';
    });

    const rawOffer = Array.isArray(productLd?.offers) ? productLd.offers[0] : productLd?.offers;
    const title = decodeHtmlEntities(
        productLd?.name || meta['og:title'] || meta['twitter:title'] || ''
    );

    const regularPrice =
        parseNumber(rawOffer?.highPrice) ??
        parseNumber(rawOffer?.priceSpecification?.price) ??
        parseNumber(rawOffer?.price) ??
        parseNumber(meta['product:price:amount']) ??
        parseNumber(meta['og:price:amount']);

    const salePriceRaw = parseNumber(rawOffer?.lowPrice);
    const salePrice =
        salePriceRaw !== null && regularPrice !== null && salePriceRaw < regularPrice
            ? salePriceRaw
            : null;

    const currency = (
        rawOffer?.priceCurrency ||
        meta['product:price:currency'] ||
        meta['og:price:currency'] ||
        defaultCurrency ||
        'SAR'
    )
        .toString()
        .toUpperCase()
        .trim();

    const sku = productLd?.sku || productLd?.mpn || meta['product:retailer_item_id'] || null;
    const inStock = parseAvailability(rawOffer?.availability ?? meta['product:availability']);

    let imageUrl = null;
    if (Array.isArray(productLd?.image)) {
        imageUrl = typeof productLd.image[0] === 'string' ? productLd.image[0] : productLd.image[0]?.url || null;
    } else if (typeof productLd?.image === 'string') {
        imageUrl = productLd.image;
    } else if (productLd?.image?.url) {
        imageUrl = productLd.image.url;
    } else {
        imageUrl = meta['og:image'] || meta['twitter:image'] || null;
    }

    if (!title && regularPrice === null) {
        return null;
    }

    return {
        title: title || 'Untitled Product',
        price: regularPrice,
        salePrice,
        currency,
        sku: sku ? String(sku) : null,
        inStock,
        platform,
        url,
        imageUrl,
        scrapedAt: new Date().toISOString(),
    };
}
