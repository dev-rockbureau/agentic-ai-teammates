import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CASES } from "./cases";
import { fileName, renderContract } from "./render";

// npm run contracts:make
//
// Writes each contract case to data/contracts/files as a PDF. The files are committed, and
// files.test.ts fails if one no longer matches what this script would write.

const folder = path.join(path.dirname(fileURLToPath(import.meta.url)), "files");

for (const contract of CASES) writeFileSync(path.join(folder, fileName(contract.id)), await renderContract(contract));
console.log(`Wrote ${CASES.length} contracts to data/contracts/files.`);
