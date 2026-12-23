import { deflateSync } from "node:zlib";
/**
 * A small PDF writer (no library): A4 pages, headings, wrapped text, tables, bars and a page footer.
 * It uses the built-in Helvetica fonts, so characters outside Western European letters print as "?".
 */
const W = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const wChar = (c: number) => (c >= 32 && c <= 126 ? W[c - 32]! : 556);
export const textWidth = (s: string, size: number, bold = false) => { let n = 0; for (const ch of s) n += wChar(ch.charCodeAt(0)); return (n * size * (bold ? 1.06 : 1)) / 1000; };
const clean = (s: string) => Array.from(String(s ?? "").replace(/[\r\n\t]+/g, " ")).map((ch) => { const c = ch.codePointAt(0)!; return c < 32 ? " " : c <= 255 ? ch : c === 0x2013 || c === 0x2014 ? "-" : c === 0x2019 || c === 0x2018 ? "'" : c === 0x201c || c === 0x201d ? '"' : c === 0x2026 ? "..." : "?"; }).join("");
const hex = (s: string) => `<${Buffer.from(s, "latin1").toString("hex")}>`;
const f2 = (n: number) => (Math.round(n * 100) / 100).toString();
export type RGB = [number, number, number];
export const COLORS = { ink: [0.07, 0.1, 0.18] as RGB, muted: [0.38, 0.42, 0.5] as RGB, rule: [0.85, 0.87, 0.9] as RGB, notary: [0.2, 0.25, 0.75] as RGB, danger: [0.75, 0.15, 0.15] as RGB, caution: [0.8, 0.5, 0.05] as RGB, good: [0.1, 0.5, 0.3] as RGB, head: [0.92, 0.94, 0.97] as RGB };

export class Pdf {
  private pages: string[][] = [[]]; private y = 0; private readonly L = 48; private readonly R = 547; private readonly T = 800; private readonly B = 60;
  constructor(private readonly title: string, private readonly sub: string) { this.y = this.T; }
  private get cur() { return this.pages[this.pages.length - 1]!; }
  private ensure(h: number) { if (this.y - h < this.B) { this.pages.push([]); this.y = this.T; } }
  private color(c: RGB, stroke = false) { return `${f2(c[0])} ${f2(c[1])} ${f2(c[2])} ${stroke ? "RG" : "rg"}`; }
  private put(x: number, y: number, s: string, size: number, bold: boolean, c: RGB) { this.cur.push(`BT ${this.color(c)} /${bold ? "F2" : "F1"} ${size} Tf ${f2(x)} ${f2(y)} Td ${hex(clean(s))} Tj ET`); }
  wrap(text: string, width: number, size: number, bold = false): string[] {
    const out: string[] = [];
    for (const para of clean(text).split(/ {2,}\|\| {2,}/)) {
      let line = "";
      for (const word of para.split(" ")) {
        let w = word;
        while (textWidth(w, size, bold) > width) { let i = w.length - 1; while (i > 1 && textWidth(w.slice(0, i), size, bold) > width) i--; if (line) { out.push(line); line = ""; } out.push(w.slice(0, i)); w = w.slice(i); }
        const t = line ? `${line} ${w}` : w;
        if (textWidth(t, size, bold) <= width) line = t; else { out.push(line); line = w; }
      }
      out.push(line);
    }
    return out.filter((l, i, a) => l !== "" || (i > 0 && a[i - 1] !== ""));
  }
  h1(t: string) { this.ensure(40); this.put(this.L, this.y - 22, t, 22, true, COLORS.ink); this.y -= 32; }
  h2(t: string) { this.ensure(48); this.y -= 14; this.put(this.L, this.y - 12, t, 13, true, COLORS.ink); this.cur.push(`${this.color(COLORS.rule, true)} 0.8 w ${this.L} ${f2(this.y - 18)} m ${this.R} ${f2(this.y - 18)} l S`); this.y -= 28; }
  p(t: string, o: { size?: number; bold?: boolean; color?: RGB; indent?: number } = {}) {
    const size = o.size ?? 10, x = this.L + (o.indent ?? 0);
    for (const ln of this.wrap(t, this.R - x, size, o.bold)) { this.ensure(size + 5); this.put(x, this.y - size, ln, size, !!o.bold, o.color ?? COLORS.ink); this.y -= size + 4; }
    this.y -= 3;
  }
  gap(n = 8) { this.y -= n; }
  /** Big numbers in a row. */
  kpis(items: { label: string; value: string | number; bad?: boolean }[]) {
    const per = 4, w = (this.R - this.L - (per - 1) * 8) / per;
    for (let i = 0; i < items.length; i += per) {
      this.ensure(54);
      items.slice(i, i + per).forEach((k, j) => {
        const x = this.L + j * (w + 8), top = this.y;
        this.cur.push(`${this.color(COLORS.head)} ${f2(x)} ${f2(top - 46)} ${f2(w)} 46 re f`);
        this.put(x + 8, top - 24, String(k.value), 18, true, k.bad && Number(k.value) > 0 ? COLORS.danger : COLORS.ink);
        this.put(x + 8, top - 39, k.label.slice(0, 30), 8, false, COLORS.muted);
      });
      this.y -= 54;
    }
  }
  bars(rows: { label: string; n: number; color?: RGB }[]) {
    const max = Math.max(1, ...rows.map((r) => r.n)), bw = 250;
    for (const r of rows) {
      this.ensure(16); const y = this.y;
      this.put(this.L, y - 10, r.label, 9, false, COLORS.ink);
      this.cur.push(`${this.color(COLORS.rule)} ${this.L + 120} ${f2(y - 12)} ${bw} 11 re f ${this.color(r.color ?? COLORS.notary)} ${this.L + 120} ${f2(y - 12)} ${f2((r.n / max) * bw)} 11 re f`);
      this.put(this.L + 120 + bw + 8, y - 10, String(r.n), 9, true, COLORS.ink); this.y -= 16;
    }
    this.y -= 4;
  }
  table(head: string[], rows: string[][], widths: number[]) {
    const total = widths.reduce((a, b) => a + b, 0), k = (this.R - this.L) / total, ws = widths.map((w) => w * k), size = 8.5;
    const draw = (cells: string[], bold: boolean, bg?: RGB) => {
      const lines = cells.map((c, i) => this.wrap(c, ws[i]! - 8, size, bold)); const h = Math.max(...lines.map((l) => l.length)) * (size + 3) + 6;
      this.ensure(h + 2);
      if (bg) this.cur.push(`${this.color(bg)} ${this.L} ${f2(this.y - h)} ${this.R - this.L} ${f2(h)} re f`);
      let x = this.L; lines.forEach((l, i) => { l.forEach((t, j) => this.put(x + 4, this.y - 3 - size - j * (size + 3), t, size, bold, COLORS.ink)); x += ws[i]!; });
      this.cur.push(`${this.color(COLORS.rule, true)} 0.5 w ${this.L} ${f2(this.y - h)} m ${this.R} ${f2(this.y - h)} l S`); this.y -= h;
    };
    draw(head, true, COLORS.head); for (const r of rows) draw(r, false); this.y -= 8;
  }
  build(): Buffer {
    const objs: Buffer[] = []; const add = (s: string | Buffer) => { objs.push(Buffer.isBuffer(s) ? s : Buffer.from(s, "latin1")); return objs.length; };
    add(""); add(""); add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"); add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
    const kids: number[] = []; const n = this.pages.length;
    this.pages.forEach((ops, i) => {
      const foot = `BT ${this.color(COLORS.muted)} /F1 8 Tf ${this.L} 30 Td ${hex(clean(`${this.title} - ${this.sub}`).slice(0, 110))} Tj ET BT ${this.color(COLORS.muted)} /F1 8 Tf ${this.R - 40} 30 Td ${hex(`Page ${i + 1} of ${n}`)} Tj ET`;
      const data = deflateSync(Buffer.from([...ops, foot].join("\n"), "latin1"));
      const c = add(Buffer.concat([Buffer.from(`<< /Length ${data.length} /Filter /FlateDecode >>\nstream\n`, "latin1"), data, Buffer.from("\nendstream", "latin1")]));
      kids.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${c} 0 R >>`));
    });
    objs[1] = Buffer.from(`<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${n} >>`, "latin1");
    const info = add(`<< /Title ${hex(clean(this.title))} /Producer ${hex("ANTIMORA")} >>`);
    objs[0] = Buffer.from("<< /Type /Catalog /Pages 2 0 R >>", "latin1");
    const parts: Buffer[] = [Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1")]; const offs: number[] = []; let pos = parts[0]!.length;
    objs.forEach((o, i) => { offs.push(pos); const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`, "latin1"), o, Buffer.from("\nendobj\n", "latin1")]); parts.push(b); pos += b.length; });
    const xref = [`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`, ...offs.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`)].join("");
    parts.push(Buffer.from(`${xref}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info ${info} 0 R >>\nstartxref\n${pos}\n%%EOF\n`, "latin1"));
    return Buffer.concat(parts);
  }
}
