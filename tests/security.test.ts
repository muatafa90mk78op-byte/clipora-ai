import { describe, it, expect } from 'vitest';
import { validateAndResolveMediaUrl } from '../packages/shared-types/urlValidator';
import { enqueueProjectJob } from '../apps/api/jobsService';

describe('CLIPORA AI Security & Core Validation', () => {
  it('blocks internal IPs, non-HTTPS, and unsupported domains (SSRF)', async () => {
    await expect(validateAndResolveMediaUrl('http://youtube.com/watch?v=dQw4w9WgXcQ')).rejects.toThrow('HTTPS_REQUIRED');
    await expect(validateAndResolveMediaUrl('https://169.254.169.254/latest/meta-data/')).rejects.toThrow('UNSUPPORTED_PROVIDER');
    await expect(validateAndResolveMediaUrl('https://evil.com/youtube.com/watch?v=dQw4w9WgXcQ')).rejects.toThrow('UNSUPPORTED_PROVIDER');
    await expect(validateAndResolveMediaUrl('file:///etc/passwd')).rejects.toThrow('HTTPS_REQUIRED');
  });

  it('prevents cross-account project access (IDOR/BOLA)', async () => {
    const mockDb = {
      query: async () => ({
        rows: [{ id: 'proj-1', owner_user_id: 'user-owner', status: 'draft' }],
      }),
    };
    const mockQueue = { add: async () => {} };

    await expect(
      enqueueProjectJob(mockDb, mockQueue, {
        projectId: 'proj-1',
        actorUserId: 'user-attacker',
        actorRole: 'user',
        jobType: 'analyze',
        idempotencyKey: 'key-1',
      })
    ).rejects.toThrow('FORBIDDEN_RESOURCE_ACCESS');
  });
});
