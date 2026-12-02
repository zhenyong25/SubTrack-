import * as pdfjsLib from 'pdfjs-dist';
// @ts-ignore Vite resolves the worker file to a URL.
import pdfjsWorkerUrl from 'pdfjs-dist/build/pdf.worker.mjs?url';
import { itemsToCells, parseBrokerStatement, type BrokerStatement, type Cell } from './brokerStatementParser';
import { isTigerStatement, parseTigerStatement } from './tigerStatementParser';
import { isWebullStatement, parseWebullStatement } from './webullStatementParser';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorkerUrl;

// Reads the statement in the browser (moomoo, Tiger Brokers or Webull); the PDF itself is never uploaded.
export async function readBrokerStatementPdf(file: File): Promise<BrokerStatement> {
  if (file.size > 20 * 1024 * 1024) throw new Error(`${file.name} is larger than 20 MB.`);
  let pdf: pdfjsLib.PDFDocumentProxy;
  try { pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise; }
  catch (error) { throw new Error(/password/i.test(String(error)) ? `${file.name} is password protected. Download it again without a password.` : `${file.name} could not be opened as a PDF.`); }
  const cells: Cell[] = [];
  for (let page = 1; page <= pdf.numPages; page++) {
    const content = await (await pdf.getPage(page)).getTextContent();
    cells.push(...itemsToCells(page, content.items.flatMap(item => 'str' in item ? [{ str: item.str, x: item.transform[4], y: item.transform[5], width: item.width }] : [])));
  }
  if (!cells.length) throw new Error(`${file.name} has no readable text (it may be a scan).`);
  if (isTigerStatement(cells)) return parseTigerStatement(cells, file.name);
  if (isWebullStatement(cells)) return parseWebullStatement(cells, file.name);
  return parseBrokerStatement(cells, file.name);
}
