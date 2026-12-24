import { execFile } from 'node:child_process';
import { childEnv } from '../../packages/server-common/childEnv';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const execFileAsync = promisify(execFile);

export const MAX_DOC_BYTES = 10 * 1024 * 1024;
/** Most text looked at before trimming to 40,000 characters. */
const MAX_RAW_TEXT = 2 * 1024 * 1024;

/**
 * Plain text from a campaign's terms or source list: PDF (pdftotext), Word .docx (its document.xml), or text files.
 * The file is written to a private temp folder and read by fixed programs with no shell; nothing is executed from it.
 */
export async function extractDocText(data: Buffer, filename: string): Promise<string> {
  const ext = path.extname(filename).toLowerCase();
  const isPdf = ext === '.pdf' || data.subarray(0, 5).toString('latin1') === '%PDF-';
  const isZip = data.subarray(0, 2).toString('latin1') === 'PK';
  if (!isPdf && !(isZip && ext === '.docx') && !['.txt', '.md', '.csv', '.text', ''].includes(ext)) throw new Error('UNSUPPORTED_DOC_TYPE');
  if (!isPdf && !isZip) return tidy(data.subarray(0, MAX_RAW_TEXT).toString('utf8'));

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'doc-'));
  try {
    const file = path.join(dir, isPdf ? 'in.pdf' : 'in.docx');
    await fs.writeFile(file, data, { mode: 0o600 });
    if (isPdf) {
      const { stdout } = await execFileAsync('pdftotext', ['-enc', 'UTF-8', '-q', file, '-'], { env: childEnv(), timeout: 30_000, maxBuffer: 8 * 1024 * 1024 });
      return tidy(stdout);
    }
    const { stdout } = await execFileAsync('unzip', ['-p', file, 'word/document.xml'], { env: childEnv(), timeout: 20_000, maxBuffer: 16 * 1024 * 1024 });
    const text = stdout
      .replace(/<w:tab\/>/g, '\t')
      .replace(/<\/w:p>|<w:br\/>/g, '\n')
      .replace(/<w:hyperlink[^<>]*>/g, ' ')
      .replace(/<[^<>]+>/g, '')
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
    // Hyperlink targets live in the relationships file; include them so linked sources are found too.
    const rels = await execFileAsync('unzip', ['-p', file, 'word/_rels/document.xml.rels'], { env: childEnv(), timeout: 20_000, maxBuffer: 4 * 1024 * 1024 })
      .then((r) => [...r.stdout.matchAll(/Target="(https?:\/\/[^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, '&')).join('\n'))
      .catch(() => '');
    return tidy(`${text}\n${rels}`);
  } catch (e) {
    if (e instanceof Error && e.message === 'UNSUPPORTED_DOC_TYPE') throw e;
    throw new Error('DOC_UNREADABLE');
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

// Line by line: a pattern such as /[ \t]+\n/ over a file of nothing but spaces would freeze the server.
const tidy = (s: string) =>
  s.replace(/\r\n?/g, '\n').replace(/\u0000/g, '').split('\n').map((l) => l.trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 40_000);
