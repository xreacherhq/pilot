---
name: deliverability-gates
description: Pre-send and in-campaign email deliverability checks (SPF/DKIM/DMARC, PTR, bounce, spam complaint, volume per mailbox, placement, list hygiene) with thresholds and sources. Load before blaming copy for a low email reply rate, or when an email campaign underperforms or bounces.
---

# Email deliverability gates

Run these before any copy verdict. If a gate fails, the finding is "fix deliverability", not "the copy is bad".

## Hard gates

| Gate | Threshold | Source |
|---|---|---|
| Authentication | SPF and DKIM for every sender; DMARC for bulk; From domain aligned with SPF or DKIM | Google sender guidelines, checked 2026-12-03 |
| PTR / reverse DNS | Valid forward and reverse DNS on the sending domain or IP | same |
| Transport | TLS | same |
| Message format | RFC 5322 | same |
| One-click unsubscribe | Required for marketing/subscribed mail above 5,000/day: `List-Unsubscribe` + `List-Unsubscribe-Post: List-Unsubscribe=One-Click`, plus a visible link | same |
| Spam complaint rate | Keep under 0.10%; avoid 0.30% or higher | Google Postmaster guidance, same |
| Hard bounce | Above 2% pause and clean the list | Woodpecker and Instantly guidance; Clientium median 1.85% |
| Volume per mailbox | Above 100 a day is risk; 1-20 a day had 2.0% reply vs 0.5% at 101-200 | Woodpecker benchmark |
| Inbox placement | Under 90% investigate | vendor placement tools, test not a benchmark |

Pause thresholds, not targets. A campaign can have great copy and still die at 6% bounce.

## Sequence

1. **Before launch:** auth, PTR, DMARC alignment, unsubscribe, list verification, bounce estimate, volume plan per mailbox, sending windows.
2. **First 100-200 sends:** bounce and complaint rate. Stop and clean before scaling.
3. **At 300+ delivered:** step curve versus the same-step benchmark; a step under half the benchmark with that volume is the step to change (Woodpecker median by step: 1.0 / 0.9 / 0.6 / 0.5 / 0.3 / 0.3% on delivered).
4. **Weekly:** placement test, unsubscribe, provider mix, domain reputation. Reputation lags; a fix can take days.

## List hygiene

- Verify before importing; remove hard bounces permanently and suppress role accounts unless intended.
- Do not reuse a burned domain for a new campaign; move to a warmed subdomain.
- Segment by source: opt-in, purchased, scraped. B2B Data Index claims 5-14% reply on opted-in vs 0.2-1.2% on scraped, so one blended bar is misleading.
- One spam-trap hit can outweigh hundreds of good sends.

## Positive-reply taxonomy

Never stop at "reply". Classify each reply:

- **Interested** — asks for info, agrees to a call, refers you on.
- **Not interested** — explicit no.
- **Out of office / auto-reply** — not a human reply.
- **Unsubscribe / do not contact.**
- **Bounce / delivery failure.**
- **Other / needs a human.**

Compute positive rate as interested ÷ delivered, and keep positive share, negative share, OOO and unsubscribe share separate. Require a human-labelled audit of at least 100 replies before trusting an AI classifier; a generic "reply" figure hides a bad campaign behind OOO.

## Facts that are not gates

- Opens are unreliable (Apple Mail Privacy Protection, image blocking). Use them as a hint only.
- Public spam corpora are concept-drifted; they lint copy, they do not predict placement.
- 44% open from one vendor is marketing mail, not cold email.

## What to tell the user

Name the failing gate, the number, and the fix. "Bounce is 4.1%, above the 2% stop line; the list was not verified, so we clean it and hold sending" beats "the copy tests poorly".
