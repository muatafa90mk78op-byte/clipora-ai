/**
 * Sends a short alert to the owner's phone through ntfy.sh, when NTFY_TOPIC is set.
 * Alerts carry no personal data: only what happened.
 */
export function createOwnerNotifier(topic: string | undefined): ((text: string) => Promise<void>) | undefined {
  if (!topic) return undefined;
  return async (text: string) => {
    const res = await fetch(`https://ntfy.sh/${topic}`, { method: 'POST', body: text, headers: { Title: 'CLIPORA AI', Tags: 'bell' }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`ntfy answered ${res.status}`);
  };
}
