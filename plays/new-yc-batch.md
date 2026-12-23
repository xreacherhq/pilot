---
name: new-yc-batch
title: Founders in a new Y Combinator batch
description: Finds the founders of companies in a YC batch while they are setting up their stack and their first go-to-market.
args: batch
channels: email
needs: free
---
1. Run find_companies with source `yc` and batch "{{batch}}" (for example W26). Add query words from the saved offer if only some of the batch fits (for example "B2B", "developer tools").
2. Dedupe: skip any company whose domain list_leads already has.
3. research_company each one. Keep it only if it fits the saved offer and ICP. Write one line why it fits; drop the rest.
4. find_people with titles founder, co-founder, CEO, CTO (whoever buys what the user sells). guess_email, then verify_email. Keep only valid addresses.
5. save_leads into the list `new-yc-batch {{batch}}`, with `source` = "new-yc-batch: <their YC page or site URL>" and the fit line in `notes`.
6. Write each opener from what they are building. Example: "Congrats on getting into YC {{batch}}. Saw you're building [what they do]: most teams at your stage [the pain the offer fixes]."
7. queue_emails with a short sequence per person, then outbox_status. Launch it the way you normally launch a campaign with the user.

## Run it daily
YC adds companies to a batch's directory over the weeks around Demo Day. Run the same search again, skip domains already in the list, and only add companies new since the last run.

## Why it works
A new batch is a group of new companies choosing their tools at the same time, and their founders are the buyers and easy to reach.
