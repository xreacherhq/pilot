// assets/screenshot-web.png: the Xreacher app's own Pilot view (its local, login-free
// /preview/pilot page; the app is closed source) with turns.mjs played into it by
// answering /api/agent/campaign in the browser. Nothing reaches a server.
// Usage (see ../screenshots.md): node scripts/screenshots/web.mjs <preview url> [out.png]
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

import { DRAFT, PROMPT, TURNS } from "./turns.mjs";

const need = createRequire(join(resolve(process.env.SHOTS_DEPS || "."), "x.js"));
const puppeteer = need("puppeteer-core");
const sharp = need("sharp");
const [url, out = "assets/screenshot-web.png"] = process.argv.slice(2);

// The app's stream events for one turn.
const events = (t) => [
  ...t.steps.flatMap((s) => [
    { type: "tool_start", activity: { ...s, args: {}, status: "running" } },
    { type: "tool_end", id: s.id, status: "success", result: s.result },
  ]),
  { type: "draft", draft: DRAFT },
  { type: "text", delta: t.text },
  t.ask ? { type: "ask", question: t.ask } : { type: "confirm", confirmation: t.confirm },
  { type: "done" },
];

const browser = await puppeteer.launch({ executablePath: process.env.CHROME || "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 1180, deviceScaleFactor: 1.25 });
let n = 0;
await page.setRequestInterception(true);
page.on("request", (req) => {
  if (req.method() === "POST" && req.url().endsWith("/api/agent/campaign"))
    return req.respond({ status: 200, contentType: "application/x-ndjson", body: events(TURNS[n++]).map((e) => `${JSON.stringify(e)}\n`).join("") });
  req.continue();
});
await page.goto(`${url}${url.includes("?") ? "&" : "?"}theme=dark`, { waitUntil: "networkidle2", timeout: 300_000 });
const button = (text) => page.waitForFunction((t) => [...document.querySelectorAll("button")].find((b) => b.textContent.includes(t)), { timeout: 30_000 }, text);
await page.type("textarea", PROMPT);
await page.keyboard.press("Enter");
await (await button("Yes, go")).click();
await button("Save list");
await new Promise((r) => setTimeout(r, 1500));
// The preview's own labels ("Local preview", the dev screen-size badge) are not the product;
// the "Connect your AI assistant" button shows a third-party logo.
await page.evaluate(() => {
  document.querySelector('[aria-label="Connect your AI assistant"]')?.style.setProperty("display", "none");
  for (const el of document.querySelectorAll("body *"))
    if (!el.childElementCount && /^(Local preview.*|\d+px)$/.test(el.textContent.trim())) (el.closest(".fixed") || el).style.display = "none";
});
const png = await page.screenshot();
await browser.close();
await sharp(png).png({ palette: true, quality: 90, effort: 10 }).toFile(resolve(out));
console.log(resolve(out));
