import type { Readable } from 'node:stream';

/** Enough of a file to tell what it is. */
const HEAD = 16;

/** True when the first bytes belong to a video or sound file. The type a browser announces proves nothing: anyone can write it. */
export function looksLikeMedia(head: Buffer): boolean {
  if (head.length < 12) return false;
  const text = (from: number, to: number) => head.toString('latin1', from, to);
  if (['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip', 'pnot'].includes(text(4, 8))) return true; // MP4, MOV, M4A, 3GP
  if (text(0, 4) === 'RIFF') return ['AVI ', 'WAVE'].includes(text(8, 12));
  if (['OggS', 'fLaC'].includes(text(0, 4)) || text(0, 3) === 'ID3') return true;
  const first = head.readUInt32BE(0);
  if (first === 0x1a45dfa3) return true; // WEBM, MKV
  if (first === 0x000001ba || first === 0x000001b3) return true; // MPEG
  if (head[0] === 0x47 || head[4] === 0x47) return true; // MPEG transport stream
  return head[0] === 0xff && (head[1] & 0xe0) === 0xe0; // MP3 or AAC without a tag
}

/** Reads the first bytes and puts them back, so the whole file can still be sent on. Fails if the connection breaks first. */
export function peek(stream: Readable): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const done = (end: () => void) => {
      stream.off('readable', look).off('end', ended).off('error', broken).off('close', broken);
      end();
    };
    const broken = (e?: Error) => done(() => reject(e ?? new Error('UPLOAD_BROKEN')));
    const ended = () => done(() => resolve(Buffer.alloc(0)));
    const look = () => {
      const head = stream.read(HEAD) as Buffer | null; // null until that much arrived; whatever is left when the file is shorter
      if (!head) return;
      done(() => { stream.unshift(head); resolve(head); });
    };
    stream.on('readable', look).on('end', ended).on('error', broken).on('close', broken);
  });
}
