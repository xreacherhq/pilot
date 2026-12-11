---
name: campaign-diagnosis
description: Order in which to diagnose an underperforming campaign (sample size, deliverability, targeting, first message, follow-ups, offer/CTA) and the minimum sample before calling it good or bad, per channel. Load when a user asks why a campaign is weak, whether numbers are good, or what to change.
---

# Diagnosing a campaign

Order matters. Most "bad copy" verdicts are delivery or targeting. Work down and stop at the first real fault.

## 0. Is the sample big enough?

Below these floors, say "too early", show the interval, and change nothing structural.

| Channel | Minimum before a verdict |
|---|---|
| Email | 500 delivered per campaign (Clientium percentile floor; 100 minimum for a hint) |
| X DMs | 300 threads for direction, 1,000 for a campaign-rate verdict |
| Telegram | 200 delivered; campaign medians rest on few campaigns, so treat as soft |
| LinkedIn | 100 requests (acceptance), 50 accepted (reply) |

Never compare a campaign to a benchmark with a different denominator. Replies per sent, per delivered, per accepted and per conversation are different numbers.

## 1. Deliverability (email first)

Bounce above 2%, complaints above 0.3%, missing SPF/DKIM/DMARC, volume above 100 per mailbox, placement under 90%: fix before anything else. See `deliverability-gates`.

On X and Telegram the equivalents are sends failing, proxy errors, account status and rate limits; check account status before copy.

## 2. Targeting

- Acceptance or connection rate low on LinkedIn (<13-20%) is a list/profile problem, not copy.
- Email bounce high or replies from wrong roles: list and offer mismatch.
- X: little engagement on the first message with a normal account and healthy volume usually means the audience, not wording.
- Check list source and size. Bigger imported lists reply worse: Woodpecker 0-50 prospects 2.7% vs 10,001+ 0.5%.

## 3. First message

Judge against the right cohort and band, not the pooled average:

- Email: Clientium bands. Below 1% weak, 1-3% typical, above 3% strong, above 5% exceptional. Compare at the same list size and sector.
- X business: campaign median 6.17% (p25 1.96, p75 11.51). Under p25 with volume is copy or targeting.
- Telegram: campaign median 12.6% (published H2 2026 edition). Under ~8% is weak for the channel.
- LinkedIn: note reply around 3% falling; post-accept reply around 10%. Acceptance normal but reply low points at the message.

Check length, question, link and personalization against the measured cuts at xreacher.com/benchmarks and xreacher.com/telegram-benchmarks before rewriting wholesale. One variable at a time.

## 4. Follow-ups

Compare each step with the same-step figure (Woodpecker 1.0 / 0.9 / 0.6 / 0.5 / 0.3 / 0.3%). A step at half its benchmark with 300+ delivered is the step to change. Do not add touches to a step that already converts.

## 5. Offer and CTA

Only after 1-4 are clean. Signals: replies asking "what is this?", meetings low while replies are healthy, or a CTA that needs a call before value. Offer lifts measured by Gong: their problem first +20%, social proof +41%, pitching -57%, a compelling offer +28%.

## 6. Replies, not opens

A "reply" can be an out-of-office. Separate interested, not interested, OOO, unsubscribe, bounce and other; judge on interested ÷ delivered. Never optimise opens.

## What to report

One paragraph: the stage, the number, the benchmark and denominator, the fix. Then one action, not five. If two stages are broken, fix the earlier one first and say the later verdict is provisional.

## Common misreads

- A high raw reply rate with many OOO is not healthy; check positive share.
- A low rate on a 60-send campaign is noise.
- Adult/OFM volume distorts all-audience pooled numbers; use the business cohort for B2B.
- A reply rate compared across periods without the trend is unreliable; note the date of both.
