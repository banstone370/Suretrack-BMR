import { Eye, RefreshCw, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';

/**
 * Opens the generated BMR PDF in an in-app preview modal without navigating
 * away from the batch filling/stage page. Uses `?inline=1` so the same
 * server route renders the report live from the latest saved batch data.
 */
export function BatchPdfPreviewButton({
  batchId,
  batchNo,
  className,
}: {
  batchId: string;
  batchNo?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [url, setUrl] = useState('');
  const urlRef = useRef('');

  const replaceUrl = useCallback((next: string) => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = next;
    setUrl(next);
  }, []);

  useEffect(
    () => () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      urlRef.current = '';
    },
    [],
  );

  const load = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const { data } = await api.get<Blob>(`/batches/${batchId}/pdf`, {
        params: { inline: 1 },
        responseType: 'blob',
      });
      replaceUrl(URL.createObjectURL(data));
    } catch {
      setError('Could not generate the BMR PDF preview.');
    } finally {
      setBusy(false);
    }
  }, [batchId, replaceUrl]);

  const openPreview = () => {
    setOpen(true);
    void load();
  };

  const close = () => {
    setOpen(false);
    setError('');
    replaceUrl('');
  };

  return (
    <>
      <button
        type="button"
        onClick={openPreview}
        className={
          className ??
          'inline-flex items-center gap-1.5 rounded-md border border-line bg-white px-4 py-2.5 text-sm font-medium hover:bg-brand-50 sm:py-2'
        }
      >
        <Eye size={14} /> Preview PDF
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3" role="dialog" aria-modal="true">
          <div className="flex h-[92vh] w-full max-w-5xl flex-col rounded-xl bg-white shadow-2xl">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2.5">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-ink">BMR PDF Preview{batchNo ? ` · ${batchNo}` : ''}</p>
                <p className="text-[11px] text-muted">
                  Reflects the latest saved batch entries. Save any pending edits before refreshing.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void load()}
                  className="inline-flex items-center gap-1 rounded-md border border-line px-2.5 py-1.5 text-xs text-slate-600 hover:bg-surface disabled:opacity-50"
                >
                  <RefreshCw size={13} className={busy ? 'animate-spin' : ''} /> Refresh
                </button>
                <button
                  type="button"
                  disabled={!url}
                  onClick={() => url && window.open(url, '_blank', 'noopener')}
                  className="rounded-md border border-line px-2.5 py-1.5 text-xs text-slate-600 hover:bg-surface disabled:opacity-50"
                >
                  Open in new tab
                </button>
                <button
                  type="button"
                  onClick={close}
                  className="rounded-md p-1.5 text-slate-500 hover:bg-surface"
                  aria-label="Close preview"
                >
                  <X size={16} />
                </button>
              </div>
            </div>
            <div className="relative flex-1 overflow-hidden rounded-b-xl bg-slate-200">
              {busy && !url && (
                <div className="flex h-full items-center justify-center text-xs text-slate-500">Generating PDF preview…</div>
              )}
              {error && (
                <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center">
                  <p className="text-xs text-rose-600">{error}</p>
                  <button
                    type="button"
                    onClick={() => void load()}
                    className="rounded-md border border-line bg-white px-2.5 py-1.5 text-xs text-slate-600 hover:bg-surface"
                  >
                    Try again
                  </button>
                </div>
              )}
              {url && !error && (
                <iframe title="BMR PDF preview" src={url} className="h-full w-full bg-slate-200" />
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
