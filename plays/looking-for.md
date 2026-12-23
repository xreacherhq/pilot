---
name: looking-for
title: People asking for what you sell
description: Finds recent posts on Reddit, Hacker News and the web where someone asks for a tool or service like yours.
args: need
channels: email
needs: free
---
1. Run find_mentions with 3-4 wordings of the ask, for example "recommend {{need}}", "looking for {{need}}", "best {{need}}", "{{need}} alternative". Use days 14.
2. Dedupe: skip posts already handled (list_leads search by the post URL) and authors already in the list.
3. Read each post. Keep it only if the author is asking for themselves or their company and fits the saved offer and ICP. Write one line why. Drop vendors, people answering, and students.
4. Find who the author is: their profile, their site, or a company they name in the post. find_people and guess_email + verify_email when you know the company. Skip anyone you can't identify for sure: never guess a person from a username.
5. save_leads into the list `looking-for {{need}}`, with `source` = "looking-for: <post URL>" and the fit line in `notes`.
6. Write each opener from the post. Example: "Saw your post asking for a {{need}} that [their requirement]. That's what [offer] does: happy to show you in 10 minutes."
7. queue_emails, then outbox_status. Launch it the way you normally launch a campaign with the user. Where the place allows it, the user can also answer in the thread themselves.

## Run it daily
Run find_mentions with days 2, skip post URLs already in the list, and report the new posts with the best two first.

## Why it works
Someone who just asked for a recommendation is choosing now, and the message answers their own question.
