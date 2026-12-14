import assert from "node:assert/strict";
import { test } from "node:test";
import { MODELS } from "../src/server/models";
import { modelProblems, priceWarnings } from "./check-models";

const perToken = (perMillion: number) => String(perMillion / 1_000_000);
const live = (id: string, parameters: string[], prompt = perToken(MODELS.fast.inputPerMillion), completion = perToken(MODELS.fast.outputPerMillion)) => ({
  id,
  pricing: { prompt, completion },
  supported_parameters: parameters,
});
const ALL = ["tools", "tool_choice", "structured_outputs", "response_format"];

test("a live model with every need and the written price passes", () => {
  assert.deepEqual(modelProblems("fast", MODELS.fast, [live(MODELS.fast.id, ALL)]), []);
});

test("a model that left the list fails", () => {
  assert.match(modelProblems("fast", MODELS.fast, [])[0], /not on OpenRouter's live list/);
});

test("a model without structured outputs fails", () => {
  const problems = modelProblems("fast", MODELS.fast, [live(MODELS.fast.id, ["tools", "tool_choice", "response_format"])]);
  assert.match(problems.join("\n"), /no longer supports structured_outputs/);
});

test("a price change warns but does not fail", () => {
  const changed = [live(MODELS.fast.id, ALL, "0.0000001")];
  assert.deepEqual(modelProblems("fast", MODELS.fast, changed), []);
  assert.match(priceWarnings("fast", MODELS.fast, changed).join("\n"), /input price/);
});

test("the written price gives no warning", () => {
  assert.deepEqual(priceWarnings("fast", MODELS.fast, [live(MODELS.fast.id, ALL)]), []);
});
