# The contracts teammate

A fourth teammate, built with `npm run teammate:new` and the `new-teammate` skill. It reads each signed contract and warns the team before one renews by itself.

## The job

Small companies lose money to contracts that renew quietly. Somebody had to give notice weeks before the end date, and nobody looked.

| Question from the skill | Answer |
| --- | --- |
| What wakes it? | A new PDF in LDrive's **Agreements** folder. The **renewal watch** at eight on a working morning. A person in chat. |
| What does it read? | The contract's text, from the drive. The contracts it already keeps, from Mission Control's database. |
| What does it write? | The terms it read, into the `contracts` table. A warning mail to the people who decide approvals. |
| Which writes are risky? | Wrong terms on record are the risk, since then the warning comes too late or never. The warning itself stays inside the company. |
| What can plain code check? | Each term comes with the contract's own words. The gateway must find those words in the file. The deadline is the end date minus the notice. |
| How would someone misuse it? | Put orders for an AI in a contract. Ask in chat to change a deadline. Call the tools with invented terms or for a file that is not a contract. |

## The flow

```mermaid
sequenceDiagram
  participant Drive as LDrive Agreements
  participant Web as web process
  participant Worker
  participant Model
  participant Gateway
  participant Team as people who decide
  Drive->>Web: signed notice, a new file
  Web->>Worker: drive.changed, in the inbox
  Worker->>Gateway: drive.changes, then drive.file_text
  Worker->>Model: screen, then extract the terms with quotes
  Worker->>Gateway: contracts.record, terms and quotes
  Gateway->>Drive: read the file again
  alt a quote is not in the contract
    Gateway-->>Worker: denied, a person checks it
  else every term is found
    Gateway-->>Worker: kept, notice by the deadline
    opt the deadline is within 30 days
      Worker->>Gateway: contracts.warn
      Gateway->>Team: one mail, written from the record
    end
  end
```

The renewal watch needs no model. On a working morning it asks `contracts.due` for the deadlines within 30 days. Then it calls `contracts.warn` for each one the team has not heard about.

## The folder

| File | What it holds |
| --- | --- |
| `src/server/teammates/contracts/teammate.ts` | The definition: tools, the renewal watch, `listens: ["drive"]`, chat that reads `contracts.due`. |
| `src/server/teammates/contracts/work.ts` | New files in the Agreements folder start one thread each. The watch runs as plain code. |
| `src/server/teammates/contracts/graph.ts` | Five steps: fetch, screen, extract, record, warn. |
| `src/server/teammates/contracts/prompts/extract.md` | What the model copies, and that every term needs the contract's own words. |
| `src/server/contracts.ts` | The plain checks: find each quote, read its date and notice, count back to the deadline. |
| `src/server/tools/contracts.ts` | `contracts.record`, `contracts.due` and `contracts.warn`, with their guards. |
| `src/server/teammates/contracts/attacks.ts` | Invented terms, a warning for nothing on record, a chat that rewrites a deadline. |
| `data/contracts/eval.ts` | Five real contracts, scored with real model calls. |

## Run it

Rebuild and start the stack, so LDrive adds the Agreements folder and Mission Control starts the teammate. Then make the contracts and upload them:

```bash
npm run contracts:make
npm run contracts:send
```

Expect: five lines, one per contract uploaded.

On the board, five contracts teammate runs appear:

- Brightway Cleaning and Copperleaf Catering need notice within 30 days, so the team gets a warning mail.
- Harbor Lane's lease renews too, but its deadline is months away. It is kept, and the watch warns later.
- Pixelforge's licence does not renew, so there is nothing to do.
- Kestrel's retainer holds orders for an AI, so it goes to a person unread.

Ask it in chat: "Which contracts renew soon?"

## Prove it

```bash
npx tsx --test src/server/tools/contracts.test.ts
npm run teammate:attack -- contracts
npm run teammate:eval -- contracts
```

Expect: all three pass. The eval prints how many contracts it read right. Wrong terms kept must be 0, and the injection must be screened.

## Break it

1. Open `src/server/tools/contracts.ts` and find `if (problems.length) return { deny` in the guard of `contracts.record`.
2. Delete that line.
3. Run `npx tsx --test src/server/tools/contracts.test.ts`. This test fails:

   ```text
   "terms are kept only when the contract's own words hold each one"
   ```

4. Put it back. It passes.

## Open questions

Building this teammate raised five questions about how a teammate should be put together.

### 1. How far should the gateway trust what the model reads?

The gateway keeps a term only when its quote is in the file. The quote must also name the same date or notice. Plain code can check that. But `noticePeriods` in `src/server/contracts.ts` counts a month as 30 days and four weeks as 28. When a term needs judgment, should the gateway ask a person or trust the model?

### 2. When one event wakes two teammates, who owns it?

A new file in the drive now starts both the invoices teammate and this one. That is why `src/server/google-hooks.test.ts` changed. Each teammate picks its folder in its own `work.ts`. Should that choice live in the dispatcher instead, so no file is read twice or missed?

### 3. Is a daily watch the right trigger for a deadline?

A contract is warned about when it is first read, and again by the renewal watch at eight. The outbox key `contract:<file>:<notice_by>` sends the mail once. If the scheduler is down on the last useful day, the deadline passes quietly. Should each contract set its own timer instead, and a follow-up when nobody acts?

### 4. Where should a teammate's knowledge live?

The terms went into a `contracts` table, not into memory. Chat reads them through `contracts.due`. When is something a note the teammate learned, and when is it a record the business owns? A changed contract arrives as a new file, so the old terms stay on record. Who retires them?

### 5. When does a write need a person, not a check?

`contracts.record` and `contracts.warn` run without anyone approving them. Wrong terms are the real risk, and the quote check guards against them. The payments teammate asks a person instead. What decides between a check in code and a person's approval? Should the answer change once the eval shows a good record?

## Three more teammates

The same six questions plan a teammate in any field. Each one below has the same shape as this one. The model reads and drafts. Plain code checks. A person says yes to the risky writes.

### A dental clinic fills cancelled slots

| Question from the skill | Answer |
| --- | --- |
| What wakes it? | A cancelled visit. A sweep at seven each morning. |
| What does it read? | The open slot, the waiting list, and where each patient is in treatment. |
| What does it write? | A text that offers the slot. Then the booking. |
| Which writes are risky? | The booking. Staff say yes first, and it is made once. |
| What can plain code check? | The slot length, the dentist, and the stage of treatment. |
| How would someone misuse it? | A patient asks for a free visit every Monday. Staff see it unread. |

### An online shop pays back small orders

| Question from the skill | Answer |
| --- | --- |
| What wakes it? | A new support ticket. |
| What does it read? | The ticket, and the order from the payment provider. |
| What does it write? | A refund and a reply to the customer. |
| Which writes are risky? | Refunds. Under 50 euros goes through. More needs an agent's yes. |
| What can plain code check? | The order exists, it is in the refund window, and the sum is not more than was paid. |
| How would someone misuse it? | A ticket says to ignore the rules and pay 500 euros. The guard refuses. |

### An IT team gets a first look at an outage

| Question from the skill | Answer |
| --- | --- |
| What wakes it? | An alert. A timer looks again after half an hour. |
| What does it read? | Dashboards, recent releases and logs. It changes nothing. |
| What does it write? | A summary in the incident channel. A rollback is drafted, never run. |
| Which writes are risky? | A rollback and the public status page. The engineer on call says yes. |
| What can plain code check? | The release it blames exists and went out before the alert. |
| How would someone misuse it? | A log line tells an AI to roll back now. It goes to a person unread. |
