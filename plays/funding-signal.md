---
name: funding-signal
title: Companies that just raised money
description: Finds companies in a market that announced a funding round in the last weeks, while they plan how to spend it.
args: market
channels: email
needs: free
---
1. Signed in (xreacher_data_api is listed): xreacher_data_api op find "company funding rounds", describe the endpoint, then call it for {{market}} rounds from the last 30 days. Cost: 300 credits per $1 of the call, up to 30 credits a call; say the credits the answer reports. Logged out, or to add more: web_search for recent rounds, for example "{{market}} raises seed", "{{market}} series A announced", with the current month and year. Also find_companies with source `search` and "{{market}} startups that raised a round this month".
2. Dedupe: skip any domain list_leads already has.
3. Read the announcement (web_fetch) for the amount, the date and what they will spend it on. research_company each one. Keep it only if the round is from the last 30 days and the company fits the saved offer and ICP. Write one line why.
4. find_people for the buyer (founder at small companies, else the head of the team the money is for). guess_email, verify_email. Keep only valid addresses.
5. save_leads into the list `funding-signal {{market}}`, with `source` = "funding-signal: <announcement URL>" and the fit line in `notes`.
6. Write each opener from the announcement. Example: "Congrats on the seed round. You said the money goes into [growth plan]: that's where [offer] helps."
7. queue_emails, then outbox_status. Launch it the way you normally launch a campaign with the user.

## Run it daily
Search again for rounds announced since the last run, and skip domains already in the list.

## Why it works
A new round means new money and new plans, and the founders are buying for the next stage.
