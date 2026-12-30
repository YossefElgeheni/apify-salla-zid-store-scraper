import http from 'node:http';
import crypto from 'node:crypto';
import {
    canonicalizeUrl,
    extractProductFromHtml,
    extractStoreAuditFromHtml,
} from './parser.js';
import { fetchWithEscalation } from './fetcher.js';

const LIVE_EVENT_NAME = 'live-product-check';

const MCP_TOOLS = [
    {
        name: 'check_live_product',
        description:
            'Fetch and parse a single public Salla (سلة), Zid (زد), or Shopify product URL into flat JSON with price, regular_price, discount_pct, variants, in_stock, BNPL gateways, and marketing pixels. Charges one live-product-check event only on verified/partial extraction.',
        inputSchema: {
            type: 'object',
            required: ['url'],
            properties: {
                url: {
                    type: 'string',
                    description: 'Public product page URL.',
                },
                defaultCurrency: {
                    type: 'string',
                    default: 'SAR',
                    description: 'Fallback ISO 4217 currency code.',
                },
                detectBnplAndPixels: {
                    type: 'boolean',
                    default: true,
                    description: 'Detect MENA BNPL/payment providers and ad pixels.',
                },
            },
        },
    },
    {
        name: 'audit_store_bnpl',
        description:
            'Audit a public Salla, Zid, or Shopify storefront URL for e-commerce platform, MENA BNPL/payment gateways (Tabby, Tamara, Mada, STC Pay, Apple Pay, Paymob, Fawry), and marketing pixels. Charges one live-product-check event only on success.',
        inputSchema: {
            type: 'object',
            required: ['url'],
            properties: {
                url: {
                    type: 'string',
                    description: 'Public storefront URL.',
                },
            },
        },
    },
];

function sendJson(res, statusCode, payload, extraHeaders = {}) {
    if (res.writableEnded) return;
    const body = JSON.stringify(payload);
    res.writeHead(statusCode, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(body),
        ...extraHeaders,
    });
    res.end(body);
}

function readJsonBody(req, maxBytes = 1024 * 1024) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let total = 0;
        req.on('data', (chunk) => {
            total += chunk.length;
            if (total > maxBytes) {
                reject(new Error('Request body too large'));
                req.destroy();
                return;
            }
            chunks.push(chunk);
        });
        req.on('end', () => {
            const raw = Buffer.concat(chunks).toString('utf8').trim();
            if (!raw) return resolve({});
            try {
                resolve(JSON.parse(raw));
            } catch {
                reject(new Error('Invalid JSON payload'));
            }
        });
        req.on('error', reject);
    });
}

function getRequestId(req) {
    const headerVal = req.headers['x-actor-request-id'];
    if (typeof headerVal === 'string' && headerVal.trim()) {
        return headerVal.trim();
    }
    return crypto.randomUUID();
}

function isValidHttpUrl(raw) {
    try {
        const u = new URL(String(raw || '').trim());
        return u.protocol === 'http:' || u.protocol === 'https:';
    } catch {
        return false;
    }
}

export function createRequestHandler(deps = {}) {
    const fetchPage = deps.fetchPage || fetchWithEscalation;
    const charge = deps.charge || (async () => ({ eventChargeLimitReached: false }));

    async function handleLiveProduct(args, requestId) {
        const url = String(args?.url || '').trim();
        if (!isValidHttpUrl(url)) {
            return {
                url,
                canonical_url: url,
                status: 'invalid_input',
                charged: false,
                error: 'Parameter "url" must be a valid http:// or https:// URL.',
                scraped_at: new Date().toISOString(),
            };
        }

        const canonicalUrl = canonicalizeUrl(url);
        const fetched = await fetchPage(url);

        if (!fetched.ok) {
            return {
                url,
                canonical_url: canonicalUrl,
                status: fetched.status || 'site_changed',
                http_status: fetched.statusCode,
                charged: false,
                error: fetched.error || `Failed to fetch URL (HTTP ${fetched.statusCode})`,
                scraped_at: new Date().toISOString(),
            };
        }

        const product = extractProductFromHtml(fetched.html, url, {
            defaultCurrency: args?.defaultCurrency || 'SAR',
            detectBnplAndPixels: args?.detectBnplAndPixels !== false,
        });

        if (!product) {
            return {
                url,
                canonical_url: canonicalUrl,
                status: 'site_changed',
                charged: false,
                error: 'Page loaded but no structured product metadata was detected.',
                scraped_at: new Date().toISOString(),
            };
        }

        // Strict Multi-Tenant PPE rule: charge BEFORE sending the HTTP response
        // with run-wide-safe idempotency key `${requestId}:${canonicalUrl}`
        let charged = false;
        if (product.status === 'verified' || product.status === 'partial') {
            try {
                await charge({
                    eventName: LIVE_EVENT_NAME,
                    count: 1,
                    requestId,
                    idempotencyKey: `${requestId}:${canonicalUrl}`,
                });
                charged = true;
            } catch {
                charged = false;
            }
        }

        return { ...product, charged };
    }

    async function handleStoreAudit(args, requestId) {
        const url = String(args?.url || '').trim();
        if (!isValidHttpUrl(url)) {
            return {
                url,
                canonical_url: url,
                status: 'invalid_input',
                charged: false,
                error: 'Parameter "url" must be a valid http:// or https:// URL.',
                scraped_at: new Date().toISOString(),
            };
        }

        const canonicalUrl = canonicalizeUrl(url);
        const fetched = await fetchPage(url);

        if (!fetched.ok) {
            return {
                url,
                canonical_url: canonicalUrl,
                status: fetched.status || 'site_changed',
                http_status: fetched.statusCode,
                charged: false,
                error: fetched.error || `Failed to fetch storefront (HTTP ${fetched.statusCode})`,
                scraped_at: new Date().toISOString(),
            };
        }

        const audit = extractStoreAuditFromHtml(fetched.html, url);
        let charged = false;
        if (audit.status === 'verified' || audit.status === 'partial') {
            try {
                await charge({
                    eventName: LIVE_EVENT_NAME,
                    count: 1,
                    requestId,
                    idempotencyKey: `${requestId}:audit:${canonicalUrl}`,
                });
                charged = true;
            } catch {
                charged = false;
            }
        }

        return { ...audit, charged };
    }

    return async (req, res) => {
        const parsedUrl = new URL(req.url || '/', 'http://localhost');
        const pathname = parsedUrl.pathname;
        const method = (req.method || 'GET').toUpperCase();

        // Apify readiness probe — respond 200 OK immediately on GET /
        if (method === 'GET' && pathname === '/' && req.headers['x-apify-container-server-readiness-probe']) {
            return sendJson(res, 200, { status: 'ready' });
        }

        if (method === 'GET' && (pathname === '/' || pathname === '/health')) {
            return sendJson(res, 200, {
                status: 'ok',
                service: 'salla-zid-store-scraper-pro',
                version: '2.0.0',
                mcpPath: '/mcp',
                mode: 'multi-tenant',
            });
        }

        const requestId = getRequestId(req);

        if (method === 'POST' && pathname === '/v1/product') {
            let body;
            try {
                body = await readJsonBody(req);
            } catch (err) {
                return sendJson(res, 400, { status: 'invalid_input', charged: false, error: err.message });
            }
            const result = await handleLiveProduct(body, requestId);
            return sendJson(res, 200, result);
        }

        if (method === 'POST' && pathname === '/v1/audit') {
            let body;
            try {
                body = await readJsonBody(req);
            } catch (err) {
                return sendJson(res, 400, { status: 'invalid_input', charged: false, error: err.message });
            }
            const result = await handleStoreAudit(body, requestId);
            return sendJson(res, 200, result);
        }

        if (method === 'POST' && pathname === '/mcp') {
            let rpc;
            try {
                rpc = await readJsonBody(req);
            } catch (err) {
                return sendJson(res, 400, {
                    jsonrpc: '2.0',
                    id: null,
                    error: { code: -32700, message: err.message },
                });
            }

            const id = rpc?.id ?? null;
            const rpcMethod = rpc?.method;
            const params = rpc?.params || {};

            if (rpcMethod === 'notifications/initialized') {
                res.writeHead(202);
                res.end();
                return;
            }

            if (rpcMethod === 'initialize') {
                return sendJson(res, 200, {
                    jsonrpc: '2.0',
                    id,
                    result: {
                        protocolVersion: '2025-03-26',
                        capabilities: { tools: {} },
                        serverInfo: {
                            name: 'elgeheni-salla-zid-store-scraper-pro',
                            version: '2.0.0',
                        },
                    },
                });
            }

            if (rpcMethod === 'tools/list') {
                return sendJson(res, 200, {
                    jsonrpc: '2.0',
                    id,
                    result: { tools: MCP_TOOLS },
                });
            }

            if (rpcMethod === 'tools/call') {
                const toolName = params?.name;
                const args = params?.arguments || {};

                if (toolName === 'check_live_product') {
                    const data = await handleLiveProduct(args, requestId);
                    return sendJson(res, 200, {
                        jsonrpc: '2.0',
                        id,
                        result: {
                            content: [{ type: 'text', text: JSON.stringify(data) }],
                            isError: data.status === 'invalid_input',
                        },
                    });
                }

                if (toolName === 'audit_store_bnpl') {
                    const data = await handleStoreAudit(args, requestId);
                    return sendJson(res, 200, {
                        jsonrpc: '2.0',
                        id,
                        result: {
                            content: [{ type: 'text', text: JSON.stringify(data) }],
                            isError: data.status === 'invalid_input',
                        },
                    });
                }

                return sendJson(res, 200, {
                    jsonrpc: '2.0',
                    id,
                    error: { code: -32601, message: `Unknown MCP tool: ${toolName}` },
                });
            }

            return sendJson(res, 200, {
                jsonrpc: '2.0',
                id,
                error: { code: -32601, message: `Unsupported MCP method: ${rpcMethod}` },
            });
        }

        return sendJson(res, 404, { error: 'Not found', endpoints: ['/health', '/v1/product', '/v1/audit', '/mcp'] });
    };
}

export async function startStandbyServer({ port, fetchPage, charge, log }) {
    const handler = createRequestHandler({ fetchPage, charge });
    const server = http.createServer((req, res) => {
        Promise.resolve(handler(req, res)).catch((err) => {
            log?.error?.(`Unhandled server error: ${err.message}`);
            if (!res.writableEnded) {
                sendJson(res, 500, { status: 'site_changed', charged: false, error: 'Internal server error' });
            }
        });
    });

    server.on('error', (err) => {
        log?.error?.(`Fatal HTTP server error: ${err.message}`);
        process.exit(1);
    });

    await new Promise((resolve) => server.listen(port, resolve));
    log?.info?.(`Multi-Tenant Server Actor listening on port ${port} (MCP path: /mcp)`);

    await new Promise((resolve) => {
        const shutdown = () => server.close(() => resolve());
        process.once('SIGTERM', shutdown);
        process.once('SIGINT', shutdown);
    });
}
