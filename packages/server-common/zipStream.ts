import { PassThrough, type Readable } from 'node:stream';
import zlib from 'node:zlib';

/**
 * A streaming ZIP writer (files stored, not compressed: MP4 does not shrink). Each entry's size and CRC are written
 * after its data (data descriptor), so nothing has to be held in memory or on disk.
 */
export function zipStream(entries: AsyncIterable<{ name: string; data: Readable | Buffer }>): Readable {
  const out = new PassThrough();
  (async () => {
    const central: Buffer[] = [];
    let offset = 0;
    const write = async (b: Buffer) => {
      offset += b.length;
      if (out.destroyed) throw new Error('ZIP_STOPPED');
      if (out.write(b)) return;
      // The person may stop the download while we wait: then nothing drains any more.
      await new Promise<void>((resolve, reject) => {
        const done = () => { out.off('close', gone); resolve(); }, gone = () => { out.off('drain', done); reject(new Error('ZIP_STOPPED')); };
        out.once('drain', done); out.once('close', gone);
      });
    };
    const dos = dosTime(new Date());
    for await (const entry of entries) {
      const name = Buffer.from(entry.name, 'utf8');
      const start = offset;
      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0808, 6); // data descriptor + UTF-8 names
      local.writeUInt16LE(0, 8); local.writeUInt16LE(dos.time, 10); local.writeUInt16LE(dos.date, 12);
      local.writeUInt16LE(name.length, 26);
      await write(local); await write(name);
      let crc = 0;
      let size = 0;
      const chunks = Buffer.isBuffer(entry.data) ? [entry.data] : entry.data;
      for await (const chunk of chunks as AsyncIterable<Buffer>) {
        crc = zlib.crc32(chunk, crc);
        size += chunk.length;
        await write(chunk);
      }
      if (size >= 0xffffffff || offset >= 0xffffffff) throw new Error('ZIP_TOO_LARGE');
      const desc = Buffer.alloc(16);
      desc.writeUInt32LE(0x08074b50, 0); desc.writeUInt32LE(crc >>> 0, 4); desc.writeUInt32LE(size, 8); desc.writeUInt32LE(size, 12);
      await write(desc);
      const cd = Buffer.alloc(46);
      cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt16LE(0x0808, 8);
      cd.writeUInt16LE(0, 10); cd.writeUInt16LE(dos.time, 12); cd.writeUInt16LE(dos.date, 14);
      cd.writeUInt32LE(crc >>> 0, 16); cd.writeUInt32LE(size, 20); cd.writeUInt32LE(size, 24); cd.writeUInt16LE(name.length, 28);
      cd.writeUInt32LE(start, 42);
      central.push(cd, name);
    }
    const cdStart = offset;
    const cdBuf = Buffer.concat(central);
    await write(cdBuf);
    const end = Buffer.alloc(22);
    const count = central.length / 2;
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(count, 8); end.writeUInt16LE(count, 10);
    end.writeUInt32LE(cdBuf.length, 12); end.writeUInt32LE(cdStart, 16);
    await write(end);
    out.end();
  })().catch((e) => out.destroy(e));
  return out;
}

function dosTime(d: Date) {
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}
