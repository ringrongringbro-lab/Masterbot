import { setEnv } from "./runtime.js";
import { tgCall } from "./telegram.js";
import { listClones } from "./kv.js";
import { getBotToken, getWebhookSecret } from "./config.js";
import { handleMainBot } from "./mainbot.js";
import { handleCloneBot } from "./storebot.js";
import { handleVerifyPage, handleVerifyApi } from "./verify.js";

async function resetWebhooks(origin) {
  const secret = getWebhookSecret();
  const set = async (token, path) => {
    const r = await tgCall(token, "setWebhook", { url: origin + path, secret_token: secret });
    return `${path}: ${r.ok ? "OK" : r.description}`;
  };
  const out = [await set(getBotToken(), "/tg/main")];
  for (const c of await listClones()) {
    if (c.status === "approved") out.push(await set(c.bot_token, `/tg/clone/${c.bot_id}`));
  }
  return out.join("\n");
}

const HOME_PAGE = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>File Store Bot</title></head>
 <body style="background:#121212;color:#fff;text-align:center;padding:50px;font-family:sans-serif">
 <h1 style="color:#0088cc">ðŸš€ File Store Bot â€” Cloudflare Workers</h1>
 <p>Bot is LIVE âœ…</p></body></html>`;

export default {
  async fetch(request, env, ctx) {
    setEnv(env);
    const url = new URL(request.url);

    if (url.pathname === "/") {
      return new Response(HOME_PAGE, { headers: { "Content-Type": "text/html" } });
    }

    // Hold-button verification page (shortener bypass protection)
    if (url.pathname === "/verify" && request.method === "GET") return handleVerifyPage(request);
    if (url.pathname === "/verify/api" && request.method === "POST") return handleVerifyApi(request);

    // Secret badalne par: /setup?token=MAIN_BOT_TOKEN kholo, saare webhook dobara set ho jayenge
    if (url.pathname === "/setup" && request.method === "GET") {
      if (!getBotToken() || url.searchParams.get("token") !== getBotToken()) return new Response("Unauthorized", { status: 401 });
      return new Response(await resetWebhooks(url.origin), { headers: { "Content-Type": "text/plain" } });
    }

    if (request.method !== "POST") return new Response("Method Not Allowed", { status: 405 });
    if (!getBotToken()) return new Response("BOT_TOKEN not set", { status: 500 });

    const secretHeader = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
    if (secretHeader !== getWebhookSecret()) return new Response("Unauthorized", { status: 401 });

    let update;
    try {
      update = await request.json();
    } catch {
      return new Response("Bad Request", { status: 400 });
    }

    const origin = url.origin;

    // Telegram expects a fast response to the webhook. We hand the actual
    // update handling to ctx.waitUntil() so the Worker keeps running it in
    // the background after the HTTP response below is already sent â€”
    // matters most for slower paths like /broadcast, which can involve a
    // lot of sequential KV writes.
    const work = (async () => {
      try {
        if (url.pathname === "/tg/main") {
          await handleMainBot(update, origin);
        } else if (url.pathname.startsWith("/tg/clone/")) {
          const botId = url.pathname.split("/").pop();
          if (botId) await handleCloneBot(update, botId, origin);
        }
      } catch (e) {
        console.error("Update handling error:", e);
      }
    })();
    ctx.waitUntil(work);

    return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } });
  },
};
