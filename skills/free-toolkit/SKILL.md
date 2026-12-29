---
name: free-toolkit
description: How Pilot's free toolkit finds and reaches leads on its own (offer, company sources, research, decision makers, emails, sequences, replies, booking, mentions) and where each source is strong or weak. Load when planning a lead search or a first campaign with the free tools.
---

# The free toolkit, end to end

## 1. Offer first
save_offer with: what they sell, to whom (industry, size, role), the pain, proof (numbers, clients), the call to action, the sender's name and role. Learn it from their website with web_fetch, then fill gaps with 2-3 questions.

## 2. Companies: pick the source by the customer
- **Startups / tech**: find_companies source yc (filter batch, hiring, team size) and source search ("seed-stage B2B SaaS in Berlin").
- **Companies with a need right now**: source jobs with the role that signals the need (selling a sales tool → companies hiring "SDR"; recruiting help → hiring "recruiter"; marketing service → hiring "marketing manager").
- **Local businesses** (dentists, roofers, gyms, law firms): source osm with category + city. Free, but only places volunteers mapped (many are missing; say so). Places with only a phone or a Facebook page come back as osm:<type>/<id> with no_website: a good target for website or booking offers, reached by phone.
- **Anything else**: source search with a precise description, then research_company on each result.
- Bigger reach: Xreacher's lead databases (free account: 500 leads a month) search 1.9B+ people by title, company, country.

## 3. Research and signals
research_company reads the site and gives signals (no model): ads running (meta_pixel, google_ads_tag), online_booking false (a booking tool's opening), open_roles and role_titles (growth, needs), tech_uses (tools whose scripts run on the site: an integration angle or a competitor; tech_mentions are only named in the text, never "you use X"), contact_form, copyright_year (an old year = a stale site). Use one real signal in the first line of each email.

## 4. People and emails
- People pages from research_company often list the team; else find_people (LinkedIn and X profiles via search). Aim for 1-2 people per company: the owner/founder in small companies, the head of the function in bigger ones.
- guess_email gives likely addresses (an address on the site, then its pattern, then common shapes), then verify_email (labels valid, catch_all, risky, guess). Send only to valid; catch_all only if the user accepts ~50% bounces; never guesses.

## 5. Sequences
- 2-4 steps: a short first email (under ~120 words, one signal, one ask), follow-ups 3-5 days apart that add something new (a result, a resource, a different angle), a polite last one.
- queue_emails runs the pre-send check, keeps to each mailbox's daily cap (new mailboxes: warm up and start at 10-20 a day; see warmup-and-volume) and the lead's working hours, and stops on a reply.
- Fact-check each draft before queueing: every claim about the person must come from the research you saved (site, signals, notes, profile); cut what you can't source and pass the rest as facts_used (each must match a saved fact; timing claims need one under 30 days old; no fact = an honest generic line). No "hope this finds you well", "I came across your profile", "quick question" openers or em dashes: the check refuses them.

## 6. Replies and booking
check_replies regularly; answer real replies fast (answer_reply). When someone agrees to talk, offer two times from free_times in their time zone, then book_call. Opt-outs and bounces are handled automatically.

## 7. Warm leads
find_mentions with the pain in the customer's words ("looking for a cold email tool", "recommend a bookkeeper") finds people asking right now; reply where they asked, or reach them by email if their company is clear.
