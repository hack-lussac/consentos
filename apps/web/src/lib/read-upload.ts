/**
 * Reads an uploaded file as text for Data discovery. Plain text files are read as they are. Excel (.xlsx) and Word (.docx) files
 * are opened in the browser (they are zip files) and turned into CSV text or plain text, so the file never leaves the computer.
 */
const dec = new TextDecoder("utf-8");

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Reads the named entries of a zip file. Only stored and deflated entries are supported, which covers Office files. */
export async function unzip(buf: ArrayBuffer, want: (name: string) => boolean): Promise<Map<string, string>> {
  const b = new Uint8Array(buf), v = new DataView(buf), out = new Map<string, string>();
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65_600); i--) if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("This file is not a valid Office file.");
  let p = v.getUint32(eocd + 16, true);
  const count = v.getUint16(eocd + 10, true);
  for (let n = 0; n < count && v.getUint32(p, true) === 0x02014b50; n++) {
    const method = v.getUint16(p + 10, true), csize = v.getUint32(p + 20, true), nlen = v.getUint16(p + 28, true), xlen = v.getUint16(p + 30, true), clen = v.getUint16(p + 32, true), off = v.getUint32(p + 42, true);
    const name = dec.decode(b.subarray(p + 46, p + 46 + nlen));
    p += 46 + nlen + xlen + clen;
    if (!want(name)) continue;
    const start = off + 30 + v.getUint16(off + 26, true) + v.getUint16(off + 28, true);
    const raw = b.subarray(start, start + csize);
    if (method === 0) out.set(name, dec.decode(raw));
    else if (method === 8) out.set(name, dec.decode(await inflate(raw)));
  }
  return out;
}

const entities = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d))).replace(/&amp;/g, "&");
const texts = (xml: string) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => entities(m[1] ?? "")).join("");
const csvCell = (s: string) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
const colIndex = (ref: string) => [...ref.replace(/\d+/g, "")].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

/** The first worksheet of an .xlsx file as CSV (first 300 rows). */
export function sheetToCsv(sheetXml: string, shared: string[], maxRows = 300): string {
  const rows: string[] = [];
  for (const row of sheetXml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    if (rows.length >= maxRows) break;
    const cells: string[] = [];
    for (const c of (row[1] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1] ?? "", body = c[2] ?? "";
      const ref = /r="([A-Z]+\d+)"/.exec(attrs)?.[1], type = /t="(\w+)"/.exec(attrs)?.[1];
      const val = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1] ?? "";
      const text = type === "s" ? shared[Number(val)] ?? "" : type === "inlineStr" ? texts(body) : entities(val);
      cells[ref ? colIndex(ref) : cells.length] = text;
    }
    if (cells.some((x) => x)) rows.push(Array.from(cells, (x) => csvCell(x ?? "")).join(","));
  }
  return rows.join("\n");
}

export interface Upload { text: string; note: string | null }

export async function readUpload(f: File): Promise<Upload> {
  const lower = f.name.toLowerCase();
  if (lower.endsWith(".xlsx")) {
    const files = await unzip(await f.arrayBuffer(), (n) => n === "xl/sharedStrings.xml" || /^xl\/worksheets\/sheet\d+\.xml$/.test(n));
    const names = [...files.keys()].filter((n) => n.startsWith("xl/worksheets/")).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    if (!names.length) throw new Error("No sheet was found in this Excel file.");
    const shared = [...(files.get("xl/sharedStrings.xml") ?? "").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => texts(m[1] ?? ""));
    return { text: sheetToCsv(files.get(names[0]!) ?? "", shared), note: names.length > 1 ? "Only the first sheet of this Excel file is read." : null };
  }
  if (lower.endsWith(".docx")) {
    const files = await unzip(await f.arrayBuffer(), (n) => n === "word/document.xml");
    const xml = files.get("word/document.xml");
    if (!xml) throw new Error("No text was found in this Word file.");
    return { text: xml.replace(/<\/w:p>/g, "\n").replace(/<w:tab\/>/g, "\t").replace(/<[^>]+>/g, "").split("\n").map(entities).join("\n"), note: null };
  }
  if (lower.endsWith(".pdf") || lower.endsWith(".xls") || lower.endsWith(".doc")) throw new Error("Save it as .xlsx, .docx or .csv first. PDF and the old Office formats cannot be read.");
  return { text: await f.text(), note: null };
}
