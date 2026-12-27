import { wordsOf, type CaptionCue } from './captions';
import { fold, signEvents, type MontagePlan, type Sign } from './montage';

/**
 * The professional montage (subscribers): on top of the signs and pushes, the strongest words take the whole picture
 * for a moment, key words stay lit in the captions, the colours and the voice are finished, the changes have a soft
 * sound, and a thin line shows how much is left. Nothing here says a word the speaker did not say, and there is no music.
 */

/** Air between two full-picture moments, how long one stays, and how long the speaker is seen first. */
const MOMENT_GAP = 9, MOMENT = 1.35, FIRST = 1.2, MAX_MOMENTS = 20, MOMENT_LETTERS = 18;
/** What earns the whole picture before the rest: a number, a price, the mistake, the warning, the idea. */
const WEIGHT: Partial<Record<Sign['icon'], number>> = { word: 0, money: 0, cross: 1, warning: 1, up: 2, down: 2, idea: 2, question: 2 };

export interface ProPlan extends MontagePlan { moments: Sign[] }

/** Raises the strongest signs to full-picture moments; the others stay beside the speaker. */
export function planPro(plan: MontagePlan, duration: number): ProPlan {
  const moments: Sign[] = [];
  const able = plan.signs.filter((s) => s.text && s.text.length <= MOMENT_LETTERS && s.at >= FIRST && s.at + MOMENT < duration - 0.3 && s.icon in WEIGHT);
  for (const s of [...able].sort((a, b) => WEIGHT[a.icon]! - WEIGHT[b.icon]! || a.at - b.at)) {
    if (moments.length < MAX_MOMENTS && !moments.some((m) => Math.abs(m.at - s.at) < MOMENT_GAP)) moments.push({ ...s, end: s.at + MOMENT });
  }
  moments.sort((a, b) => a.at - b.at);
  const busy = (s: Sign) => moments.some((m) => s.at < m.end + 0.2 && s.end > m.at - 0.1);
  return { pushes: plan.pushes, moments, signs: plan.signs.filter((s) => !busy(s)) };
}

/** Which words of the captions are key words: the ones that got a sign or a moment, at the time they are said. */
export function keyWords(plan: ProPlan): (cue: CaptionCue, word: number) => boolean {
  const marks = [...plan.signs, ...plan.moments].map((s) => ({ at: s.at, words: new Set(wordsOf(s.text).map(fold)) }));
  return (cue, word) => {
    const w = fold(wordsOf(cue.text)[word] ?? '');
    return !!w && marks.some((m) => m.at >= cue.start - 0.05 && m.at <= cue.end + 0.05 && m.words.has(w));
  };
}

const time = (t: number) => {
  const cs = Math.max(0, Math.round(t * 100));
  return `${Math.floor(cs / 360000)}:${String(Math.floor((cs % 360000) / 6000)).padStart(2, '0')}:${String(Math.floor((cs % 6000) / 100)).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
};
const RED = '&H2F24F0&';

/** Signs, moments and the progress line, written into the captions file so all is drawn in the same single pass. */
export function withPro(ass: string, plan: ProPlan, duration: number, w: number, h: number): string {
  const { styles, events } = signEvents(plan.signs, w, h);
  const base = Math.min(w, h), big = base * 0.23;
  const box = `m 0 0 l ${w} 0 ${w} ${h} 0 ${h}`;
  const out = [...events];
  for (const m of plan.moments) {
    const text = m.text.replace(/[\r\n]+/g, ' ').replace(/\\/g, '⧵').replace(/\{/g, '(').replace(/\}/g, ')');
    const size = Math.round(Math.min(big, (w * 0.84) / (Math.max(2, text.length) * 0.42)));
    const y = Math.round(h * (h > w ? 0.54 : 0.66)), long = Math.round(Math.min(w * 0.8, text.length * size * 0.4)), thick = Math.max(4, Math.round(base * 0.014));
    const mark = /^[^\p{L}]*\p{Script=Latin}.*\p{Script=Arabic}/u.test(text) ? '\u200f' : '';
    const at = `${time(m.at)},${time(m.end)}`;
    const ms = Math.round((m.end - m.at) * 1000);
    out.push(
      // The picture steps back, the word comes forward and keeps growing a little, and a red line draws itself under it.
      `Dialogue: 6,${at},SignShape,,0,0,0,,{\\an7\\pos(0,0)\\1c&H000000&\\1a&H68&\\fad(120,160)\\p1}${box}`,
      `Dialogue: 7,${at},ProBig,,0,0,0,,{\\an5\\pos(${Math.round(w / 2)},${y})\\fs${size}\\fscx70\\fscy70\\t(0,140,\\fscx104\\fscy104)\\t(140,${ms},\\fscx110\\fscy110)\\fad(60,140)}${mark}${text}`,
      `Dialogue: 7,${at},SignShape,,0,0,0,,{\\an5\\pos(${Math.round(w / 2)},${Math.round(y + size * 0.62)})\\1c${RED}\\fscx0\\t(90,360,\\fscx100)\\fad(0,140)\\p1}m 0 0 l ${long} 0 ${long} ${thick} 0 ${thick}`,
    );
  }
  const line = Math.max(4, Math.round(base * 0.008));
  out.push(`Dialogue: 8,${time(0)},${time(duration)},SignShape,,0,0,0,,{\\an7\\pos(0,0)\\1c${RED}\\fscx0\\t(0,${Math.round(duration * 1000)},\\fscx100)\\p1}m 0 0 l ${w} 0 ${w} ${line} 0 ${line}`);
  const style = `Style: ProBig,Lalezar,${Math.round(big)},&H00FFFFFF,&H00FFFFFF,&H00101010,&H00000000,0,0,0,0,100,100,0,0,1,${Math.max(3, Math.round(base * 0.006))},0,5,0,0,0,-1`;
  return ass.replace('\n\n[Events]', `\n${[...styles, style].join('\n')}\n\n[Events]`).trimEnd() + `\n${out.join('\n')}\n`;
}

/** A little more contrast and colour: skin stays skin. */
export const PRO_COLOUR = ',eq=contrast=1.05:saturation=1.12:gamma=1.02';

/** The voice: rumble and hiss down, soft and loud words brought together, and the loudness the apps play at. */
const VOICE = 'highpass=f=80,afftdn=nr=8:nf=-40,acompressor=threshold=-20dB:ratio=2.5:attack=8:release=160,loudnorm=I=-15:TP=-1.5:LRA=8,aresample=48000';

/** The voice alone, or the voice with the sounds file under it. */
export function proAudio(soundsPath?: string): string {
  if (!soundsPath) return VOICE;
  if (!/^[A-Za-z0-9_\/.-]+$/.test(soundsPath)) throw new Error('UNSAFE_WORKDIR_PATH');
  return `${VOICE}[vx];amovie=filename=${soundsPath}:f=wav,aresample=48000[fx];[vx][fx]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.84:level=disabled`;
}

const RATE = 24_000;
/**
 * The sounds, made here by arithmetic (no recordings, no licences): a short soft tap when a sign appears and a breath
 * of air when a word takes the picture. Mono, 16-bit, as a WAV file.
 */
export function proSounds(plan: ProPlan, duration: number): Buffer {
  const n = Math.ceil(duration * RATE);
  const wav = Buffer.alloc(44 + n * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + n * 2, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(RATE, 24); wav.writeUInt32LE(RATE * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(n * 2, 40);
  const add = (from: number, seconds: number, value: (t: number) => number) => {
    const first = Math.max(0, Math.round(from * RATE));
    for (let i = 0; i < seconds * RATE && first + i < n; i++) {
      const at = 44 + (first + i) * 2;
      wav.writeInt16LE(Math.max(-32768, Math.min(32767, wav.readInt16LE(at) + Math.round(value(i / RATE) * 32767))), at);
    }
  };
  for (const s of plan.signs) add(s.at, 0.09, (t) => 0.13 * Math.min(1, t / 0.003) * Math.exp(-t * 55) * Math.sin(2 * Math.PI * (430 * t + 900 * t * t)));
  for (const m of plan.moments) {
    let seed = 7, low = 0, slow = 0;
    // Noise through two gentle filters: air, not hiss. It rises into the word and falls away after it.
    add(m.at - 0.18, 0.5, (t) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      const white = seed / 1073741824 - 1, open = 0.05 + 0.25 * Math.exp(-(((t - 0.2) / 0.12) ** 2));
      low += open * (white - low); slow += 0.02 * (low - slow);
      return 0.3 * (low - slow) * Math.exp(-(((t - 0.2) / 0.11) ** 2)) * Math.min(1, (0.5 - t) / 0.05);
    });
    add(m.at, 0.22, (t) => 0.2 * Math.min(1, t / 0.004) * Math.exp(-t * 20) * Math.sin(2 * Math.PI * (95 * t - 90 * t * t)));
  }
  return wav;
}
