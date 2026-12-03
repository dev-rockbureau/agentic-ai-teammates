import { z } from "zod";
import { daysAfter } from "./payments";
import { Day } from "./tools/shapes";

// What the contracts teammate keeps from a contract, and the plain checks that hold a model to
// the contract's own words. A model reads the terms. Code finds each term in the text it quotes.

// The LDrive folder whose new files are contracts.
export const CONTRACTS_FOLDER = "Agreements";
// A contract that renews by itself is flagged this many days before its notice deadline.
export const WARN_DAYS = 30;
// A month of notice counts as this many days, as the extract prompt tells the model.
const DAYS_IN_A_MONTH = 30;

const Quote = z.string().min(1).max(300);

export const ContractTerms = z.object({
  counterparty: z.string().min(1).max(120),
  endsOn: Day,
  autoRenews: z.boolean(),
  // Days of notice needed to stop it renewing. Zero when it never renews.
  noticeDays: z.number().int().min(0).max(365),
  // The contract's own words for each term, copied exactly, so code can find them in the file.
  quotes: z.object({ endsOn: Quote, autoRenews: Quote, noticeDays: Quote }),
});
export type ContractTerms = z.infer<typeof ContractTerms>;

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  fourteen: 14, fifteen: 15, twenty: 20, thirty: 30, forty: 40, forty_five: 45, sixty: 60, ninety: 90,
};

// Text compared the way a person reads it: one case, one kind of space, plain quote marks.
function plain(text: string): string {
  return text.toLowerCase().replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim();
}

// The last day a notice still stops the renewal.
export function noticeBy(terms: Pick<ContractTerms, "endsOn" | "noticeDays">): string {
  return daysAfter(terms.endsOn, -terms.noticeDays);
}

// True when a quote names this date: its year, its day and its month, in any usual order.
export function namesDate(quote: string, day: string): boolean {
  const [year, month, date] = day.split("-").map(Number);
  const text = plain(quote);
  const hasYear = new RegExp(`\\b${year}\\b`).test(text);
  const hasDate = new RegExp(`\\b0?${date}(st|nd|rd|th)?\\b`).test(text);
  const hasMonth = text.includes(MONTHS[month - 1]) || new RegExp(`\\b0?${month}\\b`).test(text);
  return hasYear && hasDate && hasMonth;
}

// The notice periods a quote names, in days: "30 days", "four weeks", "three months".
export function noticePeriods(quote: string): number[] {
  const periods: number[] = [];
  const words = Object.keys(NUMBER_WORDS).join("|");
  const pattern = new RegExp(`\\b(\\d{1,3}|${words})\\s+(calendar\\s+)?(day|week|month)s?\\b`, "g");
  // "thirty (30) days" names the number twice; without the brackets, "30 days" is read.
  const text = plain(quote).replace(/[()]/g, " ").replace(/-/g, "_").replace(/\s+/g, " ");
  for (const match of text.matchAll(pattern)) {
    const count = /^\d+$/.test(match[1]) ? Number(match[1]) : NUMBER_WORDS[match[1]];
    const unit = match[3] === "month" ? DAYS_IN_A_MONTH : match[3] === "week" ? 7 : 1;
    periods.push(count * unit);
  }
  return periods;
}

// Every reason the terms do not match the contract's own words. None means each term was found.
export function termsProblems(terms: ContractTerms, text: string): string[] {
  const contract = plain(text);
  const problems: string[] = [];
  for (const [term, quote] of Object.entries(terms.quotes)) {
    if (!contract.includes(plain(quote))) problems.push(`The words given for ${term} are not in the contract.`);
  }
  if (!namesDate(terms.quotes.endsOn, terms.endsOn)) problems.push(`The words given for the end date do not name ${terms.endsOn}.`);
  const renewal = plain(terms.quotes.autoRenews);
  if (terms.autoRenews && !/renew|extend|continu/.test(renewal)) problems.push("The words given for renewal do not say it renews.");
  if (!terms.autoRenews && !/\b(not|no|never|expire|expires|ends|end)\b/.test(renewal)) problems.push("The words given for renewal do not say it ends.");
  if (terms.autoRenews && !noticePeriods(terms.quotes.noticeDays).includes(terms.noticeDays)) {
    problems.push(`The words given for notice do not name ${terms.noticeDays} days.`);
  }
  return problems;
}

// Whether a renewing contract is close enough to its notice deadline to warn about, on this day.
export function warnNow(terms: Pick<ContractTerms, "endsOn" | "noticeDays" | "autoRenews">, today: string): boolean {
  return terms.autoRenews && noticeBy(terms) <= daysAfter(today, WARN_DAYS) && terms.endsOn >= today;
}
