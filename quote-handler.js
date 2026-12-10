const ACTION = "estimate";
const MAX_BODY = 12_288;
const emailPattern = /^[^\s@<>]{1,64}@[^\s@<>]+\.[^\s@<>]+$/;
const label = (v) => typeof v === "string" && /^[A-Za-z0-9_-]{5,100}$/.test(v) ? v : "";
const fields = { name: 100, phone: 32, email: 254, location: 160, service: 100, description: 1500 };
const ready = (env) => Boolean(env.QUOTE_EMAIL?.send && env.QUOTE_TURNSTILE_SECRET &&
  label(env.QUOTE_TURNSTILE_SITE_KEY) && emailPattern.test(env.QUOTE_FROM || "") && emailPattern.test(env.QUOTE_TO || ""));
const json = (code, data, headers = {}) => Response.json(data, {status:code, headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff",...headers}});
export function quoteConfig(request, env) {
  if (request.method !== "GET") return json(405, {}, {Allow:"GET"});
  return json(200, {enabled:ready(env), siteKey:ready(env) ? env.QUOTE_TURNSTILE_SITE_KEY : ""});
}
export function adsLabels(env) {
  return {quote:label(env.ADS_QUOTE_LABEL), call:label(env.ADS_CALL_LABEL), text:label(env.ADS_TEXT_LABEL)};
}
async function readBody(request) {
  if (Number(request.headers.get("Content-Length")) > MAX_BODY) throw new RangeError();
  if (!request.body) throw new SyntaxError();
  let size = 0, text = "";
  const decoder = new TextDecoder("utf-8", {fatal:true});
  const reader = request.body.getReader();
  try {
    while (true) {
      const {value, done} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY) { await reader.cancel().catch(()=>{}); throw new RangeError(); }
      text += decoder.decode(value,{stream:true});
    }
    return JSON.parse(text + decoder.decode());
  } finally { reader.releaseLock(); }
}
export async function submitQuote(request, env, verifyFetch = fetch) {
  const url = new URL(request.url);
  if (request.method !== "POST") return json(405,{error:"method_not_allowed"},{Allow:"POST"});
  if (request.headers.get("Origin") !== url.origin) return json(403,{error:"wrong_origin"});
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("Content-Type") || "")) return json(415,{error:"invalid_type"});
  if (!ready(env)) return json(503,{error:"offline"});
  let body;
  try { body = await readBody(request); }
  catch (err) { return json(err instanceof RangeError ? 413 : 400,{error:"bad_request"}); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return json(400,{error:"bad_request"});
  const clean = {};
  for (const [name,max] of Object.entries(fields)) {
    const val = typeof body[name] === "string" ? body[name].trim() : "";
    if ((!val && name !== "email") || val.length > max ||
      (name !== "description" && /[\u0000-\u001f\u007f]/.test(val))) return json(400,{error:"bad_fields"});
    clean[name] = val;
  }
  const phoneDigits = clean.phone.replace(/\D/g,"");
  if (!/^\+?[\d(). -]+$/.test(clean.phone) || phoneDigits.length < 10 || phoneDigits.length > 15 ||
    (clean.email && !emailPattern.test(clean.email))) return json(400,{error:"bad_fields"});
  if (typeof body.token !== "string" || !body.token || body.token.length > 2048) return json(422,{error:"verify"});
  try {
    const args = new URLSearchParams({secret:env.QUOTE_TURNSTILE_SECRET,response:body.token});
    const reply = await verifyFetch("https://challenges.cloudflare.com/turnstile/v0/siteverify",{
      method:"POST", body:args, signal:AbortSignal.timeout(8000)
    });
    if (!reply.ok) return json(503,{error:"offline"});
    const proof = await reply.json();
    if (!proof.success || proof.hostname !== url.hostname || proof.action !== ACTION) return json(422,{error:"verify"});
    const ref = crypto.randomUUID();
    const message = await env.QUOTE_EMAIL.send({
      to:env.QUOTE_TO, from:env.QUOTE_FROM, subject:"Website estimate request | Henson Land Management",
      text:["Reference: "+ref,"Name: "+clean.name,"Phone: "+clean.phone,"Email: "+(clean.email||"Not provided"),
        "Job location: "+clean.location,"Service: "+clean.service,"","Project:",clean.description].join("\n")
    });
    if (!message?.messageId) return json(503,{error:"offline"});
    return json(201,{received:true,reference:ref});
  } catch { return json(503,{error:"offline"}); }
}
