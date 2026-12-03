import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CONTRACTS_FOLDER } from "../../src/server/contracts";
import { requireSettings, setting } from "../../src/server/env";
import { CASES, type ContractCase } from "./cases";
import { fileName } from "./render";

// npm run contracts:send [-- 01-brightway-cleaning ...]
//
// Uploads the contracts to LDrive's Agreements folder for real. With no case named, it uploads
// them all. Nothing here talks to Mission Control: LDrive's notice wakes the teammate.

requireSettings(["LDRIVE_URL", "LDRIVE_UPLOAD_KEY"]);

const folder = path.join(path.dirname(fileURLToPath(import.meta.url)), "files");
const drive = setting("LDRIVE_URL");
const headers = { authorization: `Bearer ${setting("LDRIVE_UPLOAD_KEY")}` };

function casesNamed(named: string[]): ContractCase[] {
  const unknown = named.filter((id) => !CASES.some((contract) => contract.id === id));
  if (unknown.length) throw new Error(`There is no case called ${unknown.join(", ")}.`);
  return named.length ? CASES.filter((contract) => named.includes(contract.id)) : CASES;
}

async function agreementsFolderId(): Promise<string> {
  const response = await fetch(`${drive}/api/v1/folders`, { headers });
  if (!response.ok) throw new Error(`LDrive did not list its folders: ${response.status}.`);
  const found = ((await response.json()) as { id: string; name: string }[]).find((entry) => entry.name === CONTRACTS_FOLDER);
  if (!found) throw new Error(`LDrive has no ${CONTRACTS_FOLDER} folder. Restart LDrive so it adds the folder.`);
  return found.id;
}

const folderId = await agreementsFolderId();
for (const contract of casesNamed(process.argv.slice(2))) {
  const name = `${contract.counterparty} - ${contract.title}.pdf`;
  const response = await fetch(`${drive}/api/v1/folders/${folderId}/files?name=${encodeURIComponent(name)}`, {
    method: "POST",
    headers: { ...headers, "content-type": "application/pdf" },
    body: readFileSync(path.join(folder, fileName(contract.id))),
  });
  if (!response.ok) throw new Error(`LDrive refused ${contract.id}: ${response.status} ${await response.text()}`);
  console.log(`Uploaded ${contract.id} to LDrive's ${CONTRACTS_FOLDER} folder.`);
}
