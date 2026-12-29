import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Duplex } from "node:stream";

import { beforeEach, describe, expect, it } from "vitest";

process.env.XREACHER_DIR = mkdtempSync(join(tmpdir(), "xr-free-"));
process.env.XR_NO_SENDER = "1";

const { resetDb, run, get, getKey } = await import("../src/free/db.js");
const { preSendCheck, nextWindow, queueSequences, sendDue, recordIncoming, outboxStatus, textHash } = await import("../src/free/outbox.js");
const { parseDdg } = await import("../src/free/web.js");
const { parseLinkedInTitle, parseXTitle, emailShapes, learnShape, saveLeads, listLeads, exportLeads, guessEmail, verifyEmail, sourceFacts, smtpRcpt } = await import("../src/free/people.js");
const { signalsIn, emailsIn, socialsIn, techIn, researchCompany } = await import("../src/free/site.js");
const { findCompanies, isListPage, companiesInList } = await import("../src/free/sources.js");
const { PLATFORMS } = await import("../src/free/web.js");
const { parseIcs, providerOf } = await import("../src/free/booking.js");
const { stripQuoted } = await import("../src/free/mail.js");
const { FREE_TOOLS, readSkill, accountTools } = await import("../src/free/tools.js");

beforeEach(() => {
  resetDb();
});

describe("pre-send check", () => {
  const ok = { to: "jane@acme.com", subject: "Quick one", body: "Hi Jane, saw you're hiring two SDRs. Worth a chat?", email_status: "valid" };
  it("passes a clean email", () => expect(preSendCheck(ok)).toEqual({ ok: true, problems: [] }));
  it("catches placeholders, 'Hi name', links, spam, length and unverified addresses", () => {
    const p = (o: any) => preSendCheck({ ...ok, ...o }).problems.join(" | ");
    expect(p({ body: "Hi {{first_name}}, ..." })).toContain("placeholder");
    expect(p({ body: "Hi [Company] team" })).toContain("placeholder");
    expect(p({ body: "Hey name, quick one" })).toContain("never filled in");
    expect(p({ body: "a https://a.com b https://b.com c https://c.com" })).toContain("3 links");
    expect(p({ body: "word ".repeat(300) })).toContain("300 words");
    expect(p({ body: "This is 100% free, act now" })).toContain("spam");
    expect(p({ email_status: "guess" })).toContain("isn't verified");
    expect(p({ email_status: "catch_all" })).toContain("catch-all");
    expect(preSendCheck({ ...ok, email_status: "catch_all", allow_catch_all: true }).ok).toBe(true);
    expect(p({ person_status: "opted_out" })).toContain("opted_out");
    expect(p({ subject: "" })).toContain("no subject");
    expect(preSendCheck({ ...ok, subject: "", step: 2 }).ok).toBe(true);
  });
});

describe("working hours", () => {
  it("keeps a time inside Mon-Fri 8-17 and moves the rest to the next window", () => {
    const tue10Berlin = new Date("2026-12-22T09:00:00Z"); // 10:00 in Berlin
    expect(nextWindow(tue10Berlin, "Europe/Berlin").toISOString()).toBe(tue10Berlin.toISOString());
    const tue20Berlin = new Date("2026-12-22T19:30:00Z");
    expect(nextWindow(tue20Berlin, "Europe/Berlin").toISOString()).toBe("2026-12-23T07:00:00.000Z");
    const sat = new Date("2026-12-26T12:00:00Z");
    expect(nextWindow(sat, "America/New_York").toISOString()).toBe("2026-12-28T13:00:00.000Z");
  });
});

describe("search and parsing", () => {
  it("reads DuckDuckGo results without ads", () => {
    const html = `<div class="result results_links results_links_deep web-result"><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Facme.com%2F&amp;rut=x">Acme &amp; Co</a><a class="result__snippet" href="#">Best <b>widgets</b></a></div>
    <div class="result results_links results_links_deep result--ad"><a class="result__a" href="https://duckduckgo.com/y.js?ad=1">Ad</a></div>`;
    expect(parseDdg(html)).toEqual([{ title: "Acme & Co", url: "https://acme.com/", snippet: "Best widgets" }]);
  });
  it("reads LinkedIn and X result titles", () => {
    expect(parseLinkedInTitle("Jane Doe - CEO - Acme | LinkedIn")).toEqual({ name: "Jane Doe", title: "CEO", company: "Acme" });
    expect(parseLinkedInTitle("Jane Doe – Founder at Acme Inc – LinkedIn")).toEqual({ name: "Jane Doe", title: "Founder", company: "Acme Inc" });
    expect(parseXTitle("Jane Doe (@janed) / X", "https://x.com/janed")).toEqual({ name: "Jane Doe", x: "https://x.com/janed" });
  });
  it("guesses email shapes and learns the company's", () => {
    expect(emailShapes("José García", "acme.com").slice(0, 3)).toEqual(["jose.garcia@acme.com", "jose@acme.com", "jgarcia@acme.com"]);
    expect(learnShape(["jdoe@acme.com", "info@acme.com"], ["John Doe"])).toBe("flast");
  });
  it("reads emails, socials and buying signals from a page", () => {
    const html = `<script src="https://connect.facebook.net/en_US/fbevents.js"></script><script>gtag('config','AW-123456789')</script>
      <link href="https://cdn.shopify.com/x.css"><a href="https://calendly.com/acme/demo">Book</a>
      <a href="https://boards.greenhouse.io/acme">Jobs</a><a href="https://www.linkedin.com/company/acme/">in</a><a href="https://x.com/acmehq">x</a>
      <form><input type="email" name="email"><textarea></textarea></form> mail: sales@acme.com logo@2x.png © 2019 Acme`;
    const links = ["https://calendly.com/acme/demo", "https://boards.greenhouse.io/acme", "https://www.linkedin.com/company/acme/", "https://x.com/acmehq"];
    const s = signalsIn(html, links);
    expect(s.tech_uses).toContain("Shopify");
    expect(s).toMatchObject({ online_booking: true, booking_tool: "calendly.com", meta_pixel: true, google_ads_tag: true, contact_form: true, copyright_year: 2019 });
    expect(s.ats).toContain("greenhouse.io/acme");
    expect(emailsIn(html, "acme.com")).toEqual(["sales@acme.com"]);
    expect(socialsIn(links)).toMatchObject({ linkedin_company: ["https://www.linkedin.com/company/acme"], x: ["https://x.com/acmehq"] });
  });
  it("cuts the quoted email from a reply", () => {
    expect(stripQuoted("Sounds good, Tuesday?\n\nOn Mon, Dec 21, 2026 at 9:00 AM Bob <b@x.com> wrote:\n> Hi Jane")).toBe("Sounds good, Tuesday?");
  });
});

describe("booking", () => {
  it("knows booking links", () => {
    expect(providerOf("https://cal.com/bob/30min")).toBe("calcom");
    expect(providerOf("https://calendly.com/bob/intro")).toBe("calendly");
    expect(providerOf("https://app.iclosed.io/e/bob/discovery")).toBe("iclosed");
    expect(providerOf("https://example.com")).toBeNull();
  });
  it("reads busy times from ICS, with weekly repeats", () => {
    const ics = "BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART:20261222T100000Z\nDTEND:20261222T110000Z\nEND:VEVENT\nBEGIN:VEVENT\nDTSTART;TZID=Europe/Berlin:20261221T090000\nDTEND;TZID=Europe/Berlin:20261221T093000\nRRULE:FREQ=WEEKLY\nEND:VEVENT\nBEGIN:VEVENT\nDTSTART:20261223T100000Z\nDTEND:20261223T110000Z\nTRANSP:TRANSPARENT\nEND:VEVENT\nEND:VCALENDAR";
    const busy = parseIcs(ics, Date.parse("2027-01-05T00:00:00Z"));
    expect(busy[0]).toEqual({ start: Date.parse("2026-12-22T10:00:00Z"), end: Date.parse("2026-12-22T11:00:00Z") });
    expect(busy.filter((b) => b.end - b.start === 1_800_000).map((b) => new Date(b.start).toISOString())).toEqual(["2026-12-21T08:00:00.000Z", "2026-12-28T08:00:00.000Z", "2027-01-04T08:00:00.000Z"]);
    expect(busy).toHaveLength(4);
  });
});

describe("leads, outbox and replies", () => {
  const graphBox = () =>
    run("INSERT INTO mailboxes (address, kind, config, daily_cap) VALUES (?,?,?,?)", "me@mine.com", "graph", JSON.stringify({ client_id: "c", tenant: "t", refresh_token: "r", access_token: "tok", expires_at: Date.now() + 3_600_000 }), 2);

  it("saves, updates and lists leads", () => {
    expect(saveLeads([{ name: "Jane Doe", email: "Jane@Acme.com", title: "CEO", email_status: "valid", timezone: "Europe/Berlin" }], "test")).toEqual({ added: 1, updated: 0 });
    expect(saveLeads([{ email: "jane@acme.com", title: "Founder" }])).toEqual({ added: 0, updated: 1 });
    expect(listLeads({ list: "test" })).toMatchObject([{ name: "Jane Doe", title: "Founder", domain: "acme.com", email: "jane@acme.com", status: "new" }]);
  });

  it("exports a CSV that Instantly, Smartlead and HeyReach import as it is", () => {
    saveLeads(
      [
        { name: "Jane van Doe", email: "jane@acme.com", title: "CEO", email_status: "valid", linkedin: "https://linkedin.com/in/jane", source: "https://acme.com/team", notes: "Hiring 3 SDRs, says so on careers", facts: [{ fact: "Uses HubSpot", source_url: "https://acme.com", seen_at: "2026-12-20", kind: "tech" }, { fact: "Hiring 3 SDRs", source_url: "https://acme.com/careers", seen_at: "2026-12-01", kind: "hiring" }] },
        { name: "Bob Roe", email: "bob@beta.com", email_status: "catch_all" },
        { name: "Ann Lee", email: "ann@gamma.com" },
      ],
      "acme.com",
    );
    const file = join(process.env.XREACHER_DIR!, "seq.csv");
    expect(exportLeads(file, { list: "acme.com", format: "sequencer" }).rows).toBe(3);
    const [head, ...rows] = readFileSync(file, "utf8").trim().split("\n");
    expect(head).toBe("email,first_name,last_name,company,website,title,linkedin,fit_reason,source,email_confidence,signal_1,signal_url,signal_date");
    // the hiring fact beats the newer tech one: a reason to write now comes first
    expect(rows).toContain("jane@acme.com,Jane,van Doe,acme.com,https://acme.com,CEO,https://linkedin.com/in/jane,\"Hiring 3 SDRs, says so on careers\",https://acme.com/team,valid,Hiring 3 SDRs,https://acme.com/careers,2026-12-01");
    expect(rows.find((r) => r.startsWith("bob@"))?.endsWith(",catch_all,,,")).toBe(true);
    expect(rows.find((r) => r.startsWith("ann@"))?.endsWith(",guess,,,")).toBe(true);
    // Without the format: the full export as before.
    exportLeads(file, { list: "acme.com" });
    expect(readFileSync(file, "utf8").split("\n")[0]).toBe("name,title,company,domain,email,email_status,linkedin,x,timezone,status,list,signals,facts");
  });

  it("queues sequences, refuses bad ones, sends in working hours inside the cap, stops on reply", async () => {
    graphBox();
    saveLeads([
      { name: "Jane Doe", email: "jane@acme.com", email_status: "valid", timezone: "Europe/Berlin" },
      { name: "Bob Roe", email: "bob@beta.com", email_status: "guess" },
    ]);
    const jane = get("SELECT id FROM people WHERE email = 'jane@acme.com'").id;
    const q = queueSequences({
      campaign: "t",
      start_at: "2026-12-22T09:00:00Z",
      sequences: [
        { person_id: jane, steps: [{ subject: "Your SDR roles", body: "Hi Jane, saw the SDR roles. Worth a chat?" }, { body: "Hi Jane, one more idea.", wait_days: 3 }] },
        { email: "bob@beta.com", steps: [{ subject: "Hi", body: "Hi Bob" }] },
      ],
    });
    expect(q.queued).toBe(2);
    expect(q.refused).toEqual([{ who: "Bob Roe <bob@beta.com>", problems: ["step 1: the address isn't verified (guess): run verify_email first"] }]);
    const sent: any[] = [];
    const f = (async (url: string, init: any) => {
      sent.push({ url, body: JSON.parse(init.body) });
      return new Response(null, { status: 202 });
    }) as any;
    // 08:30 UTC Tuesday = 09:30 Berlin: inside the window
    expect(await sendDue(new Date("2026-12-22T09:30:00Z"), f)).toBe(1);
    expect(sent[0].url).toContain("graph.microsoft.com/v1.0/me/sendMail");
    expect(sent[0].body.message.toRecipients[0].emailAddress.address).toBe("jane@acme.com");
    expect(get("SELECT status FROM people WHERE id = ?", jane).status).toBe("contacted");
    // a reply stops step 2
    const r = recordIncoming({ address: "me@mine.com" } as any, [{ from: "jane@acme.com", subject: "Re: Your SDR roles", text: "Sure, Thursday?\n\nOn Tue wrote:\n> Hi", message_id: "<m1>", date: new Date(), auto: false }], new Map([["jane@acme.com", jane]]));
    expect(r).toEqual({ replies: 1, bounces: 0 });
    expect(get("SELECT status FROM people WHERE id = ?", jane).status).toBe("replied");
    expect(outboxStatus("t").counts).toEqual({ sent: 1, cancelled: 1 });
    expect(get("SELECT text FROM replies").text).toBe("Sure, Thursday?");
  });

  it("moves an email due at night to the lead's next morning", async () => {
    graphBox();
    saveLeads([{ name: "Jane", email: "jane@acme.com", email_status: "valid", timezone: "America/New_York" }]);
    queueSequences({ start_at: "2026-12-22T03:00:00Z", sequences: [{ email: "jane@acme.com", steps: [{ subject: "Hi", body: "Hi Jane, short question." }] }] });
    const f = (async () => new Response(null, { status: 202 })) as any;
    expect(await sendDue(new Date("2026-12-22T03:00:00Z"), f)).toBe(0);
    const at = Date.parse(get("SELECT send_at FROM outbox").send_at);
    expect(at).toBeGreaterThanOrEqual(Date.parse("2026-12-22T13:00:00Z"));
    expect(at).toBeLessThan(Date.parse("2026-12-22T14:00:00Z"));
  });

  it("marks bounces and opt-outs", () => {
    saveLeads([{ name: "A", email: "a@x.com", email_status: "valid" }, { name: "B", email: "b@y.com", email_status: "valid" }]);
    const a = get("SELECT id FROM people WHERE email='a@x.com'").id;
    const b = get("SELECT id FROM people WHERE email='b@y.com'").id;
    const m = new Map([["a@x.com", a], ["b@y.com", b]]);
    recordIncoming({ address: "me@mine.com" } as any, [
      { from: "mailer-daemon@mine.com", subject: "Undeliverable", text: "Delivery to a@x.com failed", message_id: "<b1>", date: new Date(), auto: false },
      { from: "b@y.com", subject: "Re", text: "Please remove me from your list", message_id: "<b2>", date: new Date(), auto: false },
    ], m);
    expect(get("SELECT status, email_status FROM people WHERE id = ?", a)).toEqual({ status: "bounced", email_status: "invalid" });
    expect(get("SELECT status FROM people WHERE id = ?", b).status).toBe("opted_out");
  });
});

describe("the toolkit", () => {
  it("has unique tool names with object schemas", () => {
    const names = FREE_TOOLS.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
    for (const t of FREE_TOOLS) expect(t.schema.type).toBe("object");
  });
  it("ships the new skills", () => {
    const list = readSkill(undefined);
    for (const s of ["cold-email-law", "contact-forms", "social-posts", "free-toolkit", "first-leads"]) expect(list).toContain(`${s}: `);
  });
  it("signed in, passes the cloud data sources through and calls them on /api/mcp", async () => {
    const auth = join(process.env.XREACHER_DIR!, "auth.json");
    writeFileSync(auth, JSON.stringify({ host: "https://xr.test", token: "xrk_test", email: "me@x.com" }));
    try {
      const calls: any[] = [];
      const listed = ["data_api", "company_insights", "check_list_leads", "find_people", "delete_campaign"].map((name) => ({ name, description: name, inputSchema: { type: "object" } }));
      const f = (async (url: string, init: any) => {
        const body = JSON.parse(init.body);
        calls.push({ url, body });
        const result = body.method === "tools/list" ? { tools: listed } : { content: [{ type: "text", text: '{"ok":true,"credits":3}' }] };
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), { headers: { "content-type": "application/json" } });
      }) as typeof fetch;
      const tools = await accountTools(f);
      expect(tools.map((t) => t.name)).toEqual(["xreacher_data_api", "xreacher_company_insights", "xreacher_check_list_leads", "xreacher_find_people"]);
      const out = await tools[0].run({ op: "find", q: "google maps businesses by category and city" });
      expect(out).toContain("credits");
      expect(calls[1]).toMatchObject({ url: "https://xr.test/api/mcp", body: { method: "tools/call", params: { name: "data_api", arguments: { op: "find" } } } });
    } finally {
      rmSync(auth, { force: true });
    }
  });
});

describe("fact and slop check", () => {
  const ok = { to: "jane@acme.com", subject: "Your SDR roles", body: "Hi Jane, saw the SDR roles. Worth a chat?", email_status: "valid" };
  it("refuses AI-sounding lines like placeholders", () => {
    const p = (body: string) => preSendCheck({ ...ok, body }).problems.join(" | ");
    expect(p("Hi Jane, I hope this email finds you well.")).toContain("AI-sounding");
    expect(p("Hi Jane, I came across your profile and")).toContain("AI-sounding");
    expect(p("Hey Jane, quick question: who runs sales?")).toContain("quick question");
    expect(p("Hi Jane — saw the roles — worth a chat?")).toContain("em dashes");
    expect(preSendCheck({ ...ok, body: "Hi Jane, short question about the roles." }).ok).toBe(true);
  });

  it("binds the check to the text: an edited email is checked again before it goes out", async () => {
    run("INSERT INTO mailboxes (address, kind, config, daily_cap) VALUES (?,?,?,?)", "me@mine.com", "graph", JSON.stringify({ client_id: "c", tenant: "t", refresh_token: "r", access_token: "tok", expires_at: Date.now() + 3_600_000 }), 5);
    saveLeads([{ name: "Jane", email: "jane@acme.com", email_status: "valid", timezone: "Europe/Berlin", facts: [{ fact: "Hiring two SDRs", source_url: "https://acme.com/jobs", seen_at: "2026-12-20" }] }, { name: "Ann", email: "ann@b.com", email_status: "valid", timezone: "Europe/Berlin" }]);
    const facts = [{ fact: "hiring two SDRs", source: "https://acme.com/jobs" }];
    queueSequences({ start_at: "2026-12-22T09:00:00Z", sequences: [{ email: "jane@acme.com", steps: [{ subject: "Your SDR roles", body: "Hi Jane, saw the SDR roles. Worth a chat?", facts_used: facts }] }, { email: "ann@b.com", steps: [{ subject: "Hi", body: "Hi Ann, saw the launch." }] }] });
    const jane = get("SELECT * FROM outbox WHERE to_email = 'jane@acme.com'");
    expect(jane.checked_hash).toBe(textHash("Your SDR roles", "Hi Jane, saw the SDR roles. Worth a chat?"));
    expect(JSON.parse(jane.facts)).toEqual([{ ...facts[0], seen_at: "2026-12-20" }]);
    run("UPDATE outbox SET body = 'Hi Jane, I hope this finds you well.' WHERE id = ?", jane.id);
    run("UPDATE outbox SET body = 'Hi Ann, saw the launch last week.' WHERE to_email = 'ann@b.com'");
    const f = (async () => new Response(null, { status: 202 })) as any;
    expect(await sendDue(new Date("2026-12-22T09:30:00Z"), f)).toBe(0); // one email per mailbox per tick: Jane's fails the re-check
    expect(await sendDue(new Date("2026-12-22T09:30:00Z"), f)).toBe(1);
    expect(get("SELECT status, error FROM outbox WHERE id = ?", jane.id)).toMatchObject({ status: "failed", error: expect.stringContaining("changed after the check") });
    const ann = get("SELECT status, checked_hash FROM outbox WHERE to_email = 'ann@b.com'");
    expect(ann).toEqual({ status: "sent", checked_hash: textHash("Hi", "Hi Ann, saw the launch last week.") });
  });
});

describe("tech: uses vs mentions", () => {
  it("counts a tool as used only from its scripts or tags, a name in the text is a mention", () => {
    const html = `<script src="//js.hs-scripts.com/123.js"></script><div data-wf-site="abc"></div>
      <script>!function(){var s=document.createElement("script");s.src="https://widget.intercom.io/widget/x"}()</script>
      <p>Read our guide: the best Zendesk and Klaviyo alternatives. We love hubspot.</p><a href="https://www.zendesk.com">Zendesk</a>`;
    expect(techIn(html)).toEqual({ uses: ["Webflow", "HubSpot", "Intercom"], mentions: ["Zendesk", "Klaviyo"] });
    const s = signalsIn(html, []);
    expect(s).toMatchObject({ tech_uses: ["Webflow", "HubSpot", "Intercom"], tech_mentions: ["Zendesk", "Klaviyo"] });
    expect(s.tech).toBeUndefined();
    expect(techIn("<p>We are a Salesforce partner and integrate with Marketo.</p>")).toEqual({ uses: [], mentions: ["Salesforce/Pardot", "Marketo"] });
    expect(techIn("<p>Our crisp designs drift past every market segment.</p>").mentions).toEqual([]);
  });
});

const ddg = (rs: { title: string; url: string }[]) =>
  rs.map((r) => `<div class="result results_links web-result"><a class="result__a" href="${r.url}">${r.title}</a><a class="result__snippet" href="#">s</a></div>`).join("");

/** A fake network: DuckDuckGo answers from `search(query)`, other pages from `pages`. */
function fakeNet(search: (q: string) => { title: string; url: string }[], pages: Record<string, string> = {}, log: string[] = []) {
  return (async (url: string, init?: any) => {
    if (url.includes("duckduckgo.com")) {
      const q = decodeURIComponent(String(init?.body ?? "").replace(/^q=/, ""));
      log.push(q);
      return new Response(ddg(search(q)), { status: 200, headers: { "content-type": "text/html" } });
    }
    log.push(url);
    return pages[url] !== undefined ? new Response(pages[url], { status: 200, headers: { "content-type": "text/html" } }) : new Response("", { status: 404 });
  }) as any;
}

describe("find_companies search", () => {
  it("knows publishers and directories", () => {
    for (const d of ["sifted.eu", "eu-startups.com", "builtin.com", "f6s.com", "tracxn.com", "bbc.co.uk", "linktr.ee", "m.facebook.com", "t.me"]) expect(PLATFORMS.test(d), d).toBe(true);
    for (const d of ["acme.com", "stripe.com", "acme.io"]) expect(PLATFORMS.test(d), d).toBe(false);
  });
  it("tells list pages from company sites", () => {
    expect(isListPage({ title: "Top 20 Fintech Startups in Berlin (2026)", url: "https://blog.example.com/x" })).toBe(true);
    expect(isListPage({ title: "15 best roofing companies in Austin", url: "https://a.com/x" })).toBe(true);
    expect(isListPage({ title: "Acme | Payments for SaaS", url: "https://acme.com/" })).toBe(false);
  });
  it("skips publishers, mines lists for the companies they link to, and doesn't save the list's site", async () => {
    const list = `<a href="https://listblog.com/about">About</a><a href="https://www.linkedin.com/company/x">in</a>
      <h2>1. Pay Co</h2><a href="https://payco.de/?ref=list">Pay Co</a><h2>2. Fin</h2><a href="https://www.finly.io">Visit website</a><a href="https://acme.com">Acme</a>`;
    const f = fakeNet(
      () => [
        { title: "Acme - Payments", url: "https://acme.com/" },
        { title: "Berlin fintech raises $10M", url: "https://sifted.eu/articles/x" },
        { title: "Top 20 fintech startups in Berlin", url: "https://listblog.com/top-20-fintech" },
      ],
      { "https://listblog.com/top-20-fintech": list },
    );
    const r = await findCompanies({ source: "search", query: "fintech startups in Berlin", limit: 10 }, f);
    expect(r.companies.map((c) => c.domain)).toEqual(["acme.com", "payco.de", "finly.io"]);
    expect(r.companies[1]).toMatchObject({ name: "Pay Co", source: "search:https://listblog.com/top-20-fintech" });
    expect(r.companies[2].name).toBe("Finly");
    expect(get("SELECT COUNT(*) n FROM companies WHERE domain IN ('sifted.eu', 'listblog.com')").n).toBe(0);
    expect(r.saved).toBe(3);
  });
  it("searches again past 20, leaving out the sites it already has", async () => {
    const log: string[] = [];
    const page = (n: number, from: number) => Array.from({ length: n }, (_, i) => ({ title: `Co ${from + i}`, url: `https://co${from + i}.com/` }));
    const f = fakeNet((q) => (q.startsWith("top ") ? page(20, 20) : q.includes("-site:") ? page(5, 40) : page(20, 0)), {}, log);
    const r = await findCompanies({ source: "search", query: "b2b saas", limit: 45 }, f);
    expect(r.companies).toHaveLength(45);
    expect(log[0]).toBe("b2b saas");
    expect(log[1]).toBe("top b2b saas list");
    expect(log[2]).toContain("b2b saas -site:co0.com");
    const one: string[] = [];
    expect((await findCompanies({ source: "search", query: "b2b saas" }, fakeNet(() => page(12, 0), {}, one))).companies).toHaveLength(12);
    expect(one).toEqual(["b2b saas"]); // the usual 20 is one search
  });
});

describe("find_companies osm", () => {
  it("keeps phone-only and Facebook-page places under their OSM id, never facebook.com, and says what it found", async () => {
    let query = "";
    const f = (async (url: string, init?: any) => {
      if (url.includes("nominatim")) return new Response(JSON.stringify([{ boundingbox: ["1", "2", "3", "4"], display_name: "Austin" }]));
      query = decodeURIComponent(String(init.body));
      return new Response(
        JSON.stringify({
          elements: [
            { type: "node", id: 1, tags: { name: "Roof A", website: "https://www.roofa.com/", email: "hi@roofa.com" } },
            { type: "node", id: 2, tags: { name: "Roof B", website: "https://facebook.com/roofb", phone: "+1 512 555 0100" } },
            { type: "way", id: 3, tags: { name: "Roof C", phone: "+1 512 555 0101" } },
            { type: "node", id: 4, tags: { name: "Roof D", website: "https://instagram.com/roofd" } },
            { type: "node", id: 5, tags: { name: "", phone: "1" } },
          ],
        }),
      );
    }) as any;
    const r = await findCompanies({ source: "osm", category: "roofer", area: "Austin" }, f);
    expect(query).toContain('nwr["craft"="roofer"]["phone"]');
    expect(r.companies.map((c) => c.domain)).toEqual(["roofa.com", "osm:node/2", "osm:way/3", "osm:node/4"]);
    expect(r.saved).toBe(4);
    expect(get("SELECT COUNT(*) n FROM companies WHERE domain LIKE '%facebook%' OR domain LIKE '%instagram%'").n).toBe(0);
    const b = get("SELECT * FROM companies WHERE domain = 'osm:node/2'");
    expect(b).toMatchObject({ name: "Roof B", phone: "+1 512 555 0100", website: null });
    expect(JSON.parse(b.socials)).toEqual({ facebook: ["https://facebook.com/roofb"] });
    expect(JSON.parse(b.signals)).toEqual({ no_website: true });
    expect(r.coverage).toContain("4 found, 1 with their own website, 3 with only a phone or a social page");
    expect(r.coverage).toContain("1 with an email");
    expect(r.coverage).toContain("many businesses are missing");
  });
});

describe("facts on leads", () => {
  it("migrates an old database: facts columns on people and companies", () => {
    const file = join(process.env.XREACHER_DIR!, "old.db");
    const db = resetDb(file);
    db.exec("ALTER TABLE people DROP COLUMN facts; ALTER TABLE companies DROP COLUMN facts;");
    const again = resetDb(file);
    for (const t of ["people", "companies"]) expect((again.prepare(`PRAGMA table_info(${t})`).all() as any[]).map((c) => c.name)).toContain("facts");
  });

  it("saves facts with save_leads, keeps the newest date, and lists them with the company's", () => {
    run("INSERT INTO companies (domain, name, facts) VALUES ('acme.com', 'Acme', ?)", JSON.stringify([{ fact: "Runs Meta ads", source_url: "https://acme.com", seen_at: "2026-12-10", kind: "ads" }]));
    saveLeads([{ name: "Jane", email: "jane@acme.com", facts: [{ fact: "Spoke at SaaStr", seen_at: "2026-12-01" }] }]);
    saveLeads([{ email: "jane@acme.com", facts: [{ fact: "spoke at saastr", source: "https://saastr.com/x", seen_at: "2026-12-27" }] }]);
    const [lead] = listLeads({});
    expect(lead.facts).toHaveLength(2);
    expect(lead.facts[0]).toMatchObject({ fact: "spoke at saastr", source_url: "https://saastr.com/x", seen_at: "2026-12-27" });
    expect(lead.facts[1].kind).toBe("ads");
  });

  it("stores an unreadable seen_at as today, so it can't sort ahead of real dates", () => {
    saveLeads([{ name: "Jane", email: "jane@acme.com", facts: [{ fact: "Wrote about cold email", seen_at: "last week" }, { fact: "Posted on LinkedIn", seen_at: "2026-12-20T10:00:00Z" }] }]);
    const [lead] = listLeads({});
    expect(lead.facts.map((f: any) => f.seen_at).sort()).toEqual(["2026-12-20", new Date().toISOString().slice(0, 10)].sort());
  });

  it("research_company returns its signals as dated facts with the page URL and saves them", async () => {
    const html = `<title>Acme</title><meta name="description" content="Roofing in Austin"><script src="https://connect.facebook.net/en_US/fbevents.js"></script>`;
    const f = (async (url: string) => new Response(String(url).startsWith("https://acme.com") ? html : "", { status: 200, headers: { "content-type": "text/html" } })) as any;
    const r = await researchCompany("acme.com", f);
    expect(r.facts).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "ads", source_url: expect.stringContaining("acme.com"), seen_at: new Date().toISOString().slice(0, 10) }), expect.objectContaining({ fact: "No online booking on their site" })]));
    expect(JSON.parse(get("SELECT facts FROM companies WHERE domain = 'acme.com'").facts).length).toBe(r.facts.length);
  });

  it("turns find_companies' source info into facts", () => {
    expect(sourceFacts({ name: "A", source: "jobs:lever", extra: { jobs: ["SDR at A (https://jobs.lever.co/a/123)"] } })).toEqual([{ fact: "Job post: SDR at A", source_url: "https://jobs.lever.co/a/123", kind: "hiring" }]);
    expect(sourceFacts({ name: "B", source: "yc", about: "AI for dentists", extra: { batch: "W25", team_size: 4, hiring: true, yc_url: "https://ycombinator.com/companies/b" } })[0]).toMatchObject({ kind: "hiring", source_url: "https://ycombinator.com/companies/b" });
  });

  it("queue_emails: facts_used must be saved, timing claims need a fresh one", () => {
    run("INSERT INTO mailboxes (address, kind, config, daily_cap) VALUES ('me@mine.com', 'graph', '{}', 5)");
    const recent = new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10);
    run("INSERT INTO companies (domain, facts) VALUES ('acme.com', ?)", JSON.stringify([{ fact: "4 open roles on their job board: SDR", source_url: "https://jobs.lever.co/acme", seen_at: recent, kind: "hiring" }, { fact: "Raised a seed round", source_url: "https://news.com/acme", seen_at: "2025-01-01", kind: "funding" }]));
    saveLeads([{ name: "Jane", email: "jane@acme.com", email_status: "valid" }]);
    const q = (body: string, facts_used?: any[]) => {
      run("DELETE FROM outbox");
      return queueSequences({ sequences: [{ email: "jane@acme.com", steps: [{ subject: "Hi", body, facts_used }] }] }).refused.flatMap((r) => r.problems).join(" | ");
    };
    expect(q("Hi Jane, saw you're hiring an SDR.", [{ fact: "open roles", source: "https://jobs.lever.co/acme/" }])).toBe("");
    expect(q("Hi Jane, saw you're hiring an SDR.")).toContain("timing claim");
    expect(q("Hi Jane, you just raised a round.", [{ fact: "Raised a seed round" }])).toContain("timing claim");
    expect(q("Hi Jane, you won an award.", [{ fact: "Won the best startup award" }])).toContain("isn't in the saved research");
    expect(q("Hi Jane, we help sales teams book more calls.")).toBe("");
  });
});

describe("email waterfall", () => {
  const mx = async () => ["mx.acme.com"];
  it("puts an address on the site first, then the site's shape, and labels all of it a guess", async () => {
    run("INSERT INTO companies (domain, emails) VALUES ('acme.com', ?)", JSON.stringify(["jdoe@acme.com", "jane@acme.com"]));
    run("INSERT INTO people (domain, name) VALUES ('acme.com', 'John Doe')");
    expect(await guessEmail("Jane Smith", "acme.com", mx)).toMatchObject({ evidence: "on_site", label: "guess", guesses: ["jane@acme.com", "jsmith@acme.com", "jane.smith@acme.com", "janesmith@acme.com"] });
    expect(await guessEmail("Ann Lee", "acme.com", mx)).toMatchObject({ evidence: "site_pattern", shape: "flast", guesses: expect.arrayContaining(["alee@acme.com"]) });
    expect((await guessEmail("Ann Lee", "acme.com", mx)).guesses[0]).toBe("alee@acme.com");
    expect(await guessEmail("Ann Lee", "nomail.com", async () => [])).toMatchObject({ accepts_mail: false, guesses: [] });
  });

  // A fake mail server: answers each command; RCPT for `good` gets 250, others `other`.
  const fakeServer = (good: string[], other = "550 5.1.1 no such user", banner = "220 mx ready") => {
    return () => {
      const d = new Duplex({
        read() {},
        write(chunk, _e, cb) {
          const line = String(chunk).trim();
          const to = line.match(/^RCPT TO:<(.*)>$/)?.[1];
          if (/^EHLO/.test(line)) d.push("250-mx\r\n250 OK\r\n");
          else if (/^MAIL/.test(line)) d.push("250 OK\r\n");
          else if (to) d.push(good.includes(to) ? "250 OK\r\n" : `${other}\r\n`);
          cb();
        },
      });
      setImmediate(() => (d.emit("connect"), d.push(`${banner}\r\n`)));
      return d;
    };
  };

  it("checks over SMTP when port 25 works: valid, invalid, catch-all (remembered)", async () => {
    expect(await verifyEmail("jane@acme.com", fetch, { mx, dial: fakeServer(["jane@acme.com"]) })).toMatchObject({ status: "valid", by: "smtp" });
    expect(await verifyEmail("nope@acme.com", fetch, { mx, dial: fakeServer([]) })).toMatchObject({ status: "invalid", by: "smtp" });
    expect(await verifyEmail("x@beta.com", fetch, { mx, dial: fakeServer([], "250 OK") })).toMatchObject({ status: "catch_all" });
    expect(await verifyEmail("y@beta.com", fetch, { mx, dial: () => { throw new Error("should not dial"); } })).toMatchObject({ status: "catch_all", by: "remembered" });
  });

  it("falls back to an honest guess when port 25 is blocked, and remembers it", async () => {
    let dials = 0;
    const dead = () => (dials++, new Duplex({ read() {}, write(_c, _e, cb) { cb(); } }));
    expect(await smtpRcpt("mx.acme.com", ["a@acme.com"], dead, 20, 100).catch((e) => e.connect)).toBe(true);
    expect(await verifyEmail("b@acme.com", fetch, { mx, dial: fakeServer([], "550 5.7.1 Client host blocked using Spamhaus") })).toMatchObject({ status: "guess", by: "mx" });
    expect(getKey("smtp_port25_blocked")).toBeTruthy();
    expect(await verifyEmail("c@acme.com", fetch, { mx, dial: () => (dials++, fakeServer(["c@acme.com"])()) })).toMatchObject({ status: "guess" });
    expect(dials).toBe(1);
    expect(await verifyEmail("d@nomail.com", fetch, { mx: async () => [] })).toMatchObject({ status: "invalid", by: "mx" });
  });
});
