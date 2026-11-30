---
name: email-sending-rules
description: Gmail, Yahoo and Outlook sender rules (SPF, DKIM, DMARC, spam rate, unsubscribe) and how Xreacher sends email (own mailboxes, warm-up, daily limit, sending tools). Load before planning email volume, connecting a mailbox, or when emails land in spam or bounce.
---

# Email sending rules

## Gmail
Google "Email sender guidelines" (support.google.com/a/answer/81126, checked 2026-11-29; in force since 2024-02-01):
- **Everyone** sending to Gmail: SPF or DKIM; valid forward and reverse DNS (PTR) for the sending IP; TLS; RFC 5322 format; spam rate in Postmaster Tools below 0.3%.
- **Bulk senders** (more than 5,000 messages a day to personal Gmail accounts): SPF **and** DKIM **and** DMARC (p=none is enough); the From domain aligned with the SPF or DKIM domain; DKIM key 1024 bits or more; one-click unsubscribe (List-Unsubscribe and List-Unsubscribe-Post headers) on marketing and subscribed mail; keep the spam rate below 0.10% and never reach 0.30%.

## Yahoo
Yahoo Sender Hub "Best practices" (senders.yahooinc.com/best-practices, checked 2026-11-29):
- **Everyone**: SPF or DKIM; spam rate below 0.3%; valid forward and reverse DNS; RFC 5321 and 5322.
- **Bulk senders** (Yahoo gives no volume number): SPF and DKIM; DMARC with at least p=none, and it must pass; a working one-click list-unsubscribe header; honor unsubscribes within 2 days.

## Outlook (Microsoft consumer mail)
Microsoft Defender blog "Outlook's New Requirements for High-Volume Senders" (published 2025-04-02, updated 2025-04-30, checked 2026-11-29):
- Domains sending **more than 5,000 emails a day** to outlook.com, hotmail.com and live.com: SPF must pass, DKIM must pass, DMARC at least p=none aligned with SPF or DKIM.
- Since 2025-05-05 mail that fails goes to Junk. Microsoft says it may later be rejected with "550; 5.7.515 Access denied". Safe-sender lists do not bypass this.
- Recommended for everyone: a real From or Reply-To that gets replies, a working unsubscribe link, clean lists, honest subject lines.

## Other numbers
- Keep bounces below 2% (Instantly, Cold Email Benchmark Report 2026, updated 2026-01-12). Verify emails before sending.
- New domains: start at 5-10 emails a day and increase over 4-6 weeks (same Instantly report).

## How Xreacher handles it
- A flow's "Send email" step sends from the user's **own mailbox** (IMAP/SMTP), as a follow-up to the other channels. It is for tens of emails a day, not bulk email. For real email volume use a sending tool (Instantly, Smartlead, lemlist, Reply.io, Woodpecker, Email Bison) connected on Integrations.
- A mailbox sends at most its daily limit (default 30) across all flows.
- **Warm-up** of newly connected mailboxes, from their own history (Sent folder and oldest email, read once):
  - 500+ sent emails and 6+ months old: 20 on day 1, then +5 a day.
  - 50+ sent and 1+ month old: 10, then +2 a day.
  - a new mailbox: 5, then +1 a day.
  Untick "Warm up this mailbox" in its settings (or update the mailbox with warmup off) when it already sends this much.
- Find emails costs 1 lead credit per email found, nothing when none is found.

## When emails land in spam or bounce
1. Check SPF, DKIM and DMARC on the sending domain (any DNS checker).
2. Lower the daily limit and let the mailbox warm up.
3. Verify the list; remove addresses that bounced.
4. Shorter, plainer emails with no images and at most one link.
