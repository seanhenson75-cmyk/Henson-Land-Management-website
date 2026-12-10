import { adsLabels, quoteConfig, submitQuote } from "./quote-handler.js";

const REDIRECTS = {
  '/septic-installation': '/septic/',
  '/septic-installation/': '/septic/',
  '/henson-ai.html': '/henson-ai/',
  '/index.html': '/',
  '/estimator': '/',
  '/estimator/': '/',
  '/forestry-estimator': '/',
  '/forestry-estimator/': '/',
};

// Single preferred host. Apex and plain http 301 here; workers.dev and localhost do not.
const CANONICAL_HOST = 'www.hensonlandmgmtllc.com';
const APEX_HOST = 'hensonlandmgmtllc.com';

function canonicalRedirect(url) {
  if (url.hostname !== APEX_HOST && url.hostname !== CANONICAL_HOST) return null;

  const dest = new URL(url.href);
  dest.protocol = 'https:';
  dest.hostname = CANONICAL_HOST;
  dest.port = '';

  const mapped = REDIRECTS[url.pathname];
  if (mapped) {
    const redirected = new URL(mapped, dest);
    redirected.search = url.search;
    return redirected;
  }

  if (dest.href === url.href) return null;
  return dest;
}

const LEAD_PAGES = new Set(['/', '/forestry-mulching', '/septic', '/septic-installation-laurens-sc', '/septic-installation-greenwood-sc', '/land-clearing', '/land-clearing-laurens-sc', '/excavation-grading', '/driveways-drainage', '/forestry-mulching-laurens-sc', '/forestry-mulching-greenwood-sc', '/excavation-laurens-sc', '/commercial-property-clearing-greenville-spartanburg', '/pond-creek-bank-clearing', '/kudzu-clearing', '/honeysuckle-brush-removal']);
const LONG_CACHE = /\.(mp4|m4v|webm|jpe?g|png|webp|gif|heic|js|css|woff2?|ico)$/i;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    const canonical = canonicalRedirect(url);
    if (canonical) {
      return Response.redirect(canonical.toString(), 301);
    }

    const apiPath = path.replace(/\/+$/, '') || '/';
    if (apiPath === '/api/estimate/config') return quoteConfig(request, env);
    if (apiPath === '/api/estimate') return submitQuote(request, env);
    if (apiPath === '/api/henson-ai' || apiPath === '/api/henson-ai.js') {
      return handleHensonAi(request, env);
    }

    const res = await env.ASSETS.fetch(request);
    const headers = new Headers(res.headers);
    headers.set('X-Robots-Tag', 'index, follow');

    const type = (res.headers.get('Content-Type') || '').toLowerCase();
    if (res.status === 200 && (LONG_CACHE.test(path) || type.startsWith('video/') || type.startsWith('image/'))) {
      headers.set('Cache-Control', 'public, max-age=31536000, immutable');
    } else if (type.includes('text/html') || path === '/' || path.endsWith('/') || path.endsWith('.html') || path.endsWith('.xml') || path.endsWith('robots.txt')) {
      headers.set('Cache-Control', 'public, max-age=0, must-revalidate');
    }

    const response = new Response(res.body, {
      status: res.status,
      statusText: res.statusText,
      headers
    });
    const tracking = adsLabels(env);
    if (url.hostname === CANONICAL_HOST && request.method === "GET" &&
        res.status === 200 && type.includes("text/html") && LEAD_PAGES.has(apiPath) &&
        Object.values(tracking).some(Boolean)) {
      return new HTMLRewriter().on("head", {element(head) {
        head.append('<script defer src="/lead-tracking-v1.js" data-quote="'+tracking.quote+
          '" data-call="'+tracking.call+'" data-text="'+tracking.text+'"></script>', {html:true});
      }}).transform(response);
    }
    return response;
  }
};

async function handleHensonAi(request, env) {
  const cors = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  };
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type'
      }
    });
  }
  if (request.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'method_not_allowed' }), {
      status: 405,
      headers: { ...cors, Allow: 'POST' }
    });
  }
  if (!env.GROQ_API_KEY) {
    return new Response(JSON.stringify({
      error: 'groq_not_configured',
      message: 'Henson AI cloud access is not configured yet.'
    }), { status: 503, headers: cors });
  }

  try {
    const body = await request.json().catch(() => ({}));
    const rawMessages = Array.isArray(body.messages) ? body.messages : [];
    const messages = rawMessages
      .filter((m) => m && ['user', 'assistant'].includes(m.role) && typeof m.content === 'string')
      .slice(-20)
      .map((m) => ({ role: m.role, content: m.content.slice(0, 12000) }));

    if (!messages.length || messages[messages.length - 1].role !== 'user') {
      return new Response(JSON.stringify({ error: 'invalid_messages' }), { status: 400, headers: cors });
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 45000);
    let upstream;
    try {
      upstream = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.GROQ_API_KEY}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model: 'openai/gpt-oss-120b',
          messages: [
            {
              role: 'system',
              content: 'You are Henson AI, a practical, intelligent general-purpose assistant. Give accurate, useful answers. Think carefully, be direct, and say when you are uncertain. Do not reveal hidden chain-of-thought.'
            },
            ...messages
          ],
          reasoning_effort: 'high',
          include_reasoning: false,
          temperature: 0.5,
          max_completion_tokens: 3500,
          stream: false
        }),
        signal: controller.signal
      });
    } finally {
      clearTimeout(timer);
    }

    const remaining = upstream.headers.get('x-ratelimit-remaining-requests');
    const reset = upstream.headers.get('x-ratelimit-reset-requests');

    if (upstream.status === 429) {
      return new Response(JSON.stringify({
        error: 'free_limit_reached',
        message: 'The free cloud AI limit has been reached. Henson AI stopped instead of using paid capacity.',
        retry_after: upstream.headers.get('retry-after') || null,
        reset: reset || null
      }), { status: 429, headers: cors });
    }

    if (!upstream.ok) {
      const detail = await upstream.text().catch(() => '');
      console.error('Groq error', upstream.status, detail.slice(0, 500));
      return new Response(JSON.stringify({
        error: 'cloud_unavailable',
        message: 'The free cloud AI is unavailable right now. No paid fallback was used.'
      }), { status: 503, headers: cors });
    }

    const data = await upstream.json();
    const answer = data?.choices?.[0]?.message?.content?.trim();
    if (!answer) {
      return new Response(JSON.stringify({
        error: 'empty_response',
        message: 'The cloud AI returned no answer.'
      }), { status: 502, headers: cors });
    }

    return new Response(JSON.stringify({
      answer,
      model: 'openai/gpt-oss-120b',
      free_only: true,
      remaining_requests: remaining,
      reset: reset
    }), { status: 200, headers: cors });
  } catch (err) {
    if (err?.name === 'AbortError') {
      return new Response(JSON.stringify({
        error: 'timeout',
        message: 'The free cloud AI took too long to respond. Try again.'
      }), { status: 504, headers: cors });
    }
    console.error('Henson AI error', err);
    return new Response(JSON.stringify({
      error: 'server_error',
      message: 'Henson AI could not reach the free cloud AI. No paid fallback was used.'
    }), { status: 500, headers: cors });
  }
}
