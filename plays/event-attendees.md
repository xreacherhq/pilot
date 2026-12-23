---
name: event-attendees
title: Speakers, sponsors and exhibitors at an event
description: Finds the people and companies listed on an event's public pages, to reach them before or right after the event.
args: event
channels: email
needs: free
---
1. web_search for "{{event}}" speakers, sponsors, exhibitors and agenda pages. Read them all with web_fetch (or the browser when a page is empty). Collect each name, company and role.
2. Dedupe: skip people and domains list_leads already has.
3. Keep only people whose company fits the saved offer and ICP. Write one line why. Drop the organisers and media partners unless they fit.
4. find_people when a company is listed without a person. guess_email, verify_email. Keep only valid addresses.
5. save_leads into the list `event-attendees {{event}}`, with `source` = "event-attendees: <the event page URL>" and the fit line in `notes`.
6. Write each opener from the event. Example: "Saw you're speaking at {{event}} on [topic]. Will you be there both days? I'd like to show you [offer] over a coffee."
7. queue_emails, then outbox_status. Launch it the way you normally launch a campaign with the user. Before the event: ask to meet there. After: refer to their talk or stand.

## Run it daily
Events add speakers and sponsors until the last week. Read the same pages again and add only the new names.

## Why it works
The event gives a shared place and date, so the ask is small and the timing is clear.
