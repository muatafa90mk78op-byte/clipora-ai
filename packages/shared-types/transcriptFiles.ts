import type { SubtitleLine } from './subtitles';

/** A transcript as text, paragraphs, subtitle lines or a Word file. */
export interface SpokenLine { start: number; end: number; text: string }

export const clock = (t: number) => {
  const s = Math.max(0, Math.floor(t)), h = Math.floor(s / 3600), p = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}` : `${p(Math.floor(s / 60))}:${p(s % 60)}`;
};

/** Joins lines into readable paragraphs: a new one after a real pause, or at a sentence end once it is long enough. */
export function paragraphs(lines: SpokenLine[]): SpokenLine[] {
  const out: SpokenLine[] = [];
  for (const l of lines) {
    const text = l.text.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const p = out[out.length - 1];
    const full = p && ((p.text.length > 120 && l.start - p.end > 1.5) || (p.text.length > 350 && /[.!?؟。…]["»”]?$/.test(p.text)) || p.text.length > 700);
    if (!p || full) out.push({ start: l.start, end: l.end, text });
    else { p.text += ` ${text}`; p.end = l.end; }
  }
  return out;
}

/** Lines short enough to read on screen; a long one is shared out over its own time. */
export function subtitleLines(lines: SpokenLine[], max = 84): SubtitleLine[] {
  return lines.flatMap((l) => {
    const text = l.text.replace(/\s+/g, ' ').trim();
    if (!text) return [];
    const parts: string[] = [];
    for (const w of text.split(' ')) {
      const p = parts[parts.length - 1];
      if (p !== undefined && p.length + w.length + 1 <= max) parts[parts.length - 1] = `${p} ${w}`; else parts.push(w);
    }
    let at = l.start;
    return parts.map((p) => { const start = at; at += ((l.end - l.start) * p.length) / parts.reduce((n, x) => n + x.length, 0); return { start, end: at, text: p }; });
  });
}

const xml = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The files inside a Word document: a title, then the paragraphs (right to left where the language is). */
export function docxParts(title: string, body: { time?: string; text: string }[], rtl: boolean): { name: string; data: Buffer }[] {
  const run = (text: string, props = '') => `<w:r><w:rPr>${rtl ? '<w:rtl/>' : ''}${props}</w:rPr><w:t xml:space="preserve">${xml(text)}</w:t></w:r>`;
  const para = (inner: string, after = 160) => `<w:p><w:pPr>${rtl ? '<w:bidi/>' : ''}<w:spacing w:after="${after}" w:line="320" w:lineRule="auto"/></w:pPr>${inner}</w:p>`;
  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>` +
    para(run(title, '<w:b/><w:bCs/><w:sz w:val="36"/><w:szCs w:val="36"/>'), 320) +
    body.map((p) => para((p.time ? run(`${p.time}  `, '<w:color w:val="777777"/><w:sz w:val="20"/><w:szCs w:val="20"/>') : '') + run(p.text, '<w:sz w:val="24"/><w:szCs w:val="24"/>'))).join('') +
    `<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1200" w:right="1200" w:bottom="1200" w:left="1200" w:header="600" w:footer="600" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const file = (name: string, data: string) => ({ name, data: Buffer.from(data, 'utf8') });
  return [
    file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
    file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
    file('word/document.xml', doc),
  ];
}
