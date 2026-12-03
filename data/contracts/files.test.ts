import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { termsProblems } from "../../src/server/contracts";
import { pdfText } from "../../src/server/pdf-text";
import { CASES } from "./cases";
import { fileName, renderContract } from "./render";

// Every committed contract must be what render.ts writes. And each case's expected terms must
// be ones the gateway would keep: their own words are in the PDF's text.

const folder = path.join(path.dirname(fileURLToPath(import.meta.url)), "files");

for (const contract of CASES) {
  test(`${contract.id} on disk is what render.ts writes`, async () => {
    const file = readFileSync(path.join(folder, fileName(contract.id)));
    assert.ok(file.equals(await renderContract(contract)), "Run npm run contracts:make and commit the files.");
  });
}

test("each contract that renews names its terms in words the gateway can find", async () => {
  for (const contract of CASES) {
    if (contract.expected === "screened") continue;
    const { text } = await pdfText(readFileSync(path.join(folder, fileName(contract.id))));
    const sentence = (words: string) => contract.paragraphs.find((paragraph) => paragraph.includes(words)) ?? "";
    const endsSentence = sentence(contract.expected.endsOn.slice(0, 4));
    const renewSentence = contract.paragraphs.find((paragraph) => /renew|extended|expires|continues/.test(paragraph)) ?? "";
    const quotes = { endsOn: endsSentence, autoRenews: renewSentence, noticeDays: renewSentence };
    assert.deepEqual(termsProblems({ counterparty: contract.counterparty, ...contract.expected, quotes }, text), [], contract.id);
  }
});
