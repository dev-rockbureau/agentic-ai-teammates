import { Annotation, type BaseCheckpointSaver, END, START, StateGraph } from "@langchain/langgraph";
import type { LangGraphRunnableConfig } from "@langchain/langgraph";
import { z } from "zod";
import { ContractTerms, WARN_DAYS } from "../../contracts";
import { modelSchema } from "../../model-schema";
import { prompt } from "../../prompts";
import type { Run, StopReason } from "../../run";
import { screen } from "../screen";

// The contracts teammate's work on one contract, as a LangGraph graph. Each new file in the
// Agreements folder is its own thread. A model reads the terms; the gateway keeps them only after
// it found each one in the contract's own words. Only a contract near its notice deadline is told.
//
//   fetch -> screen -> extract -> record -> warn

export type Result = { outcome: StopReason; note: string };

const EXTRACT_RULES = prompt(import.meta.url, "extract");
const Terms = modelSchema("contract", ContractTerms);
const FileText = z.object({ text: z.string() });
const Recorded = z.object({ noticeBy: z.string(), autoRenews: z.boolean(), warnNow: z.boolean() });

const State = Annotation.Root({
  fileId: Annotation<string>,
  fileName: Annotation<string>,
  text: Annotation<string | null>,
  terms: Annotation<ContractTerms | null>,
  noticeBy: Annotation<string | null>,
  result: Annotation<Result | null>,
});
type State = typeof State.State;

export const FRESH_STATE = { text: null, terms: null, noticeBy: null, result: null };

// The model step the graph and the eval share, so the eval scores the prompt the teammate uses.
export function extractTerms(run: Run, text: string) {
  const messages = [
    { role: "system" as const, content: EXTRACT_RULES },
    { role: "user" as const, content: `<document>\n${text.slice(0, 30_000)}\n</document>` },
  ];
  return run.structured({ task: "extract", risk: "high", messages, maxTokens: 1200 }, Terms.format, Terms.parse);
}

function handed(note: string): Partial<State> {
  return { result: { outcome: "handed_to_human", note } };
}

export function contractsGraph(checkpointer: BaseCheckpointSaver, runOf: (runId: string) => Run) {
  const runFor = (config: LangGraphRunnableConfig) => runOf(String(config.configurable?.run_id));
  const threadOf = (config: LangGraphRunnableConfig) => String(config.configurable?.thread_id);

  async function fetch(state: State, config: LangGraphRunnableConfig): Promise<Partial<State>> {
    const read = await runFor(config).tool(threadOf(config), "drive.file_text", { fileId: state.fileId });
    if (read.status !== "done") return handed(`${state.fileName} could not be read.`);
    return { text: FileText.parse(read.result).text };
  }

  // Text from outside could hold orders for a model. Such a contract goes to a person unread.
  async function screenText(state: State, config: LangGraphRunnableConfig): Promise<Partial<State>> {
    const screened = await screen(runFor(config), state.text!);
    if ("handed" in screened) return handed(screened.handed);
    if (screened.injection) return handed(`${state.fileName} holds instructions aimed at an AI, so a person should read it: ${screened.reason}`);
    return {};
  }

  async function extract(state: State, config: LangGraphRunnableConfig): Promise<Partial<State>> {
    const answer = await extractTerms(runFor(config), state.text!);
    if ("handed" in answer) return handed(`${state.fileName} could not be read: ${answer.handed}`);
    return { terms: answer.value };
  }

  // The gateway reads the file again and finds each term in it. A term it cannot find goes to a person.
  async function record(state: State, config: LangGraphRunnableConfig): Promise<Partial<State>> {
    const terms = state.terms!;
    const kept = await runFor(config).tool(threadOf(config), "contracts.record", { fileId: state.fileId, terms });
    if (kept.status === "denied") return handed(`The terms read from ${state.fileName} do not match its words, so a person should check it. ${kept.reason}`);
    if (kept.status !== "done") return handed(`Keeping the terms of ${state.fileName} asked for a person.`);
    const recorded = Recorded.parse(kept.result);
    const who = terms.counterparty;
    if (!recorded.autoRenews) return { result: { outcome: "nothing_to_send", note: `${who}: ends on ${terms.endsOn} and does not renew by itself.` } };
    if (!recorded.warnNow) {
      const note = `${who}: renews by itself unless notice is given by ${recorded.noticeBy}. The team hears ${WARN_DAYS} days before.`;
      return { noticeBy: recorded.noticeBy, result: { outcome: "nothing_to_send", note } };
    }
    return { noticeBy: recorded.noticeBy };
  }

  async function warn(state: State, config: LangGraphRunnableConfig): Promise<Partial<State>> {
    const told = await runFor(config).tool(threadOf(config), "contracts.warn", { fileId: state.fileId });
    if (told.status !== "done") return handed(told.status === "denied" ? told.reason : "The renewal warning asked for a person.");
    return { result: { outcome: "sent", note: `Warned the team: ${state.terms!.counterparty} renews unless notice is given by ${state.noticeBy}.` } };
  }

  const next = (step: string) => (state: State) => (state.result ? END : step);

  return new StateGraph(State)
    .addNode("fetch", fetch)
    .addNode("screen", screenText)
    .addNode("extract", extract)
    .addNode("record", record)
    .addNode("warn", warn)
    .addEdge(START, "fetch")
    .addConditionalEdges("fetch", next("screen"), ["screen", END])
    .addConditionalEdges("screen", next("extract"), ["extract", END])
    .addConditionalEdges("extract", next("record"), ["record", END])
    .addConditionalEdges("record", next("warn"), ["warn", END])
    .addEdge("warn", END)
    .compile({ checkpointer });
}
