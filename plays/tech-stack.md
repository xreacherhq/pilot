---
name: tech-stack
title: Companies that use a certain tool
description: Finds companies whose website shows they use a certain tool, for an integration, a switch or an add-on pitch.
args: tool
channels: email
needs: free
---
1. Signed in (xreacher_company_insights is listed): xreacher_company_insights op search with technology "{{tool}}" (and the ICP's industry). Cost: often free, else 300 credits per $1; say the credits the answer reports. Logged out, or to add more: {{tool}}'s public customer, showcase or partner pages (web_search, web_fetch), find_companies with source `search` and "companies using {{tool}}" plus the ICP's market, and web_search for the tool's visible footprint (for example "powered by {{tool}}").
2. Dedupe: skip any domain list_leads already has.
3. research_company each one and check `tech_uses` for {{tool}} (`tech_mentions` only means the site names it, not that they use it). Keep it only if {{tool}} is in tech_uses and the company fits the saved offer and ICP. Write one line why.
4. find_people for the person who owns that tool (the team that uses it, or the founder). guess_email, verify_email. Keep only valid addresses.
5. save_leads into the list `tech-stack {{tool}}`, with `source` = "tech-stack: <the page where {{tool}} was seen>" and the fit line in `notes`.
6. Write each opener from the tool. Example: "Noticed [company] runs on {{tool}}. We plug into it and [result], with no change to how your team works."
7. queue_emails, then outbox_status. Launch it the way you normally launch a campaign with the user.

## Run it daily
Take the next page of the customer or showcase lists and new search results, and skip domains already in the list.

## Why it works
A company that already uses {{tool}} has the problem {{tool}} solves, so the message starts from something they chose.
