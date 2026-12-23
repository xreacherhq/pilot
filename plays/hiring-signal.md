---
name: hiring-signal
title: Companies hiring for a role your product helps with
description: Companies with an open job for that role right now, their decision maker and a checked email, saved and exported as a CSV.
args: role
channels: email
needs: free
---
Find companies that are hiring a {{role}} right now: an open role is a reason to write, because my product helps with that work.

1. If no offer is saved yet (setup_status), ask for my website once, read it and save_offer.
2. find_companies source jobs with role "{{role}}" (add a location if my offer names one). Aim for about 25 companies; skip recruiters and job boards.
3. research_company on each: keep the job title, when it was posted if shown, and one more real fact from their site.
4. One decision maker per company: the team page, else find_people (the founder in small companies, the head of the team that is hiring in bigger ones).
5. guess_email, then verify_email. Keep the label: valid, risky (catch_all, unknown) or guess (not checked).
6. save_leads with list "hiring-{{role}}": source = the job post URL, notes = one line on why they fit.
7. Show the leads as a short table, then write 3 short openers that name the open {{role}} role and connect it to my offer in one line.
8. export_leads with format "sequencer" and list "hiring-{{role}}", and say the CSV path.

Never invent a company, a job or an email.
