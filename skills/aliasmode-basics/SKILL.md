---
name: aliasmode-basics
description: When an antidetect browser actually helps, how AliasMode profiles, fingerprints, proxies and sessions keep multiple authorised accounts apart, and what it cannot promise. Load when a user asks about antidetect browsers, AliasMode, running several accounts, profiles, fingerprints, proxies, logins or account separation.
---

# Antidetect browsers and AliasMode

Facts below checked 2026-12-03 against AliasMode docs. Xreacher's own limits and warm-up live in the limits skills.

## Do they need one?

Ask one question first: **does the same person or machine need to be logged into more than one account, or keep a logged-in browser session?**

- **No** — one account, sending only through Xreacher's cloud: they do not need an antidetect browser. Xreacher sends server-side; the browser is a local/manual tool.
- **Yes** — several client or personal accounts on one computer; manual work in logged-in sessions; a stable session per account; importing existing AliasMode/AdsPower profiles.
- **Yes, or stop side logins** — sending through Xreacher but also logging into the same accounts on the phone or home browser. A stray login links accounts and can undercut the cloud setup.

Short answer for a user: "Only if you juggle several accounts or need separate logged-in browser sessions. Xreacher's own sending doesn't need it. It keeps accounts apart; it doesn't make you undetectable or ban-proof."

## What a profile really is

An antidetect browser is a normal Chromium or Firefox with a profile manager on top. One profile is closer to a separate laptop in another city than to an incognito window. It stores three layers together:

1. Cookies and site storage.
2. A browser fingerprint: user agent, screen, fonts, WebGL, timezone, language.
3. A proxy and therefore an IP.

Coherence matters more than randomising everything: a Windows user agent with macOS fonts, or a US IP with a GMT+7 clock, is itself a signal.

## The core rules

- **One account, one profile, one proxy.** Never share a profile or an exit between accounts.
- **Keep the pairing stable.** Same profile, same proxy country, same timezone and language for the life of the account. Changing country between launches reads as travel.
- **One identity per account.** Separate email and phone where possible; separate payment is stronger but often impractical. Do not reuse the same details across accounts.
- **Open only what you need.** AliasMode stores unlimited profiles, but RAM is the limit: plan roughly 2–4 GB per open browser (AliasMode docs; not a published measurement).
- **Use Chromium profiles for automation.** Firefox profiles have no CDP. AliasMode's own MCP notes warn that CloakBrowser profiles on one machine can be linked; prefer AliasMode Chromium for separate identities.
- **New identity is destructive.** AliasMode's "new identity" replaces the fingerprint/session; take it deliberately, not as a first fix.
- **Never use free proxies** for a logged-in account. Static residential is the sane default; rotation suits scraping, not a session.

## Proxies, and Xreacher's hard rule

- Datacenter proxies are cheap and known; residential/ISP look ordinary; mobile is hardest to block but often rotates.
- Match proxy country to the profile's timezone, language and the story of the account.
- Check leaks: WebRTC, DNS, IPv6 must follow the proxy, not the real connection.
- **For X in Xreacher the proxy must be HTTP or HTTPS with a username and password. SOCKS5 is refused.** An AliasMode profile on SOCKS5 must be switched to HTTP before import, or the row fails.
- Scale and Agency Max with more than 3 seats must bring their own proxy.

## Sessions and teams

- Keep the profile closed when not in use; close it cleanly so the session is saved.
- Do not move cookies between profiles by hand.
- A CDP or Playwright address returned by AliasMode's Local API (`ws.puppeteer`, or `ws.playwright` for Firefox) grants full control of that logged-in browser. Treat it as a credential.
- The Local API is loopback-only and has no authentication by design. Never expose 127.0.0.1:50400 through a tunnel or reverse proxy.
- On a shared machine, revoke the device the day someone stops needing it.
- Cloud and local can conflict: two opens of one profile at once look like a session clash.

## What it does not fix

- Email, phone, payment, social graph or behaviour. One mistaken cross-login can still link accounts, and a stored link usually does not expire.
- Platform reputation and automation detection. X's automation rules apply to every account however well separated.
- Bans. Never promise zero risk, and never create a new account to dodge a suspension.

## Xreacher fit

- Sending runs in Xreacher's cloud; AliasMode is for manual work and local separation.
- Pilot's browser reads public pages and does not log in, buy, post or message. On the local lane it drives the user's own AliasMode, using their own IP and profiles.
- Bulk import is AliasMode `.txt` full-profile export or AdsPower `.xlsx`, only on Scale and Agency Max, and only as many accounts as there are free X seats; the rest are skipped.
- X allows up to 10 accounts per person for different purposes. Xreacher's own limit is the seats on the plan.

## Numbers that are product or platform limits, not samples

- X cold DMs: about 7/day without Premium, 35 with Premium, 75 with Premium+.
- Xreacher per-account caps: X 500 first DMs/day, Telegram 500, LinkedIn 100 requests. The lower of campaign limit and account cap wins.
- AliasMode Local API: 14 documented operations, an AdsPower-compatible subset. Do not assume other AdsPower routes exist.

## Wording to avoid

| Don't say | Say instead |
|---|---|
| "Undetectable" | "It separates cookies, fingerprint and IP; behaviour and reputation still count." |
| "You won't get banned" | "It lowers the risk of accidental linking, not the platform's rules." |
| "Warm-up prevents suspension" | "Warm-up reduces friction; limits still apply." |
| "SOCKS5 works for X" | "X in Xreacher needs HTTP/HTTPS with credentials; SOCKS5 is refused." |
| "AliasMode is required" | "Xreacher's sending is in the cloud; AliasMode is for manual or local multi-account work." |
| "Unlimited accounts" | "X allows 10 per person; Xreacher allows your seats." |
