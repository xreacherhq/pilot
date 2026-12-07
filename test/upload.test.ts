import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { leadFiles, pickFile, uploadFile } from "../src/bridge/upload.js";
import { tmp } from "./tmp.js";

/** A folder as a user has it: two lists, one older in a subfolder, and things that are not lists. */
function folder() {
  const dir = tmp("xr-upload-");
  const put = (path: string, at: number, text = "name,handle\nAnn,@ann\n") => {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), text);
    utimesSync(join(dir, path), at, at);
  };
  put("seo-prospects.csv", 300);
  put("invoices.csv", 200);
  put("old/leads-2025.xlsx", 100);
  put("notes.md", 400);
  put(".env", 500, "SECRET=1\n");
  put("node_modules/pkg/data.csv", 600);
  put("a/b/too-deep.csv", 700);
  return dir;
}

const ui = (select: string | undefined, input?: string) => ({ select: vi.fn(async () => select), input: vi.fn(async () => input) });

describe("the terminal's file picker", () => {
  it("offers the folder's lists, newest first, one folder down, and nothing else", () => {
    expect(leadFiles(folder())).toEqual(["seo-prospects.csv", "invoices.csv", join("old", "leads-2025.xlsx")]);
  });

  it("gives the chosen file, with what it is for in the title", async () => {
    const dir = folder();
    const u = ui("seo-prospects.csv");
    expect(await pickFile(dir, u, "the CSV of leads to contact")).toBe(join(dir, "seo-prospects.csv"));
    expect(u.select).toHaveBeenCalledWith("Choose a file: the CSV of leads to contact", [
      "seo-prospects.csv",
      "invoices.csv",
      join("old", "leads-2025.xlsx"),
      "Type a path",
      "No file",
    ]);
    expect(await pickFile(dir, ui("No file"))).toBeUndefined();
    expect(await pickFile(dir, ui(undefined))).toBeUndefined(); // esc
  });

  it("takes a typed path, also quoted and outside the folder; an empty folder goes straight to typing", async () => {
    const dir = folder();
    const other = tmp("xr-elsewhere-");
    writeFileSync(join(other, "export.csv"), "handle\n@bob\n");
    expect(await pickFile(dir, ui("Type a path", ` "${join(other, "export.csv")}" `))).toBe(join(other, "export.csv"));
    expect(await pickFile(dir, ui("Type a path", "old/leads-2025.xlsx"))).toBe(join(dir, "old", "leads-2025.xlsx"));
    expect(await pickFile(dir, ui("Type a path", ""))).toBeUndefined();
    const empty = ui(undefined, join(other, "export.csv"));
    expect(await pickFile(tmp("xr-empty-"), empty)).toBe(join(other, "export.csv"));
    expect(empty.select).not.toHaveBeenCalled();
    expect(empty.input).toHaveBeenCalledWith(expect.stringContaining("No CSV or spreadsheet in this folder"));
  });

  it("says so when the path is no file, a secret, or there is no terminal", async () => {
    const dir = folder();
    await expect(pickFile(dir, ui("Type a path", "nope.csv"))).rejects.toThrow("There is no file at nope.csv.");
    await expect(pickFile(dir, ui("Type a path", ".env"))).rejects.toThrow("may hold secrets");
    await expect(pickFile(dir, undefined)).rejects.toThrow("no terminal to choose a file in");
  });
});

describe("sending a file to the workspace", () => {
  const auth = { host: "https://xreacher.example", token: "xrk_test" };

  it("posts it whole with the login and answers with the line Pilot reads", async () => {
    const dir = folder();
    const calls: any[] = [];
    const fetchImpl = (async (url: string, init: any) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ id: "f7", name: "seo-prospects.csv", size: 22, note: "[file seo-prospects.csv · id f7 · 22 B]" }), { status: 200 });
    }) as any;
    expect(await uploadFile(auth, join(dir, "seo-prospects.csv"), fetchImpl)).toBe("[file seo-prospects.csv · id f7 · 22 B]");
    expect(calls[0].url).toBe("https://xreacher.example/api/agent/files");
    expect(calls[0].init.headers.Authorization).toBe("Bearer xrk_test");
    const file = calls[0].init.body.get("file") as File;
    expect([file.name, file.type, await file.text()]).toEqual(["seo-prospects.csv", "text/csv", "name,handle\nAnn,@ann\n"]);
  });

  it("passes the server's reason on when it refuses", async () => {
    const dir = folder();
    const refuse = (status: number, body: string) => (async () => new Response(body, { status })) as any;
    await expect(uploadFile(auth, join(dir, "invoices.csv"), refuse(413, '{"error":"This workspace already holds 500 MB of files."}'))).rejects.toThrow("already holds 500 MB");
    await expect(uploadFile(auth, join(dir, "invoices.csv"), refuse(413, "<html>too large</html>"))).rejects.toThrow("too big for the server");
    await expect(uploadFile(auth, join(dir, "invoices.csv"), refuse(401, "{}"))).rejects.toThrow("failed (HTTP 401)");
  });
});
