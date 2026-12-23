// Streaming speech-to-text relay for Mandarin Live.
// Browsers can't send an Authorization header on a WebSocket, and Vercel can't hold sockets open,
// so this Worker holds the AllModels key and pipes audio and transcripts between the two.
// Only holders of a short-lived token signed by the app (for signed-in users) get through.

const enc = new TextEncoder();
const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

/** Checks a `payload.signature` token made by the app's /api/relay-token; answers its claims or null. */
async function verify(token, secret) {
  if (!token || !secret) return null;
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  let ok = false;
  try {
    ok = await crypto.subtle.verify("HMAC", key, fromB64url(signature), enc.encode(payload));
  } catch {
    return null;
  }
  if (!ok) return null;
  try {
    const claims = JSON.parse(new TextDecoder().decode(fromB64url(payload)));
    if (!claims.exp || claims.exp < Date.now() / 1000) return null;
    if (!/^[\w.-]+\/[\w.-]+$/.test(claims.m) || !/^pcm_\d{4,5}$/.test(claims.f)) return null;
    return claims;
  } catch {
    return null;
  }
}

// A Worker may only send close codes 1000 and 3000-4999.
const sendableCode = (code) => (code === 1000 || (code >= 3000 && code <= 4999) ? code : 1000);

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/health") return new Response("ok");
    if (url.pathname !== "/stt") return new Response("Not found", { status: 404 });
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket")
      return new Response("Expected a WebSocket", { status: 426 });

    const origin = request.headers.get("Origin");
    const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim());
    if (origin && !allowed.includes(origin)) return new Response("Origin not allowed", { status: 403 });

    const claims = await verify(url.searchParams.get("token"), env.RELAY_SECRET);
    if (!claims) return new Response("Sign in to Mandarin Live first", { status: 401 });

    const query = new URLSearchParams({ model: claims.m, audio_format: claims.f, language: "zh" });
    if (claims.s) {
      // Speaker labels: ElevenLabs' own events, since only those say when two speakers turn out to be one.
      // A shorter pause than its default 1.5 s ends a phrase, so quick back-and-forth still breaks into lines.
      query.set("diarization", "true");
      query.set("event_format", "provider");
      query.set("silence_duration_ms", "600");
    }
    const upstreamResponse = await fetch(`https://api.allmodels.io/v1/stt?${query}`, {
      headers: { Upgrade: "websocket", Authorization: `Bearer ${env.ALLMODELS_API_KEY}` },
    });
    const upstream = upstreamResponse.webSocket;
    if (!upstream) {
      const detail = await upstreamResponse.text().catch(() => "");
      return new Response(`AllModels refused the stream (${upstreamResponse.status}) ${detail.slice(0, 200)}`, { status: 502 });
    }
    upstream.accept();

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();

    let closed = false;
    const closeBoth = (code, reason) => {
      if (closed) return;
      closed = true;
      try { server.close(sendableCode(code), String(reason || "").slice(0, 120)); } catch {}
      try { upstream.close(1000, "relay closed"); } catch {}
    };
    server.addEventListener("message", (event) => {
      try { upstream.send(event.data); } catch { closeBoth(1011, "upstream gone"); }
    });
    upstream.addEventListener("message", (event) => {
      try { server.send(event.data); } catch {}
    });
    server.addEventListener("close", () => closeBoth(1000, "client closed"));
    server.addEventListener("error", () => closeBoth(1000, "client error"));
    upstream.addEventListener("close", (event) => closeBoth(event.code, event.reason));
    upstream.addEventListener("error", () => closeBoth(4000, "AllModels stream failed"));

    return new Response(null, { status: 101, webSocket: client });
  },
};
