#!/usr/bin/env node
/**
 * xr / xreacher start here. This file stays as small as it is: it is the one part of an
 * install that a background update never replaces (cli/update.ts). It runs the newest build
 * on this computer: the one the update put next to this install, or this install's own.
 */
import { entry } from "./update.js";

const own = new URL("./run.js", import.meta.url).href;
const run = entry(own);
try {
  await import(run);
} catch (error: any) {
  // The newer build can't be loaded (cut short, removed): this install's own still can.
  if (run === own || !["ERR_MODULE_NOT_FOUND", "ENOENT"].includes(error?.code)) throw error;
  await import(own);
}
