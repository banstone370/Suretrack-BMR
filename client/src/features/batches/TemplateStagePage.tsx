import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Lock, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { BatchProgress } from '../../components/batch/BatchProgress';
import { StageShell } from '../../components/batch/StageShell';
import { ElectronicSignature } from '../../components/forms/ElectronicSignature';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/utils';
import type { ApiResponse, BatchDetail } from '../../types';
import { useAuth } from '../auth/AuthContext';
import { roleLabelOf, type SignRole } from './bmrSectionUtils';
import { TemplateStageForm } from './TemplateStageForm';

const LOCKED_STATUSES = new Set(['RELEASED', 'DISPATCHED', 'CANCELLED', 'ARCHIVED', 'REJECTED']);

export function TemplateStagePage() {
  const { batchId, sectionId } = useParams();
  const { user, hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const [sigOpen, setSigOpen] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const batchQuery = useQuery({
    queryKey: ['batch', batchId],
    enabled: !!batchId,
    queryFn: async () => {
      const { data } = await api.get<ApiResponse<BatchDetail>>(`/batches/${batchId}`);
      return data.data;
    },
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['batch', batchId] });
    void queryClient.invalidateQueries({ queryKey: ['batches'] });
    void queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] });
  };

  const complete = useMutation({
    mutationFn: async (body: { password: string; statement: string }) => {
      const { data } = await api.put<ApiResponse<BatchDetail>>(
        `/batches/${batchId}/template-stages/${sectionId}`,
        {
          completed: true,
          signature: { password: body.password, statement: body.statement },
        },
      );
      return data.data;
    },
    onSuccess: () => {
      setSigOpen(false);
      setErr('');
      setMsg('Section marked complete.');
      invalidate();
    },
    onError: (e: unknown) => {
      setMsg('');
      setErr(
        (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error
          ?.message ?? 'Could not complete this stage',
      );
    },
  });

  const reopen = useMutation({
    mutationFn: async (reason: string) => {
      const { data } = await api.put<ApiResponse<BatchDetail>>(
        `/batches/${batchId}/template-stages/${sectionId}`,
        { completed: false, reason },
      );
      return data.data;
    },
    onSuccess: () => {
      setErr('');
      setMsg('Section reopened for editing.');
      invalidate();
    },
    onError: (e: unknown) => {
      setMsg('');
      setErr(
        (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error
          ?.message ?? 'Could not reopen this stage',
      );
    },
  });

  if (batchQuery.isLoading) {
    return <p className="text-sm text-muted">Loading…</p>;
  }
  if (batchQuery.isError || !batchQuery.data) {
    return <p className="text-sm text-danger">Batch not found.</p>;
  }

  const b = batchQuery.data;
  const stage = (b.processStages ?? []).find((s) => s.sectionId === sectionId);
  if (!stage) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-danger">This process stage does not exist for this batch.</p>
        <Link to={`/batches/${batchId}`} className="text-xs text-accent-600 hover:underline">
          Back to batch
        </Link>
      </div>
    );
  }

  const locked = LOCKED_STATUSES.has(b.status);
  const isComplete = stage.state === 'complete';
  const isCurrentStage = stage.state === 'current';
  const stageIndex = (b.processStages ?? []).findIndex((s) => s.sectionId === sectionId);
  const allEarlierComplete = (b.processStages ?? [])
    .slice(0, Math.max(0, stageIndex))
    .every((s) => s.state === 'complete');
  const noLaterComplete = (b.processStages ?? [])
    .slice(stageIndex + 1)
    .every((s) => s.state !== 'complete');
  const canReopen = isComplete && allEarlierComplete && noLaterComplete;
  const roles: SignRole[] = (() => {
    if (Array.isArray(stage.signRoles) && stage.signRoles.length > 0) return stage.signRoles;
    const signatureMode = stage.signatureMode ?? 'BOTH';
    const ids =
      stage.requiredRoles && stage.requiredRoles.length > 0
        ? stage.requiredRoles
        : signatureMode === 'BOTH'
          ? ['DONE_BY', 'CHECKED_BY']
          : [signatureMode];
    return ids.map((id) => ({ id, label: roleLabelOf([], id) }));
  })();
  const assignedIds = new Set<string>();
  for (const role of roles) {
    const assigned =
      String(role.userId ?? '').trim() ||
      stage.roleAssignments?.[role.id] ||
      (role.id === 'DONE_BY' ? stage.doneByUserId : role.id === 'CHECKED_BY' ? stage.checkedByUserId : '');
    if (assigned) assignedIds.add(assigned);
  }
  const isAssigned = Boolean(user?.id && assignedIds.has(user.id));
  const canEdit =
    !locked && (hasPermission('batches:edit_production') || hasPermission('products:manage') || isAssigned);
  const canComplete = canEdit && isCurrentStage;
  const missingRoles = roles.filter((role) => {
    const sig =
      stage.roleSignatures?.[role.id] ??
      (role.id === 'DONE_BY' ? stage.doneBy : role.id === 'CHECKED_BY' ? stage.checkedBy : undefined);
    return !sig || !sig.name;
  });
  const signaturesReady = missingRoles.length === 0;

  return (
    <StageShell
      batchId={batchId!}
      batchNo={b.batchNo}
      productName={b.productName}
      status={b.status}
      progressPercent={b.progressPercent}
      title={stage.title}
    >
      <section className="rounded-2xl border border-line bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
              Process stage {stage.order + 1} of {b.processStages?.length ?? 1}
            </p>
            <h2 className="mt-0.5 text-base font-semibold text-brand-950">{stage.title}</h2>
            <p className="mt-1 text-xs text-muted">
              {isComplete
                ? `Completed${stage.completedAt ? ` on ${formatDate(stage.completedAt)}` : ''}${
                    stage.completedByName ? ` by ${stage.completedByName}` : ''
                  }`
                : isCurrentStage
                  ? 'Record this section’s BMR entries, then complete the stage with your electronic signature.'
                  : 'This stage is upcoming. Complete the earlier stages first; this section is read-only for now.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isComplete ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-accent-700">
                <CheckCircle2 size={13} /> Complete
              </span>
            ) : (
              <span className="rounded-full bg-brand-900 px-2.5 py-1 text-[11px] font-semibold text-white">
                {stage.state === 'current' ? 'In progress' : 'Upcoming'}
              </span>
            )}
            {!isComplete && canComplete && (
              <button
                type="button"
                onClick={() => {
                  setErr('');
                  setSigOpen(true);
                }}
                title={
                  signaturesReady
                    ? 'Complete stage'
                    : `Pending required signature(s): ${missingRoles
                        .map((r) => roleLabelOf(roles, r.id))
                        .join(', ')}. An administrator can sign pending role(s) while completing.`
                }
                className="inline-flex items-center gap-1.5 rounded-md bg-accent-600 px-3 py-2 text-xs font-semibold text-white hover:bg-accent-700"
              >
                <CheckCircle2 size={13} /> Complete stage
              </button>
            )}
            {isComplete && canEdit && canReopen && (
              <button
                type="button"
                disabled={reopen.isPending}
                onClick={() => {
                  const reason = window.prompt('Reason for reopening this completed stage');
                  if (reason?.trim()) reopen.mutate(reason.trim());
                }}
                className="inline-flex items-center gap-1.5 rounded-md border border-line bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-surface disabled:opacity-50"
              >
                <RotateCcw size={13} /> Reopen
              </button>
            )}
          </div>
        </div>
        <div className="mt-3">
          <BatchProgress percent={b.progressPercent} label="Batch progress" />
        </div>
        {locked && (
          <div className="mt-3 flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
            <Lock size={13} /> Stages are locked because the batch is {b.status.replace('_', ' ')}.
          </div>
        )}
        {msg && <p className="mt-3 text-xs text-emerald-700">{msg}</p>}
        {err && <p className="mt-3 text-xs text-rose-600">{err}</p>}
      </section>

      <TemplateStageForm key={`${b.id}:${sectionId}`} batch={b} sectionId={sectionId!} stage={stage} locked={locked} />

      <ElectronicSignature
        open={sigOpen}
        title={`Complete stage: ${stage.title}`}
        statement={`I confirm that section "${stage.title}" has been completed and its entries are accurate.`}
        confirmLabel="Sign & complete stage"
        onClose={() => setSigOpen(false)}
        onConfirm={async ({ password, statement }) => {
          await complete.mutateAsync({ password, statement });
        }}
      />
    </StageShell>
  );
}
