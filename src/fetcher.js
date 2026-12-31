import { ImpitHttpClient } from '@crawlee/impit-client';
import { isWafChallengeHtml } from './parser.js';

const DEFAULT_HEADERS = {
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'ar,en-US;q=0.9,en;q=0.8',
};

/**
 * 2-tier hybrid HTTP fetcher powered by Rust-based ImpitHttpClient (TLS/HTTP2/HTTP3 browser impersonation).
 * - Tier 1: Direct request (no proxy cost).
 * - Tier 2: Selective proxy retry ONLY on HTTP 403 / 429 or WAF challenge markers (NEVER on 404 or DNS errors).
 */
export async function fetchWithEscalation(url, options = {}) {
    const {
        timeoutMs = 15000,
        getProxyUrl = null,
        httpClient = new ImpitHttpClient({ browser: 'chrome' }),
    } = options;

    const doRequest = async (proxyUrl) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
            const req = new Request(url, {
                method: 'GET',
                headers: DEFAULT_HEADERS,
            });
            const res = await httpClient.fetch(req, {
                redirect: 'follow',
                signal: controller.signal,
                ...(proxyUrl ? { proxyUrl } : {}),
            });
            const statusCode = res.status ?? 0;
            const html = await res.text();
            return { statusCode, html };
        } finally {
            clearTimeout(timer);
        }
    };

    try {
        const tier1 = await doRequest(null);

        if (tier1.statusCode === 404 || tier1.statusCode === 410) {
            return { ok: false, statusCode: tier1.statusCode, html: '', status: 'not_found', tierUsed: 1 };
        }

        const isBlocked =
            tier1.statusCode === 403 ||
            tier1.statusCode === 429 ||
            (tier1.statusCode >= 200 && tier1.statusCode < 300 && isWafChallengeHtml(tier1.html));

        if (!isBlocked) {
            if (tier1.statusCode >= 200 && tier1.statusCode < 300) {
                return { ok: true, statusCode: tier1.statusCode, html: tier1.html, status: 'ok', tierUsed: 1 };
            }
            return {
                ok: false,
                statusCode: tier1.statusCode,
                html: '',
                status: tier1.statusCode >= 500 ? 'site_changed' : 'not_found',
                tierUsed: 1,
            };
        }

        // Selective Tier 2 proxy retry ONLY on 403 / 429 / WAF challenge
        if (typeof getProxyUrl === 'function') {
            const proxyUrl = await getProxyUrl();
            if (proxyUrl) {
                const tier2 = await doRequest(proxyUrl);
                if (tier2.statusCode >= 200 && tier2.statusCode < 300 && !isWafChallengeHtml(tier2.html)) {
                    return { ok: true, statusCode: tier2.statusCode, html: tier2.html, status: 'ok', tierUsed: 2 };
                }
                return {
                    ok: false,
                    statusCode: tier2.statusCode,
                    html: '',
                    status: tier2.statusCode === 429 ? 'rate_limited' : 'blocked_waf',
                    tierUsed: 2,
                };
            }
        }

        return {
            ok: false,
            statusCode: tier1.statusCode,
            html: '',
            status: tier1.statusCode === 429 ? 'rate_limited' : 'blocked_waf',
            tierUsed: 1,
        };
    } catch (err) {
        return {
            ok: false,
            statusCode: 0,
            html: '',
            status: 'site_changed',
            tierUsed: 1,
            error: err?.message || String(err),
        };
    }
}
