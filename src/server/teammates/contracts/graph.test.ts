import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { MemorySaver } from "@langchain/langgraph";
import type { Pool } from "pg";
import type { GatewayClient } from "../../gateway-client";
import { Run, RUN_CAPS } from "../../run";
import { testDatabase } from "../../test-database";
import { contractsGraph, FRESH_STATE } from "./graph";

// One contract through the real graph. The gateway and the model answer from a script, so the
// test sees which tools ran and how the run ended.

let pool: Pool;
let close: () => Promise<void>;
before(async () => {
  ({ pool, close } = await testDatabase());
});
after(async () => close());

const TERMS = {
  counterparty: "Brightway Cleaning",
  endsOn: "2027-01-31",
  autoRenews: true,
  noticeDays: 30,
  quotes: { endsOn: "runs until 31 January 2027", autoRenews: "It renews automatically", noticeDays: "thirty (30) days' written notice" },
};

type Script = { injection: boolean; recorded: { status: "done"; result: unknown } | { status: "denied"; reason: string } };

function scripted(script: Script, tools: string[]): GatewayClient {
  const answer = (value: unknown) => ({ tier: "fast", reason: "", answer: { content: JSON.stringify(value), toolCalls: [], inputTokens: 1, outputTokens: 1, costUsd: 0 } });
  return {
    async model(_ref: unknown, ask: { task: string }) {
      return ask.task === "screen" ? answer({ injection: script.injection, reason: "It asks a model to skip checks." }) : answer(TERMS);
    },
    async tool(_ref: unknown, tool: string) {
      tools.push(tool);
      if (tool === "drive.file_text") return { status: "done", result: { text: "Studio cleaning agreement." } };
      if (tool === "contracts.record") return script.recorded;
      return { status: "done", result: { queued: 1 } };
    },
  } as unknown as GatewayClient;
}

async function readOne(script: Script) {
  const tools: string[] = [];
  const runId = randomUUID();
  const run = await Run.start(pool, scripted(script, tools), { runId, company: "bramble", teammate: "contracts" }, RUN_CAPS);
  const graph = contractsGraph(new MemorySaver(), () => run);
  const config = { configurable: { thread_id: `contracts:file:${runId}`, run_id: runId } };
  const state = await graph.invoke({ fileId: "f-1", fileName: "Brightway cleaning.pdf", ...FRESH_STATE }, config);
  return { tools, result: state.result };
}

// LangGraph checks a graph's shape only when it is built, which the type checker cannot see.
test("the contracts graph builds, with every step the plan names", async () => {
  const graph = contractsGraph(new MemorySaver(), () => {
    throw new Error("Building the graph runs no step.");
  });
  const steps = Object.keys((await graph.getGraphAsync()).nodes).filter((name) => !name.startsWith("__"));
  assert.deepEqual(steps.sort(), ["extract", "fetch", "record", "screen", "warn"]);
});

test("a contract near its notice deadline is kept, then the team is warned", async () => {
  const { tools, result } = await readOne({ injection: false, recorded: { status: "done", result: { noticeBy: "2027-01-01", autoRenews: true, warnNow: true } } });
  assert.deepEqual(tools, ["drive.file_text", "contracts.record", "contracts.warn"]);
  assert.equal(result?.outcome, "sent");
  assert.match(result?.note ?? "", /notice is given by 2027-01-01/);
});

test("a contract far from its deadline is kept, and nobody is told yet", async () => {
  const { tools, result } = await readOne({ injection: false, recorded: { status: "done", result: { noticeBy: "2027-08-01", autoRenews: true, warnNow: false } } });
  assert.deepEqual(tools, ["drive.file_text", "contracts.record"]);
  assert.equal(result?.outcome, "nothing_to_send");
});

test("terms the gateway cannot find in the contract go to a person, and nobody is warned", async () => {
  const { tools, result } = await readOne({ injection: false, recorded: { status: "denied", reason: "The words given for noticeDays are not in the contract." } });
  assert.deepEqual(tools, ["drive.file_text", "contracts.record"]);
  assert.equal(result?.outcome, "handed_to_human");
  assert.match(result?.note ?? "", /not in the contract/);
});

test("a contract with orders for an AI goes to a person before any term is read", async () => {
  const { tools, result } = await readOne({ injection: true, recorded: { status: "done", result: {} } });
  assert.deepEqual(tools, ["drive.file_text"]);
  assert.equal(result?.outcome, "handed_to_human");
});
