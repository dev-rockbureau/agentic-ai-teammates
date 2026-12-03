import type { BaseCheckpointSaver } from "@langchain/langgraph";
import { z } from "zod";
import { CONTRACTS_FOLDER, WARN_DAYS } from "../../contracts";
import type { InboxEvent } from "../../inbox";
import { COMPANIES } from "../../people";
import { CapReached, type Run } from "../../run";
import { companyDay } from "../timed";
import { contractsGraph, FRESH_STATE } from "./graph";

// The contracts teammate. Two things wake it. A new file in the drive's Agreements folder starts
// one graph thread for that contract. The renewal watch on a working morning reads the contracts
// on record, with no model, and warns about each one near its notice deadline once.
// The core handles its chat, its reminders and its digest.

export const WATCH_TIMER = "renewal-watch";

const Fired = z.object({ name: z.string(), firedFor: z.iso.datetime() });
const AddedFile = z.object({ id: z.string(), name: z.string(), folder: z.string(), contentType: z.string() });
const Changes = z.object({ added: z.array(AddedFile), nextToken: z.string() });
const DueContract = z.object({ fileId: z.string(), counterparty: z.string(), noticeBy: z.string(), warned: z.boolean() });
const Due = z.object({ contracts: z.array(DueContract) });

export function contractThread(fileId: string): string {
  return `contracts:file:${fileId}`;
}

export function contractsTeammate(checkpointer: BaseCheckpointSaver) {
  const runs = new Map<string, Run>();
  const graph = contractsGraph(checkpointer, (runId) => {
    const run = runs.get(runId);
    if (!run) throw new Error(`Run ${runId} is not running in this worker.`);
    return run;
  });

  async function readContract(run: Run, file: { id: string; name: string }) {
    const threadId = contractThread(file.id);
    const config = { configurable: { thread_id: threadId, run_id: run.ref.runId }, recursionLimit: 20 };
    const state = await graph.getState(config);
    // A contract that finished is never read again. One that stopped part way carries on.
    if (state.values?.fileId && state.next.length === 0) return;
    const after = state.values?.fileId ? await graph.invoke(null, config) : await graph.invoke({ fileId: file.id, fileName: file.name, ...FRESH_STATE }, config);
    if (after.result) run.outcome(threadId, after.result.outcome, after.result.note);
  }

  return async function work(run: Run, batch: InboxEvent[]) {
    runs.set(run.ref.runId, run);
    try {
      for (const file of await newContracts(run, batch)) await readContract(run, file);
      for (const day of watchDays(run, batch)) await watch(run, day);
    } catch (error) {
      if (!(error instanceof CapReached)) throw error;
      // A thread keeps its checkpoint, and the drive cursor stays where it was, so the next run carries on.
      run.outcome("contracts", "handed_to_human", error.message);
    } finally {
      runs.delete(run.ref.runId);
    }
  };
}

// New PDFs in the Agreements folder since this teammate last looked. The cursor is its own.
async function newContracts(run: Run, batch: InboxEvent[]): Promise<{ id: string; name: string }[]> {
  if (!batch.some((event) => event.type === "drive.changed")) return [];
  const from = (await run.cursor("drive")) ?? "0";
  const read = await run.tool(`drive:${run.ref.runId}`, "drive.changes", { pageToken: from });
  if (read.status !== "done") throw new Error(`drive.changes did not run: ${read.status}.`);
  const changes = Changes.parse(read.result);
  run.advanceCursor("drive", changes.nextToken);
  return changes.added.filter((file) => file.folder === CONTRACTS_FOLDER && file.contentType.includes("pdf"));
}

function watchDays(run: Run, batch: InboxEvent[]): Set<string> {
  const timezone = COMPANIES[run.ref.company].timezone;
  const days = new Set<string>();
  for (const event of batch) {
    if (event.type !== "timer.fired") continue;
    const fired = Fired.parse(event.payload);
    if (fired.name === WATCH_TIMER) days.add(companyDay(new Date(fired.firedFor), timezone));
  }
  return days;
}

// Plain code: the contracts on record say which deadlines are near. Each is told once.
async function watch(run: Run, day: string) {
  const threadId = `contracts:watch:${day}`;
  const read = await run.tool(threadId, "contracts.due", { day, withinDays: WARN_DAYS });
  if (read.status !== "done") return run.outcome(threadId, "handed_to_human", "The contracts on record could not be read.");
  const fresh = Due.parse(read.result).contracts.filter((contract) => !contract.warned);
  if (fresh.length === 0) return run.outcome(threadId, "nothing_to_send", `No contract needs notice within ${WARN_DAYS} days of ${day} that the team has not heard about.`);
  const told: string[] = [];
  for (const contract of fresh) {
    const result = await run.tool(threadId, "contracts.warn", { fileId: contract.fileId });
    if (result.status === "done") told.push(`${contract.counterparty} (notice by ${contract.noticeBy})`);
    else await run.note("note", `${contract.counterparty} was not told`, { reason: result.status === "denied" ? result.reason : result.status });
  }
  if (told.length === 0) return run.outcome(threadId, "handed_to_human", "No renewal warning could be sent.");
  run.outcome(threadId, "sent", `Warned the team about ${told.join(", ")}.`);
}
