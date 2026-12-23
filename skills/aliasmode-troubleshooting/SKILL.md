---
name: aliasmode-troubleshooting
description: Fix AliasMode and antidetect problems in order - app, Local API, profile, proxy, leaks, session, limits, linking, Pilot browser, import. Use when AliasMode will not start or open a browser, a profile keeps logging out, a proxy fails, an account is restricted or linked, Pilot's browser fails, or an AliasMode import breaks.
---

# AliasMode troubleshooting

Work down the list in order and stop at the first failure; later symptoms are often caused by it. Exact strings matter when asking support. Checked 2026-12-03.

## Start here

1. **Is the symptom inside Xreacher sending?** Use the account status table below before touching the browser.
2. **Does the AliasMode app open?** No: OS/display/install. Linux needs x64, a graphical desktop and glibc 2.35+ (Ubuntu 22.04, Debian 12, Fedora 36+). On a headless server, use the source `serve` mode and the Local API instead of the desktop UI.
3. **Does `curl http://127.0.0.1:50400/status` answer?** No: app not running, API switched off, or port 50400 taken.
4. **Does the profile open?** No: engine still downloading, profile already open, or too little RAM. Restart the app and retry **one** profile. Roughly 2–4 GB per open browser; close others.
5. **Does the proxy preflight pass?** No: protocol, host, port or credentials. Authenticated HTTPS entries are rejected in validation; use HTTP with credentials or plain HTTPS.
6. **Do IP, timezone, language, WebRTC and DNS agree?** No: leak or mismatch. Fix WebRTC/DNS/IPv6/timezone, then retest outside a production profile.
7. **Does the account stay logged in?** No: session expired or challenged. Log in again in the same profile, check proxy stability, prefer credentials + 2FA secret in Xreacher.
8. **Is the account limited or suspended?** Stop automation, use the appeal path. Do not spawn a new account to get round it.
9. **Do two accounts look linked?** Audit profile, IP, fingerprint, email/phone/payment and behaviour. Separate going forward; a stored link often will not reverse.
10. **Is it a Pilot browser problem?** See the exact messages below.
11. **Is it an AliasMode import?** Check format, plan, proxy and seats below.

## Account status in Xreacher

| What the user sees | Meaning | Fix |
|---|---|---|
| "X ended the session." | Session expired or revoked | **Reconnect** |
| "The proxy is not working." | Proxy dead or blocked | **Change proxy** |
| "Adding it did not finish." | Wrong password, new-location block, slow proxy | Reconnect or re-add; check the proxy |
| "X locked this account." | Lock or challenge | **Unlock**; some need a password change on X first |
| "Login is paused for an hour." | Too many attempts | Wait, then reconnect |
| "Suspended" | Platform suspension | Reconnecting will not help; **Replace**, appeal, or remove |

## Browser and session

**Will not start** — confirm the OS requirements, reinstall or update the app, keep the exact error text. Do not delete profile data to "fix" startup.

**Browser does not open** — is the engine installed, is the profile already open, is RAM short? Restart the app, retry one profile. Firefox profile when automation is needed: switch to Chromium.

**Repeated logouts** — does the proxy change country between launches? Is the same profile open on another computer? Does the user also log in on a phone or home browser? Prefer credentials + 2FA secret for automatic re-login.

**Local API unavailable** — app running, API enabled, port free. Remember it has no authentication and is loopback-only.

## Pilot's exact messages

- "AliasMode isn't answering on this computer (127.0.0.1:50400). Open the AliasMode app first." → open AliasMode; on the local lane the CLI must be attached and AliasMode installed on that computer.
- "The browser started but gave no debug address." → Firefox profile; pick or create a Chromium profile.
- "That address is a private network." → use a public http(s) URL.
- "Browsing is for reading." → Pilot refuses clicks starting buy/pay/purchase/checkout/order/subscribe/donate/send/post/publish/tweet/reply/comment/delete/remove/follow/connect/invite/message. Let the user click it themselves.
- Empty page or 403 → try `web_fetch` first; then the browser; a site that blocks datacenter IPs needs the local lane or a phone IP.

## Import into Xreacher

- Format: AliasMode `.txt` full-profile export, or AdsPower `.xlsx`; other files fail.
- Plan: only Scale and Agency Max, active plan.
- Proxy: X needs HTTP/HTTPS with credentials. A SOCKS5 profile fails; switch it to HTTP first.
- Seats: only as many accounts as there are free X seats import; the rest are skipped. Proxies are checked row by row, 10 at a time.

## When to escalate

Escalate with the exact error, OS, AliasMode version and whether it reproduces in a fresh Chromium profile: repeated crashes after reinstall, a Local API that will not answer on a free port, a proxy preflight that fails with verified credentials on another machine, or an account suspended straight after a clean warm-up.
