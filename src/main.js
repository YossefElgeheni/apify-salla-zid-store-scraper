import crypto from 'node:crypto';
import { Actor, log } from 'apify';
import { HttpCrawler } from 'crawlee';
import { ImpitHttpClient } from '@crawlee/impit-client';
import {
    canonicalizeUrl,
    computeDeltaChange,
    extractProductFromHtml,
    extractProductLinksFromHtml,
    extractSitemapUrls,
    filterProductUrls,
    isWafChallengeHtml,
} from './parser.js';
import { fetchWithEscalation } from './fetcher.js';
import { startStandbyServer } from './server.js';

const BATCH_EVENT_NAME = 'product-scraped';
const FREE_TIER_CAP = 25;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function isValidHttpUrl(raw) {
    try {
        const u = new URL(String(raw || '').trim());
        return u.protocol === 'http:' || u.protocol === 'https:';
    } catch {
        return false;
    }
}

async function discoverProductUrls(storeUrl, maxProducts, getProxyUrl, httpClient) {
    let origin;
    try {
        origin = new URL(storeUrl).origin;
    } catch {
        return [];
    }

    const sitemapCandidates = [
        `${origin}/sitemap.xml`,
        `${origin}/sitemap_products_1.xml`,
        `${origin}/products_sitemap.xml`,
    ];

    const discovered = [];

    for (const sitemapUrl of sitemapCandidates) {
        const res = await fetchWithEscalation(sitemapUrl, { getProxyUrl, httpClient, timeoutMs: 12000 });
        if (!res.ok || !res.html) continue;

        const locs = extractSitemapUrls(res.html);
        const nestedSitemaps = locs
            .filter((u) => u.endsWith('.xml') && /product|sitemap-\d+|\/ar\/sitemap|\/en\/sitemap/i.test(u))
            .slice(0, 5);

        discovered.push(...filterProductUrls(locs, ''));

        for (const nested of nestedSitemaps) {
            if (discovered.length >= maxProducts * 2) break;
            const nestedRes = await fetchWithEscalation(nested, { getProxyUrl, httpClient, timeoutMs: 12000 });
            if (nestedRes.ok && nestedRes.html) {
                const nestedOrigin = (() => { try { return new URL(nested).origin; } catch { return ''; } })();
                discovered.push(...filterProductUrls(extractSitemapUrls(nestedRes.html), nestedOrigin));
            }
        }

        if (discovered.length > 0) break;
    }

    // Fallback: discover real product links directly from storefront homepage HTML
    if (discovered.length === 0) {
        const homeRes = await fetchWithEscalation(storeUrl, { getProxyUrl, httpClient, timeoutMs: 12000 });
        if (homeRes.ok && homeRes.html) {
            discovered.push(...extractProductLinksFromHtml(homeRes.html, origin));
        }
    }

    if (discovered.length === 0) {
        discovered.push(storeUrl);
    }

    return [...new Set(discovered)].slice(0, maxProducts);
}

await Actor.init();

try {
    const metaOrigin = Actor.configuration?.metaOrigin ?? process.env.APIFY_META_ORIGIN;

    // === MODE 1: Multi-Tenant Server Actor + Streamable HTTP /mcp ===
    if (metaOrigin === 'STANDBY') {
        const port =
            Actor.configuration?.standbyPort ||
            Actor.configuration?.containerPort ||
            Number(process.env.ACTOR_WEB_SERVER_PORT || process.env.APIFY_CONTAINER_PORT) ||
            4321;
        const httpClient = new ImpitHttpClient({ browser: 'chrome' });
        let proxyConfig = null;
        try {
            proxyConfig = await Actor.createProxyConfiguration({
                groups: ['RESIDENTIAL'],
                countryCode: 'SA',
            });
        } catch {
            proxyConfig = null;
        }

        await startStandbyServer({
            port,
            log,
            fetchPage: (url) =>
                fetchWithEscalation(url, {
                    httpClient,
                    getProxyUrl: proxyConfig ? () => proxyConfig.newUrl() : null,
                }),
            charge: ({ eventName, count, requestId, idempotencyKey }) =>
                Actor.charge({ eventName, count, requestId, idempotencyKey }),
        });
    } else {
        // === MODE 2: Batch Mode (Crawlee v4 + ImpitHttpClient) ===
        const startedAt = new Date().toISOString();
        const runId = Actor.configuration?.actorRunId || process.env.ACTOR_RUN_ID || process.env.APIFY_ACTOR_RUN_ID || crypto.randomUUID();
        let input = {};
        try {
            input = (await Actor.getInput()) ?? {};
        } catch {
            input = {};
        }
        const {
            storeUrls = [],
            inputDatasetId = '',
            urlField = 'url',
            maxProducts = 50,
            includeOutOfStock = true,
            detectBnplAndPixels = true,
            monitorName = '',
            onlyChanges = false,
            useResidentialProxyOnBlock = true,
            proxyCountryCode = 'SA',
            enableStealthFallback = false,
            stealthActorId = 'apify/puppeteer-scraper',
            defaultCurrency = 'SAR',
            requestDelayMs = 300,
        } = input;

        const targetUrls = [];
        if (Array.isArray(storeUrls)) {
            for (const raw of storeUrls) {
                const trimmed = String(raw || '').trim();
                if (isValidHttpUrl(trimmed)) targetUrls.push(trimmed);
            }
        }

        if (inputDatasetId && String(inputDatasetId).trim()) {
            const sourceDs = await Actor.openDataset(String(inputDatasetId).trim());
            const { items } = await sourceDs.getData({ limit: 5000 });
            for (const row of items) {
                const candidate = String(row?.[urlField] || '').trim();
                if (isValidHttpUrl(candidate)) targetUrls.push(candidate);
            }
        }

        const uniqueInputUrls = [...new Set(targetUrls)];

        if (uniqueInputUrls.length === 0) {
            await Actor.pushData({
                url: '',
                canonical_url: '',
                store_domain: '',
                platform: 'unknown',
                title: 'Invalid Input',
                description_short: 'Provide at least one valid URL in storeUrls or inputDatasetId.',
                price: null,
                regular_price: null,
                sale_price: null,
                price_sar: null,
                discount_pct: 0,
                currency: defaultCurrency,
                in_stock: false,
                sku: null,
                variants: [],
                bnpl_gateways: [],
                marketing_pixels: [],
                change_type: 'snapshot',
                previous_price: null,
                confidence_score: 0,
                status: 'invalid_input',
                charged: false,
                image_url: null,
                scraped_at: new Date().toISOString(),
            });
            await Actor.setValue('RUN_SUMMARY', {
                version: '2.0.0',
                startedAt,
                finishedAt: new Date().toISOString(),
                status: 'invalid_input',
                urlsProvided: 0,
                pushed: 1,
                charged: 0,
                failed: 0,
                unchangedSkipped: 0,
            });
            log.warning('No valid URLs provided. Saved fail-closed diagnostic record and RUN_SUMMARY.');
        } else {
            const isAtHome = Boolean(Actor.configuration?.isAtHome ?? Actor.isAtHome?.());
            const isPaying = Boolean(Actor.configuration?.userIsPaying ?? (process.env.APIFY_USER_IS_PAYING === 'true'));
            const effectiveLimit = isAtHome && !isPaying ? FREE_TIER_CAP : Number.MAX_SAFE_INTEGER;

            let proxyConfig = null;
            if (useResidentialProxyOnBlock) {
                try {
                    proxyConfig = await Actor.createProxyConfiguration({
                        groups: ['RESIDENTIAL'],
                        countryCode: String(proxyCountryCode || 'SA').toUpperCase(),
                    });
                } catch {
                    proxyConfig = null;
                }
            }

            const httpClient = new ImpitHttpClient({ browser: 'chrome' });

            // Optional Named KV Store for Delta price-drop & restock monitoring
            const monitorKey = String(monitorName || '').trim().replace(/[^a-zA-Z0-9_-]/g, '-');
            let monitorStore = null;
            let prevSnapshot = {};
            const nextSnapshot = {};
            if (monitorKey) {
                monitorStore = await Actor.openKeyValueStore(`salla-zid-monitor-${monitorKey}`);
                prevSnapshot = (await monitorStore.getValue('SNAPSHOT')) || {};
            }

            const candidateUrls = [];
            for (const storeUrl of uniqueInputUrls) {
                log.info(`Discovering products from ${storeUrl} (limit: ${maxProducts})...`);
                const discovered = await discoverProductUrls(
                    storeUrl,
                    Math.min(maxProducts, effectiveLimit),
                    proxyConfig ? () => proxyConfig.newUrl() : null,
                    httpClient
                );
                candidateUrls.push(...discovered);
            }

            const queueUrls = [...new Set(candidateUrls)].slice(0, effectiveLimit);
            log.info(`Queued ${queueUrls.length} unique URLs (free-tier cap active: ${isAtHome && !isPaying}).`);

            const stats = {
                pushed: 0,
                charged: 0,
                failed: 0,
                unchangedSkipped: 0,
                tier2Escalations: 0,
                limitReached: false,
            };

            const crawler = new HttpCrawler({
                httpClient,
                maxConcurrency: 5,
                maxRequestRetries: 1,
                ignoreHttpErrorStatusCodes: [403, 404, 410, 429],
                retryOnBlocked: false,
                requestHandlerTimeoutSecs: 30,
                async requestHandler({ request, body, response, session, crawler: activeCrawler }) {
                    if (stats.limitReached || stats.pushed >= effectiveLimit) {
                        await activeCrawler.autoscaledPool?.abort();
                        return;
                    }

                    const statusCode = response?.status ?? response?.statusCode ?? 0;
                    const rawHtml = typeof body === 'string' ? body : body ? body.toString('utf8') : '';

                    // NEVER retry 404 / 410 through residential proxies
                    if (statusCode === 404 || statusCode === 410) {
                        stats.failed += 1;
                        log.warning(`HTTP ${statusCode} (not found, $0 billed): ${request.url}`);
                        return;
                    }

                    let html = rawHtml;
                    const blocked =
                        statusCode === 403 ||
                        statusCode === 429 ||
                        (statusCode >= 200 && statusCode < 300 && isWafChallengeHtml(html));

                    if (blocked) {
                        session?.retire();
                        if (proxyConfig && !request.userData?.escalated) {
                            stats.tier2Escalations += 1;
                            const escalated = await fetchWithEscalation(request.url, {
                                httpClient,
                                getProxyUrl: () => proxyConfig.newUrl(),
                            });
                            if (!escalated.ok) {
                                if (enableStealthFallback && escalated.status === 'blocked_waf' && stealthActorId) {
                                    try {
                                        const stealthRun = await Actor.call(stealthActorId, {
                                            startUrls: [{ url: request.url }],
                                            maxRequestsPerCrawl: 1,
                                            pageFunction: 'async function pageFunction(context) { return { html: await context.page.content() }; }',
                                        });
                                        if (stealthRun?.defaultDatasetId) {
                                            const ds = await Actor.openDataset(stealthRun.defaultDatasetId);
                                            const { items: stealthItems } = await ds.getData({ limit: 1 });
                                            if (stealthItems?.[0]?.html) {
                                                html = String(stealthItems[0].html);
                                            } else {
                                                stats.failed += 1;
                                                log.warning(`Tier-3 empty (${request.url}, $0 billed)`);
                                                return;
                                            }
                                        } else {
                                            stats.failed += 1;
                                            return;
                                        }
                                    } catch (stealthErr) {
                                        stats.failed += 1;
                                        log.warning(`Tier-3 failed (${stealthErr.message}, $0 billed): ${request.url}`);
                                        return;
                                    }
                                } else {
                                    stats.failed += 1;
                                    log.warning(`Tier-2 blocked (${escalated.status}, $0 billed): ${request.url}`);
                                    return;
                                }
                            } else {
                                html = escalated.html;
                            }
                        } else {
                            stats.failed += 1;
                            log.warning(`Blocked HTTP ${statusCode} ($0 billed): ${request.url}`);
                            return;
                        }
                    }

                    const item = extractProductFromHtml(html, request.url, {
                        defaultCurrency,
                        detectBnplAndPixels,
                    });

                    if (!item) {
                        stats.failed += 1;
                        log.warning(`No product metadata found ($0 billed): ${request.url}`);
                        return;
                    }

                    if (!includeOutOfStock && !item.in_stock) {
                        return;
                    }

                    const canonical = canonicalizeUrl(request.url);
                    if (monitorStore) {
                        const delta = computeDeltaChange(prevSnapshot[canonical], item);
                        item.change_type = delta.change_type;
                        item.previous_price = delta.previous_price;
                        nextSnapshot[canonical] = {
                            price: item.price,
                            in_stock: item.in_stock,
                            scraped_at: item.scraped_at,
                        };
                        if (onlyChanges && delta.change_type === 'unchanged') {
                            stats.unchangedSkipped += 1;
                            return;
                        }
                    }

                    // Strict Crawlee v4 PPE rule: NEVER call Actor.pushData(item, eventName)
                    // Charge separately first (setting item.charged accurately), then pushData, and abort if limit reached.
                    item.charged = false;
                    if ((item.status === 'verified' || item.status === 'partial') && typeof Actor.charge === 'function') {
                        try {
                            const chargeResult = await Actor.charge({
                                eventName: BATCH_EVENT_NAME,
                                count: 1,
                                idempotencyKey: `${runId}:${item.canonical_url}`,
                            });
                            item.charged = true;
                            stats.charged += 1;
                            if (chargeResult?.eventChargeLimitReached) {
                                stats.limitReached = true;
                                log.info('User event charge limit reached. Stopping crawler cleanly.');
                            }
                        } catch {
                            // Local run or PPE inactive
                        }
                    }

                    await Actor.pushData(item);
                    stats.pushed += 1;

                    if (stats.limitReached) {
                        await activeCrawler.autoscaledPool?.abort();
                    }

                    if (requestDelayMs > 0) {
                        await sleep(requestDelayMs);
                    }
                },
                failedRequestHandler({ request, error }) {
                    stats.failed += 1;
                    log.warning(`Request failed ($0 billed) ${request.url}: ${error?.message || 'unknown error'}`);
                },
            });

            await crawler.run(queueUrls.map((url) => ({ url })));

            if (monitorStore && Object.keys(nextSnapshot).length > 0) {
                await monitorStore.setValue('SNAPSHOT', { ...prevSnapshot, ...nextSnapshot });
            }

            const summary = {
                version: '2.0.0',
                startedAt,
                finishedAt: new Date().toISOString(),
                status: stats.pushed > 0 ? 'completed' : 'no_products_found',
                urlsProvided: uniqueInputUrls.length,
                urlsQueued: queueUrls.length,
                freeTierCapApplied: isAtHome && !isPaying && candidateUrls.length > FREE_TIER_CAP,
                pushed: stats.pushed,
                charged: stats.charged,
                failed: stats.failed,
                unchangedSkipped: stats.unchangedSkipped,
                tier2Escalations: stats.tier2Escalations,
                monitorName: monitorKey || null,
            };

            await Actor.setValue('RUN_SUMMARY', summary);
            log.info(`Finished v2.0.0. Pushed: ${stats.pushed}, Charged: ${stats.charged}, Failed: ${stats.failed}.`);
        }
    }
} catch (err) {
    log.exception(err, 'Fatal Actor runtime error');
    await Actor.fail(err?.message || 'Fatal Actor runtime error');
} finally {
    await Actor.exit();
}
