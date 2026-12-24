import { it, expect } from 'vitest';
import { systemPrompt } from '../apps/api/assistant';

it('tells the site’s assistant its name, developer, free days and prices', () => {
  const p = systemPrompt({ userName: 'x', locale: 'ar', maxSourceMinutes: 300, maxUploadMb: 1024, projects: [] });
  for (const fact of ['قصريل', 'مصطفى محمد فارس أبو معمر', 'first 3 days', '$9 a month', '$25 a month', 'Google account']) expect(p).toContain(fact);
});
