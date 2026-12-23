import PDFDocument from "pdfkit";
import { FONT_DEVA, FONT_DEVA_BOLD, FONT_LATIN, FONT_LATIN_BOLD } from "./pdf-fonts.js";
/**
 * A small PDF report writer on pdfkit: A4 pages, headings, wrapped text, tables, bars and a page footer.
 * Text is embedded in Noto Sans, with Noto Sans Devanagari for Hindi and other Devanagari text, so it prints correctly.
 * Characters that neither font has print as "?".
 */
export type RGB = [number, number, number];
export const COLORS = { ink: [0.07, 0.1, 0.18] as RGB, muted: [0.38, 0.42, 0.5] as RGB, rule: [0.85, 0.87, 0.9] as RGB, notary: [0.2, 0.25, 0.75] as RGB, danger: [0.75, 0.15, 0.15] as RGB, caution: [0.8, 0.5, 0.05] as RGB, good: [0.1, 0.5, 0.3] as RGB, head: [0.92, 0.94, 0.97] as RGB };
const rgb = (c: RGB) => `#${c.map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("")}`;
const isDeva = (cp: number) => (cp >= 0x0900 && cp <= 0x097f) || (cp >= 0xa8e0 && cp <= 0xa8ff) || cp === 0x200c || cp === 0x200d;
const clean = (s: string) => Array.from(String(s ?? "").replace(/[\r\n\t]+/g, " ")).map((ch) => (ch.codePointAt(0)! < 32 ? " " : ch)).join("");

type Op = { k: "text"; x: number; y: number; s: string; size: number; bold: boolean; c: RGB } | { k: "rect"; x: number; y: number; w: number; h: number; c: RGB } | { k: "line"; x1: number; y1: number; x2: number; y2: number; c: RGB; lw: number };
type Run = { s: string; deva: boolean };

export class Pdf {
  private pages: Op[][] = [[]]; private y = 0; private readonly L = 48; private readonly R = 547; private readonly T = 800; private readonly B = 60;
  private readonly doc: InstanceType<typeof PDFDocument>;
  constructor(private readonly title: string, private readonly sub: string) {
    this.y = this.T;
    this.doc = new PDFDocument({ size: "A4", margin: 0, compress: true, bufferPages: true, autoFirstPage: false, info: { Title: title.slice(0, 200), Producer: "ANTIMORA" } });
    this.doc.registerFont("L", FONT_LATIN); this.doc.registerFont("LB", FONT_LATIN_BOLD); this.doc.registerFont("D", FONT_DEVA); this.doc.registerFont("DB", FONT_DEVA_BOLD);
  }
  private get cur() { return this.pages[this.pages.length - 1]!; }
  private ensure(h: number) { if (this.y - h < this.B) { this.pages.push([]); this.y = this.T; } }
  private has(deva: boolean, cp: number) {
    this.doc.font(deva ? "D" : "L");
    return (this.doc as unknown as { _font: { font: { hasGlyphForCodePoint(c: number): boolean } } })._font.font.hasGlyphForCodePoint(cp);
  }
  /** Splits text into runs by font: Devanagari letters use the Devanagari font; other characters use Latin, or Devanagari when only it has them (the rupee sign). */
  private runs(s: string): Run[] {
    const out: Run[] = [];
    for (const ch of clean(s)) {
      const cp = ch.codePointAt(0)!;
      const deva = isDeva(cp) || (cp !== 32 && !this.has(false, cp) && this.has(true, cp));
      const last = out[out.length - 1];
      if (last && (last.deva === deva || ch === " ")) last.s += ch; else out.push({ s: ch, deva });
    }
    return out;
  }
  private fontFor(deva: boolean, bold: boolean, size: number) { return this.doc.font(deva ? (bold ? "DB" : "D") : (bold ? "LB" : "L")).fontSize(size); }
  /** Replaces characters the font lacks, so a missing glyph prints "?" and not an empty box. */
  private safe(r: Run, bold: boolean, size: number): string {
    this.fontFor(r.deva, bold, size);
    const font = (this.doc as unknown as { _font: { font: { hasGlyphForCodePoint(cp: number): boolean } } })._font.font;
    return Array.from(r.s).map((ch) => (font.hasGlyphForCodePoint(ch.codePointAt(0)!) ? ch : "?")).join("");
  }
  private width(s: string, size: number, bold = false) { let w = 0; for (const r of this.runs(s)) { const t = this.safe(r, bold, size); w += this.fontFor(r.deva, bold, size).widthOfString(t); } return w; }
  private put(x: number, y: number, s: string, size: number, bold: boolean, c: RGB) { this.cur.push({ k: "text", x, y, s, size, bold, c }); }
  private rect(x: number, y: number, w: number, h: number, c: RGB) { this.cur.push({ k: "rect", x, y, w, h, c }); }
  private line(x1: number, y1: number, x2: number, y2: number, c: RGB, lw: number) { this.cur.push({ k: "line", x1, y1, x2, y2, c, lw }); }

  wrap(text: string, width: number, size: number, bold = false): string[] {
    const out: string[] = [];
    for (const para of clean(text).split(/ {2,}\|\| {2,}/)) {
      let line = "";
      for (const word of para.split(" ")) {
        let w = word;
        while (this.width(w, size, bold) > width) { const chars = Array.from(w); let i = chars.length - 1; while (i > 1 && this.width(chars.slice(0, i).join(""), size, bold) > width) i--; if (line) { out.push(line); line = ""; } out.push(chars.slice(0, i).join("")); w = chars.slice(i).join(""); }
        const t = line ? `${line} ${w}` : w;
        if (this.width(t, size, bold) <= width) line = t; else { out.push(line); line = w; }
      }
      out.push(line);
    }
    return out.filter((l, i, a) => l !== "" || (i > 0 && a[i - 1] !== ""));
  }
  h1(t: string) { this.ensure(40); this.put(this.L, this.y - 22, t, 22, true, COLORS.ink); this.y -= 32; }
  h2(t: string) { this.ensure(48); this.y -= 14; this.put(this.L, this.y - 12, t, 13, true, COLORS.ink); this.line(this.L, this.y - 18, this.R, this.y - 18, COLORS.rule, 0.8); this.y -= 28; }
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
        this.rect(x, top - 46, w, 46, COLORS.head);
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
      this.rect(this.L + 120, y - 12, bw, 11, COLORS.rule); this.rect(this.L + 120, y - 12, (r.n / max) * bw, 11, r.color ?? COLORS.notary);
      this.put(this.L + 120 + bw + 8, y - 10, String(r.n), 9, true, COLORS.ink); this.y -= 16;
    }
    this.y -= 4;
  }
  table(head: string[], rows: string[][], widths: number[]) {
    const total = widths.reduce((a, b) => a + b, 0), k = (this.R - this.L) / total, ws = widths.map((w) => w * k), size = 8.5;
    const draw = (cells: string[], bold: boolean, bg?: RGB) => {
      const lines = cells.map((c, i) => this.wrap(c, ws[i]! - 8, size, bold)); const h = Math.max(...lines.map((l) => l.length)) * (size + 3) + 6;
      this.ensure(h + 2);
      if (bg) this.rect(this.L, this.y - h, this.R - this.L, h, bg);
      let x = this.L; lines.forEach((l, i) => { l.forEach((t, j) => this.put(x + 4, this.y - 3 - size - j * (size + 3), t, size, bold, COLORS.ink)); x += ws[i]!; });
      this.line(this.L, this.y - h, this.R, this.y - h, COLORS.rule, 0.5); this.y -= h;
    };
    draw(head, true, COLORS.head); for (const r of rows) draw(r, false); this.y -= 8;
  }
  private drawText(o: Extract<Op, { k: "text" }>) {
    let x = o.x;
    for (const r of this.runs(o.s)) {
      const t = this.safe(r, o.bold, o.size); const f = this.fontFor(r.deva, o.bold, o.size);
      const asc = ((this.doc as unknown as { _font: { ascender: number } })._font.ascender / 1000) * o.size;
      f.fillColor(rgb(o.c)).text(t, x, 842 - o.y - asc, { lineBreak: false }); x += f.widthOfString(t);
    }
  }
  build(): Buffer {
    const n = this.pages.length;
    this.pages.forEach((ops, i) => {
      this.doc.addPage({ size: "A4", margin: 0 });
      for (const o of ops) {
        if (o.k === "text") this.drawText(o);
        else if (o.k === "rect") this.doc.save().rect(o.x, 842 - o.y - o.h, o.w, o.h).fill(rgb(o.c)).restore();
        else this.doc.save().lineWidth(o.lw).strokeColor(rgb(o.c)).moveTo(o.x1, 842 - o.y1).lineTo(o.x2, 842 - o.y2).stroke().restore();
      }
      const foot = (s: string, x: number) => this.drawText({ k: "text", x, y: 30, s, size: 8, bold: false, c: COLORS.muted });
      foot(`${this.title} - ${this.sub}`.slice(0, 110), this.L); foot(`Page ${i + 1} of ${n}`, this.R - 40);
    });
    this.doc.end();
    const buf = this.doc.read() as Buffer | null;
    if (!buf) throw new Error("The PDF could not be built.");
    return buf;
  }
}
