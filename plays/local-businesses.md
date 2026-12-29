---
name: local-businesses
title: Local businesses with a gap on their website
description: Finds local businesses of one kind in one area (Google Maps signed in, else OpenStreetMap), and reaches the ones whose site shows a gap your offer fills.
args: category area
channels: email
needs: free
---
1. Signed in (xreacher_data_api is listed): use Google Maps. xreacher_data_api op find "google maps businesses by category and city", describe the endpoint, then call it for "{{category}}" in "{{area}}" (no save_as: that keeps the rows in the cloud and answers with a sample). You get phone, site and rating, also for businesses with no website: keep those for a phone call or their Maps listing. Cost: 300 credits per $1 of the call, up to 30 credits a call; say the credits the answer reports. Logged out: find_companies with source `osm`, category "{{category}}" and area "{{area}}".
2. Dedupe: skip any domain list_leads already has. Logged out, tell the user the coverage line: OpenStreetMap is not every business in the area. Places with domain osm:<type>/<id> have no website of their own (no_website): phone them or reach them on their social page; research_company needs a real site.
3. research_company each one. Look at its buying signals: no online booking, ads running (Meta pixel or Google Ads tag), a contact form, an old copyright year. Keep a business only if it fits the saved offer and one signal matches what the offer fixes. Write one line why; drop the rest.
4. Take the owner's or manager's name from the team or about page, or find_people with title owner. Use an email on the site if there is one, else guess_email. verify_email every address; keep only valid ones.
5. save_leads into the list `local-businesses {{category}} {{area}}`, with `source` = "local-businesses: <the page that shows the signal>" and the fit line in `notes`.
6. Write each opener from the signal. Example: "Was looking at [business]'s site: there's no way to book online, so every booking is a phone call."
7. queue_emails with a short sequence per person, then outbox_status. Launch it the way you normally launch a campaign with the user. A business with no email but a contact form: read_skill contact-forms first.

## Run it daily
Listings change slowly. Each day, take the next area nearby (another city or district) instead of the same one, and skip domains already in the list.

## Why it works
The signal is on the business's own website, so the first line is about something true and checkable, not a guess.
