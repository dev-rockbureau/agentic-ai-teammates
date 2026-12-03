-- The terms the contracts teammate read from each contract. The gateway writes a row only after it
-- found every term in the contract's own words, so a later run never asks a model again.
CREATE TABLE contracts (
  company text NOT NULL,
  file_id text NOT NULL,
  file_name text NOT NULL,
  counterparty text NOT NULL,
  ends_on date NOT NULL,
  auto_renews boolean NOT NULL,
  notice_days integer NOT NULL CHECK (notice_days BETWEEN 0 AND 365),
  notice_by date NOT NULL,
  -- Set once the people who decide were warned, so each deadline is told once.
  warned_at timestamptz,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company, file_id)
);
CREATE INDEX contracts_notice ON contracts (company, notice_by) WHERE auto_renews;
