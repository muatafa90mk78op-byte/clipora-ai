import { describe, it, expect } from 'vitest';
import { buffer } from 'node:stream/consumers';
import { basicDiscovery, durationsIn, extractLinks, forbiddenIn, hashtagsIn, mentionsIn, mergeDiscovery } from '../packages/shared-types/campaignDiscovery';
import { extractDocText } from '../apps/api/docText';
import { zipStream } from '../packages/server-common/zipStream';

describe('campaign discovery from terms', () => {
  it('finds video and channel links, without repeats or unrelated sites', () => {
    const text = 'Sources: https://www.youtube.com/@AliHamed, youtu.be/AAAAAAAAAAA. Also https://www.youtube.com/@AliHamed again\n' +
      'Drive: https://drive.google.com/file/x — and instagram.com/reel/XYZ123)';
    expect(extractLinks(text)).toEqual(['https://www.youtube.com/@AliHamed', 'https://youtu.be/AAAAAAAAAAA', 'https://instagram.com/reel/XYZ123']);
  });

  it('reads clip length in Arabic and English, with Arabic digits too', () => {
    expect(durationsIn('المقطع من ٣٠ إلى ٥٠ ثانية')).toEqual({ min: 30, max: 50 });
    expect(durationsIn('Clips must be 20-60 seconds long')).toEqual({ min: 20, max: 60 });
    expect(durationsIn('minimum 15 sec, maximum 45 sec')).toEqual({ min: 15, max: 45 });
    expect(durationsIn('لا يقل عن 25 ثانية')).toEqual({ min: 25, max: null });
    expect(durationsIn('no length rule')).toEqual({ min: null, max: null });
  });

  it('takes hashtags and accounts word for word, not e-mail addresses', () => {
    expect(hashtagsIn('استخدم #علي_الحامد و #Podcast و #علي_الحامد')).toEqual(['#علي_الحامد', '#Podcast']);
    expect(mentionsIn('Tag @ali_official. Contact me@mail.com')).toEqual(['@ali_official']);
  });

  it('keeps only the assistant hashtags and accounts that really appear in the terms', () => {
    const terms = 'Tag @ali_official on every post, on TikTok tag @ali_tiktok. Use #AliHamed #Clips. 30-50 seconds.';
    const merged = mergeDiscovery(terms, basicDiscovery(terms), {
      mainTag: 'ali_official', platformTags: { tiktok: '@ali_tiktok', instagram: '@made_up' },
      hashtags: ['#alihamed', '#Invented'], forbiddenWords: ['politics', ''], minDuration: 30, maxDuration: 50, notes: ['Post clips only'],
    });
    expect(merged.mainTag).toBe('@ali_official');
    expect(merged.platformTags).toEqual({ tiktok: '@ali_tiktok' });
    expect(merged.hashtags).toBe('#AliHamed'); // as written in the terms
    expect(merged.forbiddenWords).toEqual(['politics']);
    expect([merged.minDuration, merged.maxDuration]).toEqual([30, 50]);
  });

  it('falls back to what is written when the assistant gives nothing usable', () => {
    const terms = 'Use #A #B and tag @acc. Clips 20-40 seconds.';
    const merged = mergeDiscovery(terms, basicDiscovery(terms), { hashtags: ['#zzz'], minDuration: 90, maxDuration: 20 });
    expect(merged.hashtags).toBe('#A #B');
    expect(merged.mainTag).toBe('@acc');
    expect([merged.minDuration, merged.maxDuration]).toEqual([20, 40]);
  });
});

describe('reading terms files', () => {
  it('reads a PDF', async () => {
    const pdf = Buffer.from(
      '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n' +
      '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 100]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n' +
      '4 0 obj<</Length 60>>stream\nBT /F1 12 Tf 10 50 Td (Clip 30-50 seconds youtu.be/EEEEEEEEEEE) Tj ET\nendstream endobj\n' +
      '5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n'
    );
    const text = await extractDocText(pdf, 'terms.pdf');
    expect(text).toContain('Clip 30-50 seconds');
    expect(extractLinks(text)).toEqual(['https://youtu.be/EEEEEEEEEEE']);
  });

  it('reads a Word file, including its hyperlink targets', async () => {
    async function* entries() {
      yield { name: 'word/document.xml', data: Buffer.from('<w:document><w:body><w:p><w:r><w:t>شروط الحملة &amp; القواعد</w:t></w:r></w:p><w:p><w:r><w:t>سطر تاني</w:t></w:r></w:p></w:body></w:document>') };
      yield { name: 'word/_rels/document.xml.rels', data: Buffer.from('<Relationships><Relationship Id="r1" Target="https://www.youtube.com/@alihamed" TargetMode="External"/></Relationships>') };
    }
    const docx = await buffer(zipStream(entries()));
    const text = await extractDocText(docx, 'terms.docx');
    expect(text).toContain('شروط الحملة & القواعد\nسطر تاني');
    expect(extractLinks(text)).toEqual(['https://www.youtube.com/@alihamed']);
  });

  it('refuses other file types', async () => {
    await expect(extractDocText(Buffer.from('MZ'), 'x.exe')).rejects.toThrow('UNSUPPORTED_DOC_TYPE');
  });
});

describe('forbiddenIn', () => {
  it('reads the listed words only', () => {
    expect(forbiddenIn('الطول 20-45 ثانية\nالكلمات الممنوعة: مجاني، ربح سريع\nشكراً')).toEqual(['مجاني', 'ربح سريع']);
    expect(forbiddenIn('Banned words: free, "easy money".')).toEqual(['free', 'easy money']);
    expect(forbiddenIn('ممنوع أي كلام عن السياسة')).toEqual([]);
  });
});
