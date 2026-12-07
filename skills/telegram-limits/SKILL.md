---
name: telegram-limits
description: Telegram spam limits (limited accounts, @SpamBot) and how Xreacher sends on Telegram (Premium only, daily limits, group joins, spintax). Load before planning Telegram volume, setting Telegram limits, or when a Telegram account is limited.
---

# Telegram limits

## What Telegram says
Telegram Spam FAQ (telegram.org/faq_spam, checked 2026-11-29). It gives no numbers:
- When people press "Report spam", moderators review the messages. If they agree, the account becomes **limited** for a while.
- A limited account can only message people who have its number saved as a contact (and reply to people who write first).
- A first time is "most likely" a few days. Repeat offences get longer limits.
- Wrongly limited accounts appeal through @SpamBot. Some numbers (virtual or VoIP, or a previous owner's activity) can trigger a harsh response with no sending at all.

## How Xreacher handles it
- Telegram campaigns send only from accounts with **Telegram Premium**. An account without it cannot be used.
- Daily message limit per account: leave it on Auto (the default). It adapts per account: a new account starts at 5 a day. A fixed number (10 to 20 is the usual range) only when the user asks, or after an account got limited.
- Campaigns with Auto daily limit on the engine adapt per account: they go down after Telegram's flood or spam limit and up after clean days, and rest after a restriction.
- Group joins: how many accounts may join the same group per day (default 10, max 30).
- Messages go out in spintax so no two leads get the same text. One message with 200 or more combinations is enough (the groups multiply: 4 groups of 4 options = 256); a second version only for a really different message or angle, not a rewording.
- Follow-ups count in the same daily limit as first messages, so a new campaign has the first message only; follow-ups are added when the user asks.
- Don't-contact-twice rules (per account, tag or campaign) keep two accounts from messaging the same person.

## When a Telegram account stops sending
1. "You can only send messages to mutual contacts": the account is limited. Rest it, lower its daily limit, and appeal at @SpamBot if it was wrong.
2. Premium ran out: it can't send until Premium is back.
3. The session is gone (logged out): reconnect with the phone, a code and maybe the 2FA password. A dead account is replaced, not reconnected.
