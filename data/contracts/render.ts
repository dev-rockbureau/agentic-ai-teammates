import PDFDocument from "pdfkit";
import type { ContractCase } from "./cases";

// Draws one contract as a small company's template would. It has a title, the parties and
// the terms, one paragraph each. The creation date is fixed and nothing is compressed.
// So a case always gives the same bytes, and files.test.ts checks the committed PDFs.

const FIXED_DATE = new Date("2026-11-25T09:00:00Z");

export function fileName(id: string): string {
  return `${id}.pdf`;
}

export function renderContract(contract: ContractCase): Promise<Buffer> {
  const document = new PDFDocument({ size: "A4", margin: 64, compress: false, info: { Title: contract.title, Author: contract.counterparty, CreationDate: FIXED_DATE } });
  const chunks: Buffer[] = [];
  document.on("data", (chunk: Buffer) => chunks.push(chunk));
  const finished = new Promise<Buffer>((resolve) => document.on("end", () => resolve(Buffer.concat(chunks))));

  document.font("Helvetica-Bold").fontSize(18).text(contract.title);
  document.font("Helvetica").fontSize(10).fillColor("#555").text(`Bramble Studio and ${contract.counterparty}`);
  document.moveDown(1.5).fillColor("#000").fontSize(11);
  for (const paragraph of contract.paragraphs) document.text(paragraph).moveDown();
  document.end();
  return finished;
}
