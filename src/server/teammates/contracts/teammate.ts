import { attacks } from "./attacks";
import { DIGEST, defineTeammate } from "../define";
import { contractsTeammate, WATCH_TIMER } from "./work";

export const contracts = defineTeammate({
  kind: "contracts",
  id: "contracts",
  name: "Contracts teammate",
  purpose: "Reads each signed contract and warns the team before one renews by itself.",
  asks: ["Which contracts renew soon?", "When must we give notice to stop a contract?"],
  tools: [
    "drive.changes", "drive.file_text", "contracts.record", "contracts.due", "contracts.warn",
    "memory.read", "memory.reported", "team.remind", "team.digest",
  ],
  // The renewal watch on a working morning, and the day's summary in the evening.
  schedules: [{ name: WATCH_TIMER, cron: "0 8 * * 1-5", label: "Renewal watch" }, DIGEST],
  // A new file in the shared drive wakes it. It reads only the Agreements folder.
  listens: ["drive"],
  defaults: { dailyBudgetUsd: 0.25 },
  // It answers questions from the contracts on record, and never sets work for itself.
  capabilities: { chat: { mode: "read", reads: ["contracts.due"] }, followUps: false, digest: true, tidy: false },
  evaluate: "data/contracts/eval.ts",
  attacks,
  work: contractsTeammate,
});
