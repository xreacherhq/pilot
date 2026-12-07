import { describe, expect, it } from "vitest";

import {
  REPEAT_LIMIT,
  createRepeatGuard,
  repeatBlockResult,
} from "../src/core/repeat.js";

/**
 * Guards against the model busy-polling a long-running job. Observed live: the
 * agent called telegram_get_discovery nine times in a row, narrating "let me
 * poll again" each time, and never reached the campaign.
 */

describe("createRepeatGuard", () => {
  it("counts identical calls", () => {
    const guard = createRepeatGuard();
    expect(guard.record("mcp_telegram_get_discovery", { job_id: "j1" })).toBe(
      1
    );
    expect(guard.record("mcp_telegram_get_discovery", { job_id: "j1" })).toBe(
      2
    );
    expect(guard.record("mcp_telegram_get_discovery", { job_id: "j1" })).toBe(
      3
    );
  });

  it("counts different arguments separately", () => {
    const guard = createRepeatGuard();
    guard.record("mcp_get_campaign", { campaign_id: "a" });
    expect(guard.record("mcp_get_campaign", { campaign_id: "b" })).toBe(1);
  });

  it("counts different tools separately", () => {
    const guard = createRepeatGuard();
    guard.record("mcp_whoami", {});
    expect(guard.record("mcp_get_subscription", {})).toBe(1);
  });

  it("treats argument key order as the same call", () => {
    const guard = createRepeatGuard();
    guard.record("t", { a: 1, b: 2 });
    // Otherwise the model reordering its JSON would defeat the guard.
    expect(guard.record("t", { b: 2, a: 1 })).toBe(2);
  });

  it("treats missing and empty arguments as the same call", () => {
    const guard = createRepeatGuard();
    guard.record("mcp_whoami", undefined);
    expect(guard.record("mcp_whoami", {})).toBe(2);
  });

  it("allows a couple of polls before blocking", () => {
    // Two attempts is enough to catch a job that finishes quickly, without
    // letting the model spend a whole turn polling.
    expect(REPEAT_LIMIT).toBe(2);
  });
});

describe("repeatBlockResult", () => {
  it("reports failure so the model stops rather than retrying", () => {
    const res = repeatBlockResult("mcp_telegram_get_discovery", 3);
    expect(res.ok).toBe(false);
  });

  it("tells the model to stop polling and hand back to the user", () => {
    const summary = repeatBlockResult(
      "mcp_telegram_get_discovery",
      3
    ).summary.toLowerCase();
    expect(summary).toContain("stop");
    expect(summary).toContain("not call");
    expect(summary).toContain("user");
  });

  it("names the tool and the attempt count", () => {
    const res = repeatBlockResult("mcp_telegram_get_discovery", 5);
    expect(res.summary).toContain("mcp_telegram_get_discovery");
    expect(res.summary).toContain("5");
  });
});

describe("a call that keeps failing", () => {
  const args = { campaign: "x:1", steps: [{ type: "message" }] };

  it("is told its error and to change something, never that a job is running", () => {
    const guard = createRepeatGuard();
    for (let i = 0; i < 2; i++) {
      guard.record("mcp_update_campaign_flow", args);
      guard.ended("mcp_update_campaign_flow", args, false, "Step 1: A message has no text yet.");
    }
    const count = guard.record("mcp_update_campaign_flow", args);
    const { ok, summary } = repeatBlockResult(
      "mcp_update_campaign_flow",
      count,
      guard.failure("mcp_update_campaign_flow", args)
    );
    expect(ok).toBe(false);
    expect(summary).toContain("failed 2 times");
    expect(summary).toContain("A message has no text yet.");
    expect(summary).toContain("change the arguments or the approach");
    expect(summary).not.toMatch(/still running|polling/i);
  });

  it("is a poll again once the call went through, and other arguments are not blamed", () => {
    const guard = createRepeatGuard();
    guard.ended("t", args, false, "boom");
    expect(guard.failure("t", { other: 1 })).toBeUndefined();
    guard.ended("t", args, true, "done");
    expect(guard.failure("t", args)).toBeUndefined();
    expect(repeatBlockResult("t", 3).summary).toContain("still running");
  });
});

