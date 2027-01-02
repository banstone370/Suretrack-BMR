import { ArrowLeft, Check, ChevronRight } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { BatchProgress } from '../../components/batch/BatchProgress';
import { BatchBmrPanel } from './BatchBmrPanel';
import { BatchStatusBadge } from '../../components/batch/BatchStatusBadge';
import { ProcessTimeline } from '../../components/batch/ProcessTimeline';
import { CustomSectionsPanel } from '../../components/batch/CustomSectionsPanel';
import { BatchPdfPreviewButton } from '../../components/batch/BatchPdfPreviewButton';
import { downloadBatchPdf } from '../audit/AuditLogsPage';
import { useAuth } from '../auth/AuthContext';
import { api } from '../../lib/api';
import { cn, formatDate } from '../../lib/utils';
import type { ApiResponse, BatchDetail } from '../../types';

const STAGE_LINKS = [
  { path: 'raw-material', label: 'Raw Material', timeline: 'RAW_MATERIAL_QC' },
  { path: 'manufacturing', label: 'Manufacturing', timeline: 'MANUFACTURING' },
  { path: 'qc', label: 'In-Process QC', timeline: 'IN_PROCESS_QC' },
  { path: 'inspection', label: 'Inspection', timeline: 'VISUAL_INSPECTION' },
  { path: 'packing', label: 'Packing', timeline: 'PACKING' },
  { path: 'sealing', label: 'Sealing', timeline: 'SEALING' },
  { path: 'sterilization', label: 'Sterilization', timeline: 'STERILIZATION' },
  { path: 'labelling', label: 'Labelling', timeline: 'LABELLING' },
  { path: 'sterility', label: 'Sterility', timeline: 'STERILITY_TEST' },
  { path: 'bet', label: 'BET', timeline: 'BET_TEST' },
  { path: 'qa', label: 'QA', timeline: 'QA_REVIEW' },
  { path: 'finished-goods', label: 'Finished Goods', timeline: 'FINISHED_GOODS' },
  { path: 'dispatch', label: 'Dispatch', timeline: 'DISPATCHED' },
  { path: 'audit', label: 'Audit', timeline: '' },
];

const CORRECTION_STAGES = [
  { slug: 'raw-material-qc', label: 'Raw Material QC' },
  { slug: 'raw-material-consumption', label: 'RM Consumption' },
  { slug: 'manufacturing', label: 'Manufacturing' },
  { slug: 'in-process-qc', label: 'In-Process QC' },
  { slug: 'visual-inspection', label: 'Visual Inspection' },
  { slug: 'packing', label: 'Packing' },
  { slug: 'sealing', label: 'Sealing' },
  { slug: 'sterilization', label: 'Sterilization' },
  { slug: 'labelling', label: 'Labelling' },
  { slug: 'sterility', label: 'Sterility' },
  { slug: 'bet', label: 'BET' },
  { slug: 'qa', label: 'QA Review' },
  { slug: 'finished-goods', label: 'Finished Goods' },
];

interface CorrectionRow {
  _id: string;
  stageLabel: string;
  stageSlug: string;
  reason: string;
  status: string;
  newRevision?: number;
  requestedBy?: { name?: string; employeeId?: string };
  createdAt: string;
}

export function BatchDetailPage() {
  const { batchId } = useParams();
  const { hasPermission, user } = useAuth();
  const queryClient = useQueryClient();
  const [pdfBusy, setPdfBusy] = useState(false);
  const [actionMsg, setActionMsg] = useState('');
  const [actionError, setActionError] = useState('');
  const [corrStage, setCorrStage] = useState('manufacturing');
  const [corrReason, setCorrReason] = useState('');

  const batch = useQuery({
    queryKey: ['batch', batchId],
    enabled: !!batchId,
    queryFn: async () => {
      const { data } = await api.get<ApiResponse<BatchDetail>>(`/batches/${batchId}`);
      return data.data;
    },
  });

  const corrections = useQuery({
    queryKey: ['corrections', batchId],
    enabled: !!batchId,
    queryFn: async () => {
      const { data } = await api.get<ApiResponse<CorrectionRow[]>>(
        `/batches/${batchId}/corrections`,
      );
      return data.data;
    },
  });

  function invalidate() {
    void queryClient.invalidateQueries({ queryKey: ['batch', batchId] });
    void queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] });
    void queryClient.invalidateQueries({ queryKey: ['batches'] });
    void queryClient.invalidateQueries({ queryKey: ['corrections', batchId] });
    void queryClient.invalidateQueries({ queryKey: ['notifications'] });
  }

  const start = useMutation({
    mutationFn: async () => {
      const { data } = await api.post<ApiResponse<BatchDetail>>(`/batches/${batchId}/start`);
      return data.data;
    },
    onSuccess: () => {
      invalidate();
      setActionMsg('Production started');
    },
  });

  const lifecycle = useMutation({
    mutationFn: async (params: {
      action: 'hold' | 'resume' | 'cancel' | 'archive';
      reason?: string;
    }) => {
      const { data } = await api.post(`/batches/${batchId}/${params.action}`, {
        reason: params.reason,
      });
      return data;
    },
    onSuccess: (_d, vars) => {
      invalidate();
      setActionMsg(`Batch ${vars.action} completed`);
      setActionError('');
    },
    onError: (err: unknown) => {
      setActionError(
        (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data
          ?.error?.message ?? 'Action failed',
      );
    },
  });

  const requestCorr = useMutation({
    mutationFn: async () => {
      await api.post(`/batches/${batchId}/corrections`, {
        stageSlug: corrStage,
        reason: corrReason,
      });
    },
    onSuccess: () => {
      setCorrReason('');
      invalidate();
      setActionMsg('Correction requested — awaiting QA/Admin approval');
    },
    onError: (err: unknown) => {
      setActionError(
        (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data
          ?.error?.message ?? 'Correction request failed',
      );
    },
  });

  const resolveCorr = useMutation({
    mutationFn: async (params: { id: string; decision: 'APPROVE' | 'REJECT' }) => {
      await api.post(`/batches/${batchId}/corrections/${params.id}/resolve`, {
        decision: params.decision,
      });
    },
    onSuccess: () => {
      invalidate();
      setActionMsg('Correction resolved');
    },
  });

  if (batch.isLoading) {
    return <p className="text-sm text-muted">Loading batch…</p>;
  }

  if (batch.isError || !batch.data) {
    return <p className="text-sm text-danger">Batch not found.</p>;
  }

  const b = batch.data;
  const snapshot = b.processParamsSnapshot as {
    sealingParams?: { temperatureC: number; sopRef: string; dwellSeconds?: number };
    sterilizationParams?: {
      temperatureC: number;
      durationHours: number;
      etoCartridgeGrams: number;
      sopRef: string;
    };
    storageCondition?: string;
  };

  const canResolve =
    hasPermission('qa:release') || user?.role === 'ADMIN';

  const processStages = b.processStages ?? [];
  const hasTemplateStages = processStages.length > 0;
  const displayTimeline = hasTemplateStages ? processStages : b.timeline;
  const timelineState = (key: string) =>
    displayTimeline.find((item) => item.key === key)?.state;
  const completedStages = displayTimeline.filter((item) => item.state === 'complete').length;
  const canHold =
    hasPermission('batch:hold') &&
    !['ON_HOLD', 'DISPATCHED', 'CANCELLED', 'ARCHIVED', 'REJECTED'].includes(b.status);
  const canResume = b.status === 'ON_HOLD' && canResolve;
  const canCancel =
    hasPermission('batch:cancel') &&
    !['DISPATCHED', 'CANCELLED', 'ARCHIVED'].includes(b.status);
  const canArchive =
    user?.role === 'ADMIN' && ['REJECTED', 'CANCELLED'].includes(b.status);
  const hasLifecycleActions = canHold || canResume || canCancel || canArchive;

  return (
    <div className="space-y-5 sm:space-y-6">
      <div className="overflow-hidden rounded-2xl border border-line bg-white shadow-sm">
        <div className="border-b border-line bg-gradient-to-r from-brand-50/80 via-white to-white px-4 py-4 sm:px-5">
          <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1 text-xs text-muted">
            <Link
              to="/batches"
              className="inline-flex items-center gap-1 rounded px-1 py-0.5 hover:bg-brand-50 hover:text-brand-900"
            >
              <ArrowLeft size={12} /> Batches
            </Link>
            <ChevronRight size={12} className="text-line" aria-hidden="true" />
            <span className="px-1 font-medium text-ink" aria-current="page">
              {b.batchNo}
            </span>
          </nav>
          <div className="mt-2.5 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-brand-800">
                Batch record
              </p>
              <h1 className="mt-0.5 font-display text-xl font-semibold break-words text-brand-950 sm:text-2xl">
                {b.batchNo}
              </h1>
              <p className="mt-1 text-sm text-muted">{b.productName}</p>
            </div>
            <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center">
              <BatchStatusBadge status={b.status} />
              {hasPermission('pdf:generate') && (
                <BatchPdfPreviewButton batchId={batchId!} batchNo={b.batchNo} />
              )}
              {hasPermission('pdf:generate') && (
                <button
                  type="button"
                  disabled={pdfBusy}
                  onClick={async () => {
                    setActionError('');
                    setPdfBusy(true);
                    try {
                      await downloadBatchPdf(batchId!, b.batchNo);
                    } catch {
                      setActionError('PDF generation failed');
                    } finally {
                      setPdfBusy(false);
                    }
                  }}
                  className="rounded-md border border-line bg-white px-4 py-2.5 text-sm font-medium hover:bg-brand-50 disabled:opacity-60 sm:py-2"
                >
                  {pdfBusy ? 'Generating…' : 'Generate BMR PDF'}
                </button>
              )}
              {b.status === 'DRAFT' && hasPermission('batches:submit_production') && (
                <button
                  type="button"
                  onClick={() => start.mutate()}
                  disabled={start.isPending}
                  className="rounded-md bg-accent-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-accent-500 disabled:opacity-60 sm:py-2"
                >
                  {start.isPending ? 'Starting…' : 'Start Production'}
                </button>
              )}
            </div>
          </div>
          {actionMsg && <p className="mt-2 text-sm text-accent-600">{actionMsg}</p>}
          {actionError && <p className="mt-2 text-sm text-danger">{actionError}</p>}
        </div>

        <div className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:gap-6 sm:px-5">
          <div className="min-w-0 flex-1">
            <BatchProgress percent={b.progressPercent} label="Batch progress" />
          </div>
          <dl className="flex shrink-0 flex-wrap gap-x-5 gap-y-1 text-xs">
            <div className="flex items-center gap-1.5">
              <dt className="text-muted">Catalogue</dt>
              <dd className="font-medium text-ink">{b.catalogueNo}</dd>
            </div>
            <div className="flex items-center gap-1.5">
              <dt className="text-muted">Size</dt>
              <dd className="font-medium text-ink">{b.size || '—'}</dd>
            </div>
            <div className="flex items-center gap-1.5">
              <dt className="text-muted">Revision</dt>
              <dd className="font-medium text-ink">R{b.currentRevision}</dd>
            </div>
          </dl>
        </div>

        {hasLifecycleActions && (
          <div className="flex flex-wrap items-center gap-2 border-t border-line bg-brand-50/30 px-4 py-3 sm:px-5">
            <span className="mr-1 text-[11px] font-semibold uppercase tracking-wide text-muted">
              Batch actions
            </span>
            {canHold && (
              <button
                type="button"
                className="rounded-md border border-warn/40 bg-amber-50 px-3 py-1.5 text-xs font-medium text-warn"
                onClick={() => {
                  const reason = window.prompt('Hold reason');
                  if (reason) lifecycle.mutate({ action: 'hold', reason });
                }}
              >
                Hold batch
              </button>
            )}
            {canResume && (
              <button
                type="button"
                className="rounded-md border border-accent-600/30 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-accent-600"
                onClick={() => lifecycle.mutate({ action: 'resume' })}
              >
                Resume from hold
              </button>
            )}
            {canCancel && (
              <button
                type="button"
                className="rounded-md border border-danger/30 bg-red-50 px-3 py-1.5 text-xs font-medium text-danger"
                onClick={() => {
                  const reason = window.prompt('Cancel reason');
                  if (reason) lifecycle.mutate({ action: 'cancel', reason });
                }}
              >
                Cancel batch
              </button>
            )}
            {canArchive && (
              <button
                type="button"
                className="rounded-md border border-line bg-white px-3 py-1.5 text-xs font-medium"
                onClick={() => lifecycle.mutate({ action: 'archive' })}
              >
                Archive
              </button>
            )}
          </div>
        )}
      </div>

      <BatchBmrPanel key={b.id} batch={b} />

      <section className="rounded-2xl border border-line bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <div>
            <h2 className="text-sm font-semibold text-brand-950">Process stages</h2>
            <p className="mt-0.5 text-xs text-muted">
              Open a stage to record or review its data. Completed stages stay available
              for reference.
            </p>
          </div>
          <p className="text-[11px] tabular-nums text-muted">
            {completedStages} of {displayTimeline.length} stages complete
          </p>
        </div>
        <div className="mt-3.5 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
          {hasTemplateStages &&
            processStages.map((stage) => {
              const complete = stage.state === 'complete';
              const current = stage.state === 'current';
              return (
                <Link
                  key={stage.sectionId}
                  to={`/batches/${batchId}/section/${stage.sectionId}`}
                  className={cn(
                    'group flex items-center gap-2.5 rounded-xl border p-2.5 transition',
                    complete &&
                      'border-accent-600/30 bg-emerald-50/60 text-brand-950 hover:border-accent-600/60 hover:bg-emerald-50',
                    current &&
                      'border-brand-900 bg-brand-900 text-white shadow-sm ring-2 ring-brand-800/20 hover:bg-brand-800',
                    !complete &&
                      !current &&
                      'border-line bg-white text-brand-950 hover:border-brand-800/30 hover:bg-brand-50/60',
                  )}
                >
                  <span
                    className={cn(
                      'flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold',
                      complete && 'border-accent-600 bg-accent-600 text-white',
                      current && 'border-white/25 bg-white/15 text-white',
                      !complete && !current && 'border-line bg-brand-50/60 text-muted',
                    )}
                  >
                    {complete ? <Check size={14} strokeWidth={3} /> : <span>{stage.order + 1}</span>}
                  </span>
                  <span className="min-w-0">
                    <span
                      className={cn(
                        'block truncate text-xs font-semibold sm:text-[13px]',
                        current ? 'text-white' : 'text-brand-950',
                      )}
                    >
                      {stage.title}
                    </span>
                    <span
                      className={cn(
                        'block text-[10px] font-medium uppercase tracking-wide',
                        complete && 'text-accent-700',
                        current && 'text-white/75',
                        !complete && !current && 'text-muted',
                      )}
                    >
                      {complete ? 'Complete' : current ? 'In progress' : 'Upcoming'}
                    </span>
                  </span>
                </Link>
              );
            })}
          {!hasTemplateStages && STAGE_LINKS.map((link) => {
            const state = link.timeline ? timelineState(link.timeline) : undefined;
            const complete = state === 'complete';
            const current = state === 'current';
            return (
              <Link
                key={link.path}
                to={`/batches/${batchId}/${link.path}`}
                className={cn(
                  'group flex items-center gap-2.5 rounded-xl border p-2.5 transition',
                  complete &&
                    'border-accent-600/30 bg-emerald-50/60 text-brand-950 hover:border-accent-600/60 hover:bg-emerald-50',
                  current &&
                    'border-brand-900 bg-brand-900 text-white shadow-sm ring-2 ring-brand-800/20 hover:bg-brand-800',
                  !complete &&
                    !current &&
                    'border-line bg-white text-brand-950 hover:border-brand-800/30 hover:bg-brand-50/60',
                )}
              >
                <span
                  className={cn(
                    'flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold',
                    complete && 'border-accent-600 bg-accent-600 text-white',
                    current && 'border-white/25 bg-white/15 text-white',
                    !complete && !current && 'border-line bg-brand-50/60 text-muted',
                  )}
                >
                  {complete ? (
                    <Check size={14} strokeWidth={3} />
                  ) : (
                    <span className="h-1.5 w-1.5 rounded-full bg-current" />
                  )}
                </span>
                <span className="min-w-0">
                  <span
                    className={cn(
                      'block truncate text-xs font-semibold sm:text-[13px]',
                      current ? 'text-white' : 'text-brand-950',
                    )}
                  >
                    {link.label}
                  </span>
                  <span
                    className={cn(
                      'block text-[10px] font-medium uppercase tracking-wide',
                      complete && 'text-accent-700',
                      current && 'text-white/75',
                      !complete && !current && 'text-muted',
                    )}
                  >
                    {link.timeline
                      ? complete
                        ? 'Complete'
                        : current
                          ? 'In progress'
                          : 'Upcoming'
                      : 'Records'}
                  </span>
                </span>
              </Link>
            );
          })}
        </div>
      </section>

      <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        <section className="rounded-2xl border border-line bg-white p-4 shadow-sm sm:p-5">
          <h2 className="text-sm font-semibold text-brand-950">Batch Information</h2>
          <dl className="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <dt className="text-xs text-muted">Catalogue No.</dt>
              <dd className="mt-1 font-medium">{b.catalogueNo}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Batch Size</dt>
              <dd className="mt-1 font-medium">{b.batchSize.toLocaleString()}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Sterility Date</dt>
              <dd className="mt-1 font-medium">
                {b.sterilityDate ? formatDate(b.sterilityDate) : '—'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Size / spec</dt>
              <dd className="mt-1 font-medium">{b.size || '—'}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Expiry</dt>
              <dd className="mt-1 font-medium">
                {b.expiryDate ? formatDate(b.expiryDate) : '—'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Revision</dt>
              <dd className="mt-1 font-medium">R{b.currentRevision}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Storage</dt>
              <dd className="mt-1 font-medium">
                {snapshot.storageCondition ?? 'Store at Room Temperature'}
              </dd>
            </div>
          </dl>

          <div className="mt-6 grid gap-3 rounded-lg bg-brand-50/70 p-4 text-sm sm:grid-cols-2">
            <div>
              <p className="text-xs text-muted">Sealing (configured)</p>
              <p className="mt-1 font-medium">
                {snapshot.sealingParams?.temperatureC ?? 200}°C ·{' '}
                {snapshot.sealingParams?.dwellSeconds ?? 3} sec ·{' '}
                {snapshot.sealingParams?.sopRef ?? 'SOP/MF/011'}
              </p>
            </div>
            <div>
              <p className="text-xs text-muted">ETO Sterilization (configured)</p>
              <p className="mt-1 font-medium">
                {snapshot.sterilizationParams?.temperatureC ?? 55}°C ·{' '}
                {snapshot.sterilizationParams?.durationHours ?? 4}h ·{' '}
                {snapshot.sterilizationParams?.etoCartridgeGrams ?? 40}g ·{' '}
                {snapshot.sterilizationParams?.sopRef ?? 'SOP/MF/008'}
              </p>
            </div>
          </div>
        </section>

        <section className="rounded-2xl border border-line bg-white p-4 shadow-sm sm:p-5">
          <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
            <h2 className="text-sm font-semibold text-brand-950">Process Timeline</h2>
            <p className="text-[11px] tabular-nums text-muted">
              {completedStages} of {displayTimeline.length} complete
            </p>
          </div>
          <ProcessTimeline items={displayTimeline} />
        </section>
      </div>

      <CustomSectionsPanel
        batchId={batchId!}
        processParamsSnapshot={b.processParamsSnapshot}
        stages={b.stages}
        canEdit={hasPermission('batches:edit_production')}
      />

      <section className="space-y-4 rounded-2xl border border-line bg-white p-4 shadow-sm sm:p-5">
        <h2 className="text-sm font-semibold text-brand-950">Corrections / Unlock</h2>
        <p className="text-sm text-muted">
          Locked stages cannot be edited until QA or Admin approves a correction request. Approval
          unlocks the stage and bumps the batch revision.
        </p>

        {hasPermission('batch:request_correction') && (
          <div className="grid gap-3 sm:grid-cols-[1fr_2fr_auto]">
            <select
              value={corrStage}
              onChange={(e) => setCorrStage(e.target.value)}
              className="rounded-md border border-line px-3 py-2 text-sm"
            >
              {CORRECTION_STAGES.map((s) => (
                <option key={s.slug} value={s.slug}>
                  {s.label}
                </option>
              ))}
            </select>
            <input
              value={corrReason}
              onChange={(e) => setCorrReason(e.target.value)}
              placeholder="Reason for unlock / correction"
              className="rounded-md border border-line px-3 py-2 text-sm"
            />
            <button
              type="button"
              disabled={!corrReason.trim() || requestCorr.isPending}
              onClick={() => requestCorr.mutate()}
              className="rounded-md bg-brand-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
            >
              Request
            </button>
          </div>
        )}

        <div className="table-scroll">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-brand-50 text-xs uppercase text-muted">
              <tr>
                <th className="px-3 py-2">Stage</th>
                <th className="px-3 py-2">Reason</th>
                <th className="px-3 py-2">By</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Actions</th>
              </tr>
            </thead>
            <tbody>
              {(corrections.data ?? []).map((c) => (
                <tr key={c._id} className="border-t border-line/70">
                  <td className="px-3 py-2 font-medium">{c.stageLabel}</td>
                  <td className="px-3 py-2">{c.reason}</td>
                  <td className="px-3 py-2 text-muted">
                    {c.requestedBy?.name ?? '—'}
                  </td>
                  <td className="px-3 py-2">
                    {c.status}
                    {c.newRevision ? ` · R${c.newRevision}` : ''}
                  </td>
                  <td className="px-3 py-2">
                    {c.status === 'PENDING' && canResolve && (
                      <div className="flex gap-2">
                        <button
                          type="button"
                          className="text-xs text-accent-600 hover:underline"
                          onClick={() =>
                            resolveCorr.mutate({ id: c._id, decision: 'APPROVE' })
                          }
                        >
                          Approve unlock
                        </button>
                        <button
                          type="button"
                          className="text-xs text-danger hover:underline"
                          onClick={() =>
                            resolveCorr.mutate({ id: c._id, decision: 'REJECT' })
                          }
                        >
                          Reject
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {corrections.isSuccess && (corrections.data?.length ?? 0) === 0 && (
                <tr>
                  <td colSpan={5} className="px-3 py-6 text-center text-muted">
                    No correction requests yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
