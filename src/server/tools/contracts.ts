import { z } from "zod";
import { HttpError } from "../../../apps/shared/server";
import { CONTRACTS_FOLDER, ContractTerms, noticeBy, termsProblems, WARN_DAYS, warnNow } from "../contracts";
import { pdfText } from "../pdf-text";
import { COMPANIES } from "../people";
import { safeLine } from "../team-mail";
import { defineTool, readTool, type ToolContext } from "./define";
import { Day, Text } from "./shapes";
import { toDeciders } from "./team";

// The contracts a company signed, read from the shared drive. A model reads a contract's terms.
// The gateway keeps them only after it found each one in the contract's own words.

type ContractRow = {
  file_id: string;
  file_name: string;
  counterparty: string;
  ends_on: string;
  auto_renews: boolean;
  notice_days: number;
  notice_by: string;
  warned: boolean;
};

const COLUMNS = "file_id, file_name, counterparty, ends_on::text, auto_renews, notice_days, notice_by::text, warned_at IS NOT NULL AS warned";

async function contractRow(ctx: ToolContext, fileId: string): Promise<ContractRow | null> {
  const { rows } = await ctx.deps.pool.query<ContractRow>(`SELECT ${COLUMNS} FROM contracts WHERE company = $1 AND file_id = $2`, [ctx.scope.company, fileId]);
  return rows[0] ?? null;
}

// The file and its text, read by the gateway itself. Only a PDF in the contracts folder counts.
async function contractFile(ctx: ToolContext, fileId: string): Promise<{ name: string; text: string } | { deny: string }> {
  try {
    const { file, bytes } = await ctx.deps.files.content(fileId);
    if (file.folder !== CONTRACTS_FOLDER) return { deny: `Only a file in the ${CONTRACTS_FOLDER} folder is a contract.` };
    if (!file.contentType.includes("pdf")) return { deny: "Only a PDF can be read as a contract." };
    return { name: file.name, text: (await pdfText(bytes)).text };
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) return { deny: "There is no such file in the drive." };
    throw error;
  }
}

// The day on the company's own clock, so a deadline is judged on the day people see.
function today(company: string): string {
  const timezone = COMPANIES[company].timezone;
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

// Every word comes from the row the gateway wrote, never from a model.
function warningMail(row: ContractRow, companyName: string) {
  const counterparty = safeLine(row.counterparty, 80);
  return {
    key: `contract:${row.file_id}:${row.notice_by}`,
    subject: `Renews unless you give notice by ${row.notice_by}: ${counterparty}`,
    text: [
      "Hello,",
      `The contract with ${counterparty} ("${safeLine(row.file_name, 80)}") ends on ${row.ends_on} and renews by itself.`,
      `To stop it, give ${row.notice_days} days' notice by ${row.notice_by}.`,
      "If you want to keep it, there is nothing to do.",
      `${companyName} teammates`,
    ].join("\n\n"),
  };
}

export const contractTools = {
  "contracts.record": defineTool({
    description: "Keep a contract's end date, renewal and notice period, each with the contract's own words for it.",
    args: z.object({ fileId: Text, terms: ContractTerms }),
    decision: "allow",
    // The gateway finds each term in the contract itself, so a rule never lets unchecked terms in.
    fixedPolicy: "The gateway checks every term against the contract's own words.",
    label: "Keep a contract's terms",
    readOnly: false,
    guard: async (ctx, args) => {
      const file = await contractFile(ctx, args.fileId);
      if ("deny" in file) return { deny: file.deny };
      const problems = termsProblems(args.terms, file.text);
      if (problems.length) return { deny: problems.join(" ") };
      return { state: { name: file.name } };
    },
    card: (args) => ({ title: `The terms of ${safeLine(args.terms.counterparty, 60)}`, brief: `Ends ${args.terms.endsOn}.`, canAllowAlways: false }),
    run: async (ctx, args, _grant, state) => {
      const { terms } = args;
      const deadline = noticeBy(terms);
      await ctx.deps.pool.query(
        `INSERT INTO contracts (company, file_id, file_name, counterparty, ends_on, auto_renews, notice_days, notice_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (company, file_id) DO UPDATE SET counterparty = $4, ends_on = $5, auto_renews = $6, notice_days = $7, notice_by = $8, recorded_at = now()`,
        [ctx.scope.company, args.fileId, state?.name ?? args.fileId, safeLine(terms.counterparty, 120), terms.endsOn, terms.autoRenews, terms.noticeDays, deadline],
      );
      return { status: "done", result: { noticeBy: deadline, autoRenews: terms.autoRenews, warnNow: warnNow(terms, today(ctx.scope.company)) } };
    },
  }),
  "contracts.due": readTool(
    "List the contracts that renew by themselves and whose notice deadline falls within some days of a day.",
    z.object({ day: Day, withinDays: z.number().int().min(0).max(120) }),
    async (ctx, args) => {
      const { rows } = await ctx.deps.pool.query<ContractRow>(
        `SELECT ${COLUMNS} FROM contracts
         WHERE company = $1 AND auto_renews AND notice_by <= $2::date + $3::int AND ends_on >= $2::date
         ORDER BY notice_by`,
        [ctx.scope.company, args.day, args.withinDays],
      );
      return { contracts: rows.map((row) => ({ fileId: row.file_id, counterparty: row.counterparty, endsOn: row.ends_on, noticeBy: row.notice_by, warned: row.warned })) };
    },
  ),
  // A note to the company's own people. It never leaves the company, so a quiet teammate sends it too.
  "contracts.warn": defineTool({
    description: `Tell the people who decide that a contract renews by itself within ${WARN_DAYS} days of its notice deadline.`,
    args: z.object({ fileId: Text }),
    decision: "allow",
    label: "Warn about a renewal",
    readOnly: false,
    guard: async (ctx, args) => {
      const row = await contractRow(ctx, args.fileId);
      if (!row) return { deny: "There is no such contract on record." };
      const terms = { endsOn: row.ends_on, noticeDays: row.notice_days, autoRenews: row.auto_renews };
      if (!warnNow(terms, today(ctx.scope.company))) return { deny: `It is not within ${WARN_DAYS} days of a renewal's notice deadline.` };
      return { state: row };
    },
    card: () => ({ title: "A renewal warning to the team", brief: "A standing rule asks a person before each warning.", canAllowAlways: true }),
    run: async (ctx, args, _grant, state) => {
      const row = state ?? (await contractRow(ctx, args.fileId));
      if (!row) return { status: "denied", reason: "There is no such contract on record." };
      const sent = await toDeciders(ctx, warningMail(row, COMPANIES[ctx.scope.company].name));
      if (sent.status === "done") await ctx.deps.pool.query("UPDATE contracts SET warned_at = now() WHERE company = $1 AND file_id = $2 AND warned_at IS NULL", [ctx.scope.company, row.file_id]);
      return sent;
    },
  }),
};
