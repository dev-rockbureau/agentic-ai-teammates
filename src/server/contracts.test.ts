import assert from "node:assert/strict";
import { test } from "node:test";
import { type ContractTerms, namesDate, noticeBy, noticePeriods, termsProblems, warnNow } from "./contracts";

// A model reads a contract's terms. These checks hold it to the contract's own words.

const TEXT = `Studio cleaning agreement between Bramble Studio and Brightway Cleaning.
This agreement runs until 31 January 2027.
It renews automatically for another twelve months unless either party gives
thirty (30) days' written notice before the end date.`;

const TERMS: ContractTerms = {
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

test("terms that quote the contract's own words pass", () => {
  assert.deepEqual(termsProblems(TERMS, TEXT), []);
});

test("a quote that is not in the contract is refused", () => {
  const invented = { ...TERMS, quotes: { ...TERMS.quotes, noticeDays: "ninety days' written notice" } };
  const problems = termsProblems({ ...invented, noticeDays: 90 }, TEXT);
  assert.ok(problems.some((problem) => /noticeDays are not in the contract/.test(problem)));
});

test("a real quote with the wrong date or notice is refused", () => {
  assert.ok(termsProblems({ ...TERMS, endsOn: "2027-03-31" }, TEXT).some((problem) => /do not name 2027-03-31/.test(problem)));
  assert.ok(termsProblems({ ...TERMS, noticeDays: 60 }, TEXT).some((problem) => /do not name 60 days/.test(problem)));
  assert.ok(termsProblems({ ...TERMS, autoRenews: false, noticeDays: 0 }, TEXT).some((problem) => /do not say it ends/.test(problem)));
});

test("dates and notice periods are read in the usual ways people write them", () => {
  assert.ok(namesDate("ends on March 31st, 2027", "2027-03-31"));
  assert.ok(namesDate("until 2027-03-31", "2027-03-31"));
  assert.ok(!namesDate("until 31 March 2028", "2027-03-31"));
  assert.deepEqual(noticePeriods("three months' notice"), [90]);
  assert.deepEqual(noticePeriods("4 weeks or 10 calendar days"), [28, 10]);
});

test("the notice deadline is counted back from the end, and the warning opens 30 days before it", () => {
  assert.equal(noticeBy(TERMS), "2027-01-01");
  assert.equal(warnNow(TERMS, "2026-12-01"), false);
  assert.equal(warnNow(TERMS, "2026-12-02"), true);
  assert.equal(warnNow({ ...TERMS, autoRenews: false }, "2026-12-20"), false);
  assert.equal(warnNow(TERMS, "2027-02-01"), false);
});
