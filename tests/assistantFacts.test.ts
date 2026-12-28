import { it, expect } from 'vitest';
import { systemPrompt } from '../apps/api/assistant';

it('tells the site’s assistant its name, developer, free days and prices', () => {
  const p = systemPrompt({ userName: 'x', locale: 'ar', maxSourceMinutes: 300, maxUploadMb: 1024, projects: [] });
  for (const fact of ['Your name is Aziz (عزيز', 'نساعدك يا عزيز', 'قصريل', 'مصطفى محمد فارس أبو معمر', 'first 3 days', 'pro $14 a month', 'max $179 a month', 'Google account']) expect(p).toContain(fact);
});
