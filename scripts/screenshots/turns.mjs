// Two real Pilot turns from the Xreacher dev server (2026-11-30), lightly trimmed, with
// made-up handles and no lead data. Both screenshots replay them (see ../screenshots.md).

export const PROMPT =
  "find 200 active B2B SaaS founders on X and draft a 3-step DM campaign. We run outbound so they don't need to hire SDRs; proof: 40 booked meetings a month for a Series A dev-tools client.";

export const TURNS = [
  {
    steps: [
      {
        "id": "t_017xAWFyf7",
        "name": "set_lead_sources",
        "title": "Lead sources: cold",
        "stage": "leads",
        "result": "One campaign for cold leads (a scraped list)."
      },
      {
        "id": "t_016YMP7cMC",
        "name": "set_campaign_name",
        "title": "Naming the campaign \"B2B SaaS founders, done-for-you outbound\"",
        "stage": null,
        "result": "Campaign named \"B2B SaaS founders, done-for-you outbound\""
      },
      {
        "id": "t_011ah4HDmv",
        "name": "skill",
        "title": "Reading the outreach-playbook guide",
        "stage": null,
        "result": "Loaded outreach-playbook"
      },
      {
        "id": "t_013eFzkikZ",
        "name": "skill",
        "title": "Reading the what-worked-here guide",
        "stage": null,
        "result": "Loaded what-worked-here"
      }
    ],
    text: "Plan: pull 200 from the lead database (active in the last 14 days), check them against the target, then write an opener plus 2 follow-ups.\n\n**Target:** founders, co-founders and CEOs of B2B SaaS companies on X. **Leaving out:** agencies, lead-gen and outbound shops (your competitors), recruiters, VCs and angels, consultants and coaches, and B2C or consumer apps.",
    ask: {"id":"q1","question":"Is that the right target?","options":[{"label":"Yes, go","value":"yes","description":null}],"allowCustom":true,"customPlaceholder":"Or adjust it, e.g. \"only US, seed to Series A\"","multiline":false,"multiSelect":false,"detailPlaceholder":null,"selected":[]},
  },
  {
    steps: [
      {
        "id": "t_01Q15eLSSN",
        "name": "remember",
        "title": "Noting that",
        "stage": null,
        "result": "Noted."
      },
      {
        "id": "t_01GaDqUSbb",
        "name": "mcp_search_lead_database",
        "title": "search lead database",
        "stage": null,
        "result": "67 people"
      }
    ],
    text: "The first database pull was messy. Plenty of the 50 people I saw fit, like @dana_ships (Fieldline CEO) and @mreyes_dev (Ledgerly CEO). But some hadn't posted since 2016 to 2024, and others weren't founders at all: product designers, fractional CMOs, GTM consultants.\n\n**What I want to do:** save **250 people** from the lead database as a new list, using tighter rules:\n- Their bio has to say \"SaaS\" plus founder, co-founder or CEO.\n- I'm leaving out bios with agency, recruiter, investor, consultant, fractional, freelance, coach, lead gen, designer or marketer.\n- Everyone must have posted, replied or reposted in the last 14 days. That's checked live, so you'll get fewer people but better ones.\n\n**Once you approve the card:**\n1. I'll check the list against the target and remove anyone who doesn't fit.\n2. I'll write your 3 steps: an opener built around the 40-meetings-a-month dev-tools result, then 2 follow-ups that each add something new.\n3. I'll ask which X accounts to send from.",
    confirm: {"id":"a1","title":"Save up to 250 people as \"B2B SaaS founders (lead database, active 14d)\"?","body":"This saves up to 250 people from the X lead database search into a new list \"B2B SaaS founders (lead database, active 14d)\". They count toward your monthly leads.","confirmLabel":"Save list"},
  },
];

/** The campaign draft as Pilot left it (the web panel shows it). */
export const DRAFT = {
  "name": "B2B SaaS founders, done-for-you outbound",
  "channel": "x",
  "selectedLeadList": [],
  "leadListSummaries": [],
  "warmSources": [],
  "scripts": [],
  "followUpScripts": [],
  "accountsToBeUsed": [],
  "accountSummaries": [],
  "settings": {
    "dmsPerDayMin": 20,
    "dmsPerDayMax": 50,
    "dailyLimitAuto": true,
    "skipPreviouslyContacted": true,
    "followupRatio": 50,
    "activeHourSettings": {
      "startHour": 8,
      "endHour": 20,
      "timezone": "UTC"
    },
    "followSettings": {
      "active": true,
      "followAll": true,
      "followLimit": 40,
      "unfollowActive": true,
      "unfollowDelay": 7
    },
    "likeSettings": {
      "active": true,
      "likeAll": true,
      "likeLimit": 40
    }
  },
  "sourcePlan": {
    "sources": [
      "cold"
    ],
    "followersTiming": null,
    "split": "one",
    "done": []
  }
};
