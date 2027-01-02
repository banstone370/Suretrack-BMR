import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, ChevronRight } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { BatchProgress } from '../batch/BatchProgress';
import { BatchStatusBadge } from '../batch/BatchStatusBadge';
import { BatchPdfPreviewButton } from './BatchPdfPreviewButton';
import { useAuth } from '../../features/auth/AuthContext';
import { cn } from '../../lib/utils';
import type { BatchDetail, BatchStatus } from '../../types';

/** Timeline key → stage page slug (only stages that have a web page). */
const STAGE_ROUTES: Record<string, string> = {
  RAW_MATERIAL_QC: 'raw-material',
  MANUFACTURING: 'manufacturing',
  IN_PROCESS_QC: 'qc',
  VISUAL_INSPECTION: 'inspection',
  PACKING: 'packing',
  SEALING: 'sealing',
  STERILIZATION: 'sterilization',
  LABELLING: 'labelling',
  STERILITY_TEST: 'sterility',
  BET_TEST: 'bet',
  QA_REVIEW: 'qa',
  FINISHED_GOODS: 'finished-goods',
  DISPATCHED: 'dispatch',
};

const KEY_BY_SLUG: Record<string, string> = Object.fromEntries(
  Object.entries(STAGE_ROUTES).map(([key, slug]) => [slug, key]),
);

interface Props {
  batchId: string;
  batchNo?: string;
  productName?: string;
  status?: BatchStatus | string;
  progressPercent?: number;
  title: string;
  children: React.ReactNode;
}

export function StageShell({
  batchId,
  batchNo,
  productName,
  status,
  progressPercent = 0,
  title,
  children,
}: Props) {
  const { pathname } = useLocation();
  const queryClient = useQueryClient();
  const { hasPermission } = useAuth();
  // Read the batch the stage page already loaded (useStage caches ['batch', batchId]).
  const batch = queryClient.getQueryData<BatchDetail>(['batch', batchId]);
  const processStages = batch?.processStages ?? [];
  const hasTemplateStages = processStages.length > 0;
  const timeline = hasTemplateStages ? processStages : batch?.timeline ?? [];
  const completedCount = timeline.filter((item) => item.state === 'complete').length;
  const lastSegment = pathname.split('/').filter(Boolean).pop() ?? '';
  const currentKey = hasTemplateStages ? lastSegment : KEY_BY_SLUG[lastSegment];

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="overflow-hidden rounded-2xl border border-line bg-white shadow-sm">
        <div className="border-b border-line bg-gradient-to-r from-brand-50/80 via-white to-white px-4 py-4 sm:px-5">
          <nav
            aria-label="Breadcrumb"
            className="flex flex-wrap items-center gap-1 text-xs text-muted"
          >
            <Link
              to={`/batches/${batchId}`}
              className="inline-flex items-center gap-1 rounded px-1 py-0.5 hover:bg-brand-50 hover:text-brand-900"
            >
              <ArrowLeft size={12} /> Batch
            </Link>
            <ChevronRight size={12} className="text-line" aria-hidden="true" />
            <Link
              to={`/batches/${batchId}`}
              className="rounded px-1 py-0.5 font-medium text-brand-800 hover:bg-brand-50"
            >
              {batchNo ?? 'Overview'}
            </Link>
            <ChevronRight size={12} className="text-line" aria-hidden="true" />
            <span className="px-1 font-medium text-ink" aria-current="page">
              {title}
            </span>
          </nav>

          <div className="mt-2.5 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-brand-800">
                eBMR stage
              </p>
              <h1 className="mt-0.5 font-display text-xl font-semibold text-brand-950 sm:text-2xl">
                {title}
              </h1>
              <p className="mt-1 break-words text-sm text-muted">
                <span className="font-medium text-ink">{batchNo ?? '—'}</span>
                <span className="mx-1.5 text-line" aria-hidden="true">
                  |
                </span>
                {productName ?? '—'}
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {hasPermission('pdf:generate') && (
                <BatchPdfPreviewButton
                  batchId={batchId}
                  batchNo={batchNo ?? batch?.batchNo}
                  className="inline-flex items-center gap-1.5 rounded-md border border-line bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-brand-50"
                />
              )}
              {status && (
                <div className="flex shrink-0 items-center gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                    Status
                  </span>
                  <BatchStatusBadge status={status} />
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="px-4 py-3.5 sm:px-5">
          <BatchProgress percent={progressPercent} label="Batch progress" />
        </div>

        {timeline.length > 0 && (
          <div className="border-t border-line bg-brand-50/30 px-4 py-3 sm:px-5">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                Process stages
              </p>
              <p className="text-[11px] tabular-nums text-muted">
                {completedCount} of {timeline.length} complete
              </p>
            </div>
            <ol
              aria-label="Process stages"
              className="-mx-1 mt-2.5 flex items-center overflow-x-auto px-1 pb-1.5"
            >
              {timeline.map((item, index) => {
                const routeSlug = hasTemplateStages ? undefined : STAGE_ROUTES[item.key];
                const sectionId = hasTemplateStages
                  ? (item as { sectionId?: string }).sectionId
                  : undefined;
                const complete = item.state === 'complete';
                const isCurrent = item.state === 'current' || currentKey === item.key;
                const inner = (
                  <>
                    <span
                      className={cn(
                        'flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold transition',
                        complete &&
                          'border-accent-600 bg-accent-600 text-white',
                        !complete &&
                          isCurrent &&
                          'border-brand-800 bg-brand-900 text-white ring-4 ring-brand-800/15',
                        !complete &&
                          !isCurrent &&
                          'border-line bg-white text-muted',
                      )}
                    >
                      {complete ? <Check size={13} strokeWidth={3} /> : index + 1}
                    </span>
                    <span
                      className={cn(
                        'whitespace-nowrap text-[11px] font-medium',
                        complete && 'text-accent-700',
                        !complete && isCurrent && 'text-brand-950',
                        !complete && !isCurrent && 'text-muted',
                      )}
                    >
                      {item.label}
                    </span>
                  </>
                );
                return (
                  <li key={item.key} className="flex shrink-0 items-center">
                    {index > 0 && (
                      <span
                        aria-hidden="true"
                        className={cn(
                          'mx-1.5 h-px w-5 sm:w-7',
                          complete ? 'bg-accent-500/60' : 'bg-line',
                        )}
                      />
                    )}
                    {routeSlug || sectionId ? (
                      <Link
                        to={
                          sectionId
                            ? `/batches/${batchId}/section/${sectionId}`
                            : `/batches/${batchId}/${routeSlug}`
                        }
                        aria-current={isCurrent ? 'page' : undefined}
                        className={cn(
                          'flex items-center gap-1.5 rounded-full px-1 py-1 transition hover:bg-white',
                          isCurrent && 'bg-white shadow-sm ring-1 ring-brand-800/15',
                        )}
                      >
                        {inner}
                      </Link>
                    ) : (
                      <span className="flex items-center gap-1.5 px-1 py-1">{inner}</span>
                    )}
                  </li>
                );
              })}
            </ol>
          </div>
        )}
      </div>

      {children}
    </div>
  );
}
