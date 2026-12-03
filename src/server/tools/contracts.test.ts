import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import type { Pool } from "pg";
import { HttpError } from "../../../apps/shared/server";
import { CASES } from "../../../data/contracts/cases";
import { renderContract } from "../../../data/contracts/render";
import { Approvals } from "../approvals";
import { CONTRACTS_FOLDER } from "../contracts";
import type { GatewayDeps } from "../gateway-app";
import { recordMember } from "../members";
import { Outbox } from "../outbox";
import { ensureHarnessTeammate } from "../teammates/ensure";
import { testDatabase } from "../test-database";
import { contractTools } from "./contracts";
import type { ToolContext } from "./define";

// The gateway keeps a contract's terms only when it finds each one in the contract's own words,
// read from the drive by itself. A warning goes out once per deadline, written from that record.

let pool: Pool;
let close: () => Promise<void>;
before(async () => {
  ({ pool, close } = await testDatabase());
  await ensureHarnessTeammate(pool, { company: "bramble", id: "contracts", kind: "contracts", name: "Contracts" });
});
after(async () => close());

const CLEANING = CASES[0];
const TERMS = {
  counterparty: "Brightway Cleaning",
  endsOn: "2027-01-31",
  autoRenews: true,
  noticeDays: 30,
  quotes: {
    endsOn: "This agreement runs until 31 January 2027.",
    autoRenews: "It renews automatically for another twelve months",
    noticeDays: "thirty (30) days' written notice",
  },
};

// The drive holds one contract in the Agreements folder and one file elsewhere.
async function toolContext(): Promise<ToolContext> {
  const bytes = await renderContract(CLEANING);
  const files = {
    content: async (fileId: string) => {
      const folder = fileId === "in-agreements" ? CONTRACTS_FOLDER : fileId === "in-invoices" ? "Invoices" : null;
      if (!folder) throw new HttpError(404, "No such file.");
      return { file: { id: fileId, name: "Brightway cleaning.pdf", folder, contentType: "application/pdf", size: bytes.length, uploadedBy: "ada" }, bytes };
    },
  };
  const runId = randomUUID();
  await pool.query("INSERT INTO runs (id, company, teammate) VALUES ($1, 'bramble', 'contracts')", [runId]);
  return {
    scope: { runId, company: "bramble", teammate: "contracts", threadId: "contracts:file:in-agreements" },
    teammate: { kind: "contracts", quiet: true, autoPostLimit: 0 },
    deps: { pool, files } as unknown as GatewayDeps,
    approvals: new Approvals(pool),
    outbox: new Outbox(pool),
  };
}

test("terms are kept only when the contract's own words hold each one", async () => {
  const context = await toolContext();
  const record = contractTools["contracts.record"];
  const invented = { ...TERMS, noticeDays: 90, quotes: { ...TERMS.quotes, noticeDays: "ninety days' notice" } };
  assert.match((await record.guard!(context, { fileId: "in-agreements", terms: invented })).deny ?? "", /not in the contract/);
  assert.match((await record.guard!(context, { fileId: "in-invoices", terms: TERMS })).deny ?? "", /Agreements folder/);
  assert.match((await record.guard!(context, { fileId: "missing", terms: TERMS })).deny ?? "", /no such file/);

  const checked = await record.guard!(context, { fileId: "in-agreements", terms: TERMS });
  assert.equal(checked.deny, undefined);
  const kept = await record.run(context, { fileId: "in-agreements", terms: TERMS }, { send: "queued", decidedBy: null, because: "" }, checked.state);
  assert.equal(kept.status, "done");
  assert.match(JSON.stringify(kept), /"noticeBy":"2027-01-01","autoRenews":true/);
  const { rows } = await pool.query("SELECT notice_by::text FROM contracts WHERE file_id = 'in-agreements'");
  assert.equal(rows[0].notice_by, "2027-01-01");
});

test("a warning names only a contract on record, near its deadline, and goes out once", async () => {
  const context = await toolContext();
  await recordMember(pool, { company: "bramble", subject: "ada", email: "ada@bramble.example", name: "Ada Okafor", roles: ["admin"] });
  const warn = contractTools["contracts.warn"];
  assert.match((await warn.guard!(context, { fileId: "missing" })).deny ?? "", /no such contract/);
  // A deadline a year away is too early to warn about.
  await pool.query(
    `INSERT INTO contracts (company, file_id, file_name, counterparty, ends_on, auto_renews, notice_days, notice_by)
     VALUES ('bramble', 'far', 'Far.pdf', 'Far Away Ltd', now()::date + 400, true, 30, now()::date + 370)`,
  );
  assert.match((await warn.guard!(context, { fileId: "far" })).deny ?? "", /not within 30 days/);

  await pool.query(
    `INSERT INTO contracts (company, file_id, file_name, counterparty, ends_on, auto_renews, notice_days, notice_by)
     VALUES ('bramble', 'near', 'Near.pdf', 'Near By GmbH', now()::date + 40, true, 30, now()::date + 10)`,
  );
  const checked = await warn.guard!(context, { fileId: "near" });
  assert.equal(checked.deny, undefined);
  const grant = { send: "queued" as const, decidedBy: null, because: "" };
  await warn.run(context, { fileId: "near" }, grant, checked.state);
  await warn.run(context, { fileId: "near" }, grant, checked.state);
  const sent = await pool.query("SELECT title FROM outbox WHERE idempotency_key LIKE 'contract:near:%'");
  assert.equal(sent.rowCount, 1);
  assert.match(sent.rows[0].title, /Near By GmbH/);
});
