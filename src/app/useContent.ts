import { useCallback, useEffect, useState } from 'react';
import { hasContent, loadContent, onContentLoaded, type ContentName } from '../content/files';

export type ContentStatus = 'loading' | 'ready' | 'failed';

// Starts loading a content file and re-renders once it is available. A failed request (offline,
// a missing file, broken JSON) reports 'failed'; `retry` starts a new request (files.ts drops the
// failed one, and a request still in flight is shared, not repeated).
export function useContent(name: ContentName) {
  const [status, setStatus] = useState<ContentStatus>(() =>
    hasContent(name) ? 'ready' : 'loading',
  );
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (status !== 'loading') return;
    let live = true;
    const off = onContentLoaded((loaded) => loaded === name && setStatus('ready'));
    loadContent(name).then(
      () => live && setStatus('ready'),
      () => live && !hasContent(name) && setStatus('failed'),
    );
    return () => {
      live = false;
      off();
    };
  }, [name, status, attempt]);
  const retry = useCallback(() => {
    setStatus('loading');
    setAttempt((n) => n + 1);
  }, []);
  return { status, retry };
}
