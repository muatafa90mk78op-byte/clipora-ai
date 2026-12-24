/** Subtitle files (SRT and WebVTT) from timed lines. */
export interface SubtitleLine { start: number; end: number; text: string }

const stamp = (t: number, sep: string) => {
  const ms = Math.max(0, Math.round(t * 1000));
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)}${sep}${p(ms % 1000, 3)}`;
};
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

export const toSrt = (lines: SubtitleLine[]) =>
  lines.map((l, i) => `${i + 1}\r\n${stamp(l.start, ',')} --> ${stamp(l.end, ',')}\r\n${oneLine(l.text)}\r\n`).join('\r\n');

export const toVtt = (lines: SubtitleLine[]) =>
  'WEBVTT\n\n' + lines.map((l) => `${stamp(l.start, '.')} --> ${stamp(l.end, '.')}\n${oneLine(l.text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}\n`).join('\n');
