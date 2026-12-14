import assert from "node:assert/strict";
import { test } from "node:test";
import { checkSeededNames, problemsIn } from "./plain-english";

const hits = (page: string) => checkSeededNames("page.md", page).length;

test("a seeded name in the page's own words fails", () => {
  assert.equal(hits("Sign in as Mei."), 1);
  assert.equal(hits("It creates Bramble Studio."), 1);
  assert.equal(hits("```mermaid\nsequenceDiagram\n  participant Ravi\n```"), 1);
});

test("a seeded value the reader types or sees passes", () => {
  assert.equal(hits('Sign in as the viewer (`mei@bramble.example`) at `Bramble Studio`. A mail says "Ravi asked me."'), 0);
});

const justProblems = (page: string) =>
  problemsIn("page.md", page, 99).filter((problem) => problem.message.startsWith('"just"'));

test("\"just\" before a word fails, and \"adjust\" passes", () => {
  assert.equal(justProblems("You just run it.").length, 1);
  assert.equal(justProblems("Adjust the limit.").length, 0);
});
