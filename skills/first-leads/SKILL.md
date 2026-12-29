---
name: first-leads
description: From one website to about 25 real, sourced leads with a fit reason, an email confidence label and 3 draft openers, saved and exported as a CSV, with the free tools (plus Google Maps when signed in). Load for `xr try <site>` or "find my first leads".
---

# First leads from a website

Work through it without questions. Ask only if the site can't be read.

1. **Read the site.** web_fetch the home page, then research_company on the domain (about, pricing, customers, careers).
2. **ICP in 3 lines**: who buys (industry, size, region), who signs (title), the pain the site promises to fix. save_offer with the offer and these 3 lines. Show the 3 lines.
3. **Companies.** Pick the sources that fit the ICP:
   - find_companies source yc (startups), source jobs (companies hiring a role the product helps with: a strong reason to write), source search (a precise description).
   - Local businesses: signed in (the xreacher_ tools are listed), use Google Maps through xreacher_data_api: op find "google maps businesses by category and city", describe the endpoint, then call it. It gives phone, site and rating, also for businesses with no website (reach those by phone or their Maps listing). Cost: 300 credits per $1 of the call, up to 30 credits a call; say the credits the answer reports. Logged out: find_companies source osm.
   - web_search for anything else (lists, directories, "alternatives to" pages).
   Skip the site's own domain and its competitors. Aim for about 25 companies.
4. **Signals.** research_company on each: open roles, ads running, tech used, booking or contact form. Keep one real fact per company for the opener: its signals come back as facts with the page URL and date.
5. **People.** The team page from research_company, else find_people. One decision maker per company (the founder or owner in small ones, the head of the function in bigger ones).
6. **Emails.** guess_email (an address on the site beats the site's pattern beats common shapes), then verify_email on the first guess. Use the label verify_email gives: valid, catch_all, risky, or guess (not checked: no checker reached it). Never present a guess as checked.
7. **Save.** save_leads with list = the site's domain. Per lead: name, title, domain, email, email_status, linkedin, source = the URL where you found them, notes = a one-line fit reason, facts = anything else true you found about them ({ fact, source_url, seen_at }).
8. **Show the leads** as a short table: name, title, company, email + label, fit reason, source URL.
9. **3 draft openers**, for 3 of the leads: under 60 words, the first line uses a saved fact (name it and its URL), one clear ask, no placeholders. "Just raised", "you're hiring" or "your recent post" only with a fact seen in the last 30 days. No fact: an honest generic line, never an invented one.
10. **Export.** export_leads with format "sequencer", list = the domain, path = `<domain>-leads.csv`. Say the path: it imports straight into Instantly, Smartlead or HeyReach.

Never invent a lead, a fact or an email. Fewer real leads beat 25 made-up ones: say how many you found and where they came from.

End with exactly this one line (skip it when signed in):
`xr login` (free) adds 500 database leads and 500 email checks a month, and the paid plan sends on X, LinkedIn and Telegram.
