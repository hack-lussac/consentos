#!/usr/bin/env node
// Fails if a SECURITY_CHECKLIST.md item marked ✅ has no evidence, or cites a test file that does not exist.
// Keeps the checklist honest: a green tick must point at something that can be run.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const files = [];
(function walk(d) {
  for (const e of readdirSync(d)) {
    if (["node_modules", "dist", ".git", "generated", "test-results"].includes(e)) continue;
    const p = path.join(d, e);
    if (statSync(p).isDirectory()) walk(p);
    else files.push(path.relative(root, p));
  }
})(root);
const byBase = new Set(files.map((f) => path.basename(f)));

const rows = readFileSync(path.join(root, "SECURITY_CHECKLIST.md"), "utf8")
  .split("\n")
  .filter((l) => /^\| S\d+ \|/.test(l));
const problems = [];
let done = 0;
for (const row of rows) {
  const cells = row.split("|").map((c) => c.trim());
  const [id, , , status, evidence] = [cells[1], cells[2], cells[3], cells[4], cells[5] ?? ""];
  if (!status.startsWith("✅")) continue;
  done++;
  const cited = [
    ...`${status} ${evidence}`.matchAll(/([\w./-]+\.(?:test|spec)\.ts|[\w./-]+\.(?:sql|yml|sh|in|ts))/g),
  ].map((m) => m[1]);
  if (cited.length === 0) problems.push(`${id}: marked done but cites no evidence file`);
  for (const c of cited)
    if (!byBase.has(path.basename(c)) && !existsSync(path.join(root, c)))
      problems.push(`${id}: cites missing file ${c}`);
}
if (problems.length) {
  console.error(`security checklist: ${problems.length} problem(s)\n  ${problems.join("\n  ")}`);
  process.exit(1);
}
console.warn(`security checklist: ${done} completed items, all with existing evidence`);
