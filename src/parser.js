/**
 * Zero-dependency HTML / JSON-LD / Salla Twilight / Zid / Shopify / OpenGraph / Sitemap parser
 * with MENA BNPL & marketing pixel detection, variant extraction, and delta comparison.
 */

const TRACKING_PARAMS = new Set([
    'fbclid',
    'gclid',
    'msclkid',
    'ttclid',
    'ref',
    'source',
    'mc_cid',
    'mc_eid',
]);

export function canonicalizeUrl(rawUrl = '') {
    try {
        const u = new URL(String(rawUrl).trim());
        u.hash = '';
        for (const key of [...u.searchParams.keys()]) {
            const lower = key.toLowerCase();
            if (lower.startsWith('utm_') || TRACKING_PARAMS.has(lower)) {
                u.searchParams.delete(key);
            }
        }
        const qs = u.searchParams.toString();
        let pathname = u.pathname.replace(/\/+$/, '') || '/';
        if (pathname === '/' && !qs) {
            return `${u.origin}/`;
        }
        return `${u.origin}${pathname}${qs ? `?${qs}` : ''}`;
    } catch {
        return String(rawUrl || '').trim();
    }
}

export function getStoreDomain(rawUrl = '') {
    try {
        return new URL(String(rawUrl).trim()).hostname.replace(/^www\./i, '').toLowerCase();
    } catch {
        return '';
    }
}

export function detectPlatform(html = '', url = '') {
    const lowerHtml = String(html).toLowerCase();
    const lowerUrl = String(url).toLowerCase();

    if (
        lowerHtml.includes('cdn.salla.sa') ||
        lowerHtml.includes('salla.store') ||
        lowerHtml.includes('window.salla') ||
        lowerHtml.includes('s-product-card') ||
        lowerHtml.includes('salla-product') ||
        lowerUrl.includes('.salla.sa')
    ) {
        return 'salla';
    }

    if (
        lowerHtml.includes('cdn.zid.sa') ||
        lowerHtml.includes('zid.store') ||
        lowerHtml.includes('zid.products') ||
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

export function detectBnplAndPayments(html = '') {
    const text = String(html);
    const checks = [
        ['Tabby', /tabby\.(?:ai|sa)|cdn\.tabby|tabby-promo|tabby_promo/i],
        ['Tamara', /tamara\.(?:co|sa)|cdn\.tamara|tamara-widget|tamara_widget/i],
        ['Mada', /\bmada\b|mada-logo|mada_pay|mada_card/i],
        ['STC Pay', /stc\s*pay|stcpay/i],
        ['Apple Pay', /apple\s*pay|apple-pay|applepay/i],
        ['Paymob', /paymob|accept\.paymob/i],
        ['Fawry', /fawry|atfawry/i],
        ['Moyasar', /moyasar/i],
        ['HyperPay', /hyperpay|oppwa\.com/i],
        ['MisPay', /mispay|mis-pay/i],
        ['Madfu', /madfu/i],
        ['Stripe', /js\.stripe\.com|stripe-button/i],
    ];
    return checks.filter(([, re]) => re.test(text)).map(([name]) => name);
}

export function detectMarketingPixels(html = '') {
    const text = String(html);
    const checks = [
        ['Meta Pixel', /connect\.facebook\.net|fbq\s*\(/i],
        ['TikTok Pixel', /analytics\.tiktok\.com|ttq\.(?:load|track)/i],
        ['Snap Pixel', /sc-static\.net\/scevent|snaptr\s*\(/i],
        ['GTM', /googletagmanager\.com\/gtm\.js/i],
        ['GA4', /googletagmanager\.com\/gtag\/js|gtag\s*\(\s*['"]config['"]/i],
        ['Klaviyo', /static\.klaviyo\.com|_learnq/i],
        ['Google Ads', /googleadservices\.com|AW-\d{6,}/i],
    ];
    return checks.filter(([, re]) => re.test(text)).map(([name]) => name);
}

export function isWafChallengeHtml(html = '') {
    const str = String(html);
    const sample = str.slice(0, 8000);
    if (/<title>[^<]*(?:just a moment|attention required|access denied|ddos-guard)/i.test(sample)) {
        return true;
    }
    // Cloudflare injects passive /cdn-cgi/challenge-platform scripts into legitimate 200 OK Salla/Zid pages.
    // Only treat marker-only matches as a WAF challenge on small pages (< 30 KB) with no product/storefront HTML.
    if (str.length < 30000 && /cf-browser-verification|__cf_chl_opt|challenge-platform/i.test(sample)) {
        return !/application\/ld\+json|og:title|cdn\.salla\.sa|cdn\.zid\.sa/i.test(str);
    }
    return false;
}

export function decodeHtmlEntities(str = '') {
    return String(str)
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&nbsp;/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

export function stripHtml(str = '', maxLen = 500) {
    const plain = decodeHtmlEntities(
        String(str || '')
            .replace(/<script[\s\S]*?<\/script>/gi, ' ')
            .replace(/<style[\s\S]*?<\/style>/gi, ' ')
            .replace(/<[^>]+>/g, ' ')
    );
    if (!plain) return null;
    return plain.length > maxLen ? `${plain.slice(0, maxLen - 1).trim()}…` : plain;
}

export function parseNumber(value) {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    const normalized = String(value)
        .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
        .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
        .replace(/,/g, '')
        .replace(/٫/g, '.');
    const cleaned = normalized.match(/-?\d+(?:\.\d+)?/);
    return cleaned ? Number(cleaned[0]) : null;
}

export function parseAvailability(value) {
    if (value === undefined || value === null || value === '') return true;
    if (typeof value === 'boolean') return value;
    const s = String(value).toLowerCase();
    if (
        s.includes('outofstock') ||
        s.includes('out of stock') ||
        s.includes('out_of_stock') ||
        s.includes('soldout') ||
        s.includes('sold_out') ||
        s.includes('discontinued') ||
        s === 'false' ||
        s === '0'
    ) {
        return false;
    }
    return true;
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

function tryParseEmbeddedJson(html, regex) {
    const match = String(html).match(regex);
    if (!match || !match[1]) return null;
    try {
        return JSON.parse(match[1]);
    } catch {
        return null;
    }
}

export function extractVariants(html = '', productLd = null) {
    const variants = [];
    const seen = new Set();

    const pushVariant = (v) => {
        if (variants.length >= 25) return;
        const name = v.name ? decodeHtmlEntities(String(v.name)).slice(0, 120) : null;
        const sku = v.sku ? String(v.sku).slice(0, 80) : null;
        const price = parseNumber(v.price);
        const in_stock = parseAvailability(v.in_stock);
        const key = `${sku || ''}|${name || ''}|${price ?? ''}`;
        if (seen.has(key) || (!name && !sku && price === null)) return;
        seen.add(key);
        variants.push({ name, price, sku, in_stock });
    };

    // 1. JSON-LD hasVariant
    if (Array.isArray(productLd?.hasVariant)) {
        for (const v of productLd.hasVariant) {
            const offer = Array.isArray(v?.offers) ? v.offers[0] : v?.offers;
            pushVariant({
                name: v?.name,
                sku: v?.sku,
                price: offer?.price ?? v?.price,
                in_stock: offer?.availability ?? v?.availability,
            });
        }
    }

    // 2. JSON-LD multiple offers
    if (Array.isArray(productLd?.offers) && productLd.offers.length > 1) {
        for (const offer of productLd.offers) {
            pushVariant({
                name: offer?.name || offer?.itemOffered?.name,
                sku: offer?.sku,
                price: offer?.price,
                in_stock: offer?.availability,
            });
        }
    }

    // 3. Salla Twilight / window.salla variants JSON
    if (variants.length === 0) {
        const sallaArr =
            tryParseEmbeddedJson(html, /"variants"\s*:\s*(\[\s*\{[\s\S]{1,12000}?\}\s*\])/) ||
            tryParseEmbeddedJson(html, /window\.salla\.product\s*=\s*(\{[\s\S]{1,15000}?\})\s*;/);
        const list = Array.isArray(sallaArr) ? sallaArr : Array.isArray(sallaArr?.variants) ? sallaArr.variants : [];
        for (const v of list) {
            pushVariant({
                name: v?.name || v?.title || v?.option_name,
                sku: v?.sku || v?.id,
                price: v?.sale_price ?? v?.price?.amount ?? v?.price,
                in_stock: v?.is_available ?? v?.in_stock ?? (typeof v?.quantity === 'number' ? v.quantity > 0 : true),
            });
        }
    }

    // 4. Zid product options JSON
    if (variants.length === 0) {
        const zidMatch = String(html).match(/zid\.products\.getProductOptions\s*\(\s*(\[[\s\S]{1,12000}?\])\s*\)/i);
        if (zidMatch) {
            try {
                const parsed = JSON.parse(zidMatch[1]);
                if (Array.isArray(parsed)) {
                    for (const v of parsed) {
                        pushVariant({
                            name: v?.name || v?.label || v?.value,
                            sku: v?.sku || v?.id,
                            price: v?.sale_price ?? v?.price,
                            in_stock: v?.in_stock ?? (typeof v?.quantity === 'number' ? v.quantity > 0 : true),
                        });
                    }
                }
            } catch {
                // Skip malformed Zid snippet
            }
        }
    }

    return variants;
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
        /\/collections?\/?$/i,
        /\/c\d+(?:\/|$|\?)/i,
        /\.(?:jpg|jpeg|png|webp|svg|css|js|xml)$/i,
    ];

    return [...new Set(urls)].filter((u) => {
        if (storeOrigin && !u.startsWith(storeOrigin)) return false;
        if (skipPatterns.some((re) => re.test(u))) return false;
        return productPatterns.some((re) => re.test(u));
    });
}

export function extractProductLinksFromHtml(html = '', storeOrigin = '') {
    const hrefs = [];
    const re = /href=["']([^"']+)["']/gi;
    let m;
    while ((m = re.exec(String(html))) !== null) {
        try {
            const resolved = new URL(decodeHtmlEntities(m[1]), storeOrigin || undefined).href;
            hrefs.push(resolved);
        } catch {
            // Skip malformed hrefs
        }
    }
    return filterProductUrls(hrefs, storeOrigin);
}

export function extractProductFromHtml(html = '', url = '', options = {}) {
    const opts = typeof options === 'string' ? { defaultCurrency: options } : options;
    const defaultCurrency = opts.defaultCurrency || 'SAR';
    const detectBnpl = opts.detectBnplAndPixels !== false;

    const canonical_url = canonicalizeUrl(url);
    const store_domain = getStoreDomain(url);
    const platform = detectPlatform(html, url);
    const jsonLd = extractJsonLdObjects(html);
    const meta = extractMetaTags(html);

    const productLd = jsonLd.find((node) => {
        const type = node?.['@type'];
        if (Array.isArray(type)) return type.some((t) => String(t).toLowerCase() === 'product');
        return String(type || '').toLowerCase() === 'product';
    });

    const rawOffer = Array.isArray(productLd?.offers) ? productLd.offers[0] : productLd?.offers;
    const sallaEmbedded = tryParseEmbeddedJson(html, /window\.salla\.product\s*=\s*(\{[\s\S]{1,15000}?\})\s*;/);

    const title = decodeHtmlEntities(
        productLd?.name ||
            sallaEmbedded?.name ||
            meta['og:title'] ||
            meta['twitter:title'] ||
            ''
    );

    const description_short = stripHtml(
        productLd?.description ||
            sallaEmbedded?.description ||
            meta['og:description'] ||
            meta.description ||
            '',
        500
    );

    const highPrice =
        parseNumber(rawOffer?.highPrice) ??
        parseNumber(sallaEmbedded?.regular_price) ??
        parseNumber(sallaEmbedded?.price?.amount);
    const basePrice =
        parseNumber(rawOffer?.priceSpecification?.price) ??
        parseNumber(rawOffer?.price) ??
        parseNumber(meta['product:price:amount']) ??
        parseNumber(meta['og:price:amount']);
    const lowPrice =
        parseNumber(rawOffer?.lowPrice) ??
        parseNumber(sallaEmbedded?.sale_price);

    let regular_price = highPrice ?? basePrice ?? null;
    let sale_price = null;

    if (lowPrice !== null && regular_price !== null && lowPrice < regular_price) {
        sale_price = lowPrice;
    } else if (basePrice !== null && highPrice !== null && basePrice < highPrice) {
        sale_price = basePrice;
    }

    const price = sale_price ?? basePrice ?? regular_price ?? lowPrice ?? null;
    if (regular_price === null && price !== null) {
        regular_price = price;
    }

    const discount_pct =
        regular_price !== null && price !== null && regular_price > 0 && price < regular_price
            ? Number((((regular_price - price) / regular_price) * 100).toFixed(2))
            : 0;

    const currency = (
        rawOffer?.priceCurrency ||
        sallaEmbedded?.currency ||
        meta['product:price:currency'] ||
        meta['og:price:currency'] ||
        defaultCurrency ||
        'SAR'
    )
        .toString()
        .toUpperCase()
        .trim();

    const price_sar = currency === 'SAR' && price !== null ? price : null;
    const skuRaw = productLd?.sku || productLd?.mpn || sallaEmbedded?.sku || meta['product:retailer_item_id'] || null;
    const sku = skuRaw ? String(skuRaw) : null;
    const in_stock = parseAvailability(
        rawOffer?.availability ??
            sallaEmbedded?.is_available ??
            meta['product:availability']
    );

    let image_url = null;
    if (Array.isArray(productLd?.image)) {
        image_url = typeof productLd.image[0] === 'string' ? productLd.image[0] : productLd.image[0]?.url || null;
    } else if (typeof productLd?.image === 'string') {
        image_url = productLd.image;
    } else if (productLd?.image?.url) {
        image_url = productLd.image.url;
    } else {
        image_url = meta['og:image'] || meta['twitter:image'] || null;
    }

    const variants = extractVariants(html, productLd);
    const bnpl_gateways = detectBnpl ? detectBnplAndPayments(html) : [];
    const marketing_pixels = detectBnpl ? detectMarketingPixels(html) : [];

    if (!title && price === null) {
        return null;
    }

    let score = 0;
    if (title) score += 0.25;
    if (price !== null) score += 0.35;
    if (sku) score += 0.1;
    if (image_url) score += 0.1;
    if (platform !== 'unknown') score += 0.1;
    if (variants.length > 0 || bnpl_gateways.length > 0) score += 0.1;
    const confidence_score = Number(Math.min(1, score).toFixed(2));

    const status = title && price !== null ? 'verified' : 'partial';

    return {
        url,
        canonical_url,
        store_domain,
        platform,
        title: title || 'Untitled Product',
        description_short,
        price,
        regular_price,
        sale_price,
        price_sar,
        discount_pct,
        currency,
        in_stock,
        sku,
        variants,
        bnpl_gateways,
        marketing_pixels,
        change_type: 'snapshot',
        previous_price: null,
        confidence_score,
        status,
        charged: false,
        image_url,
        scraped_at: new Date().toISOString(),
    };
}

export function extractStoreAuditFromHtml(html = '', url = '') {
    const canonical_url = canonicalizeUrl(url);
    const store_domain = getStoreDomain(url);
    const platform = detectPlatform(html, url);
    const meta = extractMetaTags(html);
    const title = decodeHtmlEntities(meta['og:site_name'] || meta['og:title'] || store_domain || '');
    const bnpl_gateways = detectBnplAndPayments(html);
    const marketing_pixels = detectMarketingPixels(html);
    const status = platform !== 'unknown' || bnpl_gateways.length > 0 || marketing_pixels.length > 0 || title
        ? 'verified'
        : 'partial';

    return {
        url,
        canonical_url,
        store_domain,
        platform,
        title: title || store_domain,
        bnpl_gateways,
        marketing_pixels,
        status,
        charged: false,
        scraped_at: new Date().toISOString(),
    };
}

export function computeDeltaChange(prevRecord, nextRecord) {
    if (!prevRecord) {
        return { change_type: 'new', previous_price: null };
    }

    const prevPrice = typeof prevRecord.price === 'number' ? prevRecord.price : null;
    const nextPrice = typeof nextRecord.price === 'number' ? nextRecord.price : null;

    if (prevPrice !== null && nextPrice !== null && nextPrice < prevPrice) {
        return { change_type: 'price_drop', previous_price: prevPrice };
    }
    if (prevPrice !== null && nextPrice !== null && nextPrice > prevPrice) {
        return { change_type: 'price_increase', previous_price: prevPrice };
    }
    if (prevRecord.in_stock === false && nextRecord.in_stock === true) {
        return { change_type: 'restocked', previous_price: prevPrice };
    }
    if (prevRecord.in_stock === true && nextRecord.in_stock === false) {
        return { change_type: 'out_of_stock', previous_price: prevPrice };
    }

    return { change_type: 'unchanged', previous_price: prevPrice };
}
