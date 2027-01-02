import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Boxes,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Eye,
  FileText,
  GripVertical,
  History,
  Layers,
  LayoutGrid,
  Loader2,
  PanelLeft,
  PanelRight,
  Plus,
  Rocket,
  Save,
  Search,
  Send,
  Settings2,
  Trash2,
  Undo2,
  Redo2,
  Upload,
  Users,
  X,
  XCircle,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../../lib/api';
import { cn, formatDate } from '../../lib/utils';
import { useAuth } from '../auth/AuthContext';
import { AssignProductsModal } from './AssignProductsModal';
import { DocumentCanvas, type DropTarget } from './Canvas';
import {
  ELEMENT_LIBRARY,
  STATUS_STYLES,
  createElement,
  uid,
  type LibraryItem,
} from './definitions';
import {
  appendElementsToSection,
  applyDrop,
  cloneSectionWithNewIds,
  cloneWithNewIds,
  duplicateElementInDoc,
  findElementInDoc,
  findSectionOfElement,
  moveElementOrder,
  newSection,
  removeElementFromDoc,
  updateElementInDoc,
  type DropPayload,
} from './docOps';
import { PropertiesPanel, type BuilderSelection, type TemplateMeta } from './PropertiesPanel';
import { buildSampleContext } from './resolve';
import type {
  BmrActivityRow,
  BmrAsset,
  BmrContentBlock,
  BmrDocument,
  BmrElement,
  BmrSection,
  BmrTemplateDetail,
  BmrVersionSummary,
} from './types';

const LS_KEY = 'suretech_bmr_builder_ui';

function errMsg(err: unknown): string {
  const e = err as { response?: { data?: { error?: { message?: string } } }; message?: string };
  return e?.response?.data?.error?.message ?? e?.message ?? 'Request failed';
}

function makeMeta(d: BmrTemplateDetail): TemplateMeta {
  return {
    name: d.name ?? '',
    description: d.description ?? '',
    docId: d.docId ?? '',
    issueNo: d.issueNo ?? '01',
    effectiveDate: d.effectiveDate ?? '',
  };
}

export function TemplateBuilderPage() {
  const { id } = useParams<{ id: string }>();
  const { hasPermission } = useAuth();
  const canManage = hasPermission('products:manage');
  const canApprove = canManage || hasPermission('qa:review');
  const queryClient = useQueryClient();

  const detailQuery = useQuery({
    queryKey: ['bmr-template', id],
    enabled: Boolean(id),
    queryFn: async () => {
      const { data } = await api.get<{ data: BmrTemplateDetail }>(`/bmr-templates/${id}`);
      return data.data;
    },
  });

  const [detail, setDetail] = useState<BmrTemplateDetail | null>(null);
  const [doc, setDoc] = useState<BmrDocument | null>(null);
  const [meta, setMeta] = useState<TemplateMeta>({ name: '', description: '', docId: '', issueNo: '01', effectiveDate: '' });
  const [past, setPast] = useState<Array<{ doc: BmrDocument; meta: TemplateMeta }>>([]);
  const [future, setFuture] = useState<Array<{ doc: BmrDocument; meta: TemplateMeta }>>([]);
  const savedRef = useRef('');
  const loadedIdRef = useRef('');
  const [selection, setSelection] = useState<BuilderSelection>({ kind: 'doc' });
  const [zoom, setZoom] = useState<number>(() => {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (typeof parsed.zoom === 'number' && parsed.zoom >= 0.4 && parsed.zoom <= 1.6) return parsed.zoom;
      }
    } catch {
      /* ignore */
    }
    return 0.72;
  });
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [leftTab, setLeftTab] = useState<'elements' | 'sections' | 'blocks'>('elements');
  const [search, setSearch] = useState('');
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [sheetBusy, setSheetBusy] = useState(false);
  const [previewUrl, setPreviewUrl] = useState('');
  const [assignOpen, setAssignOpen] = useState(false);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  const [activityKey, setActivityKey] = useState(0);
  const [modal, setModal] = useState<'approve' | 'reject' | 'publish' | null>(null);
  const [blockName, setBlockName] = useState('');
  const [blockKind, setBlockKind] = useState<'SECTION' | 'ELEMENT'>('SECTION');
  const [actionBusy, setActionBusy] = useState(false);

  const notify = useCallback((type: 'ok' | 'err', text: string) => {
    setToast({ type, text });
    window.setTimeout(() => {
      setToast((cur) => (cur && cur.text === text ? null : cur));
    }, 4500);
  }, []);

  const applyDetail = useCallback((d: BmrTemplateDetail) => {
    setDetail(d);
    setDoc(d.document);
    const m = makeMeta(d);
    setMeta(m);
    savedRef.current = JSON.stringify({ doc: d.document, meta: m });
    setPast([]);
    setFuture([]);
    queryClient.setQueryData(['bmr-template', d.id], d);
  }, [queryClient]);

  useEffect(() => {
    const data = detailQuery.data;
    if (data && loadedIdRef.current !== data.id) {
      loadedIdRef.current = data.id;
      applyDetail(data);
      setSelection({ kind: 'doc' });
    }
  }, [detailQuery.data, applyDetail]);

  useEffect(() => {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify({ zoom }));
    } catch {
      /* ignore */
    }
  }, [zoom]);

  useEffect(() => {
    if (!toast) return;
    // Auto dismissal is scheduled in notify; no cleanup needed.
  }, [toast]);

  const blocksQuery = useQuery({
    queryKey: ['bmr-blocks'],
    queryFn: async () => {
      const { data } = await api.get<{ data: BmrContentBlock[] }>('/bmr-templates/blocks');
      return data.data ?? [];
    },
  });

  const activityQuery = useQuery({
    queryKey: ['bmr-activity', id, activityKey],
    enabled: activityOpen && Boolean(id),
    queryFn: async () => {
      const { data } = await api.get<{ data: BmrActivityRow[] }>(`/bmr-templates/${id}/activity`);
      return data.data ?? [];
    },
  });

  const dirty = useMemo(() => {
    if (!doc) return false;
    return JSON.stringify({ doc, meta }) !== savedRef.current;
  }, [doc, meta]);

  const readOnly = !canManage || detail?.status === 'ARCHIVED';

  const selectedElement: BmrElement | null = useMemo(() => {
    if (!doc || selection.kind !== 'element') return null;
    return findElementInDoc(doc, selection.id);
  }, [doc, selection]);

  const selectedSection: BmrSection | null = useMemo(() => {
    if (!doc) return null;
    if (selection.kind === 'section') return doc.sections.find((s) => s.id === selection.id) ?? null;
    if (selection.kind === 'element') {
      for (const s of doc.sections) {
        if (findSectionOfElement(s.elements, selection.id)) return s;
      }
    }
    return null;
  }, [doc, selection]);

  const effectiveSelection: BuilderSelection = useMemo(() => {
    if (selection.kind === 'element' && selectedElement) return selection;
    if (selection.kind === 'section' && selectedSection) return selection;
    return { kind: 'doc' };
  }, [selection, selectedElement, selectedSection]);

  const ctx = useMemo(() => {
    const base = buildSampleContext(meta.name || 'BMR Template');
    base.template = {
      ...base.template,
      name: meta.name || base.template.name,
      docId: meta.docId || '',
      issueNo: meta.issueNo || '',
      revisionNo: detail?.revisionNo ?? 1,
      effectiveDate: meta.effectiveDate ? formatDate(meta.effectiveDate) : base.template.effectiveDate,
    };
    return base;
  }, [meta.name, meta.docId, meta.issueNo, meta.effectiveDate, detail?.revisionNo]);

  // ---- history-aware commits -------------------------------------------------

  const pushHistory = useCallback(() => {
    if (!doc) return;
    setPast((p) => [...p.slice(-59), { doc, meta }]);
    setFuture([]);
  }, [doc, meta]);

  const commitDoc = useCallback(
    (next: BmrDocument | null) => {
      if (!next || !doc) return;
      if (next === doc) return;
      pushHistory();
      setDoc(next);
    },
    [doc, pushHistory],
  );

  const handleMetaChange = useCallback(
    (patch: Partial<TemplateMeta>) => {
      pushHistory();
      setMeta((m) => ({ ...m, ...patch }));
    },
    [pushHistory],
  );

  const undo = useCallback(() => {
    if (!doc || past.length === 0) return;
    const prev = past[past.length - 1];
    setPast(past.slice(0, -1));
    setFuture((f) => [{ doc, meta }, ...f].slice(0, 60));
    setDoc(prev.doc);
    setMeta(prev.meta);
  }, [doc, meta, past]);

  const redo = useCallback(() => {
    if (!doc || future.length === 0) return;
    const next = future[0];
    setFuture(future.slice(1));
    setPast((p) => [...p.slice(-59), { doc, meta }]);
    setDoc(next.doc);
    setMeta(next.meta);
  }, [doc, meta, future]);

  // ---- element / section handlers -------------------------------------------

  const handleElementChange = useCallback(
    (next: BmrElement) => {
      if (!doc) return;
      const clone = JSON.parse(JSON.stringify(doc)) as BmrDocument;
      if (!updateElementInDoc(clone, next.id, (el) => Object.assign(el, next))) return;
      commitDoc(clone);
    },
    [doc, commitDoc],
  );

  const handleSectionChange = useCallback(
    (next: BmrSection) => {
      if (!doc) return;
      const clone = JSON.parse(JSON.stringify(doc)) as BmrDocument;
      const idx = clone.sections.findIndex((s) => s.id === next.id);
      if (idx < 0) return;
      clone.sections[idx] = next;
      commitDoc(clone);
    },
    [doc, commitDoc],
  );

  const handleCanvasDrop = useCallback(
    (payload: DropPayload, target: DropTarget) => {
      if (!doc || readOnly) return;
      const result = applyDrop(doc, payload, target);
      if (result.doc === doc) return;
      commitDoc(result.doc);
      const newId = payload.kind === 'move' ? payload.id : result.newId;
      if (newId) setSelection({ kind: 'element', id: newId });
    },
    [doc, readOnly, commitDoc],
  );

  const addElementAtSelection = useCallback(
    (type: string, preset?: Record<string, any>) => {
      if (!doc || readOnly) return;
      const clone = JSON.parse(JSON.stringify(doc)) as BmrDocument;
      if (clone.sections.length === 0) clone.sections.push(newSection(0));
      const sectionId =
        effectiveSelection.kind === 'section'
          ? effectiveSelection.id
          : selectedSection?.id ?? clone.sections[0].id;
      const section = clone.sections.find((s) => s.id === sectionId) ?? clone.sections[0];
      const el = createElement(type, preset) as BmrElement;
      section.elements.push(el);
      commitDoc(clone);
      setSelection({ kind: 'element', id: el.id });
      setLeftOpen(window.innerWidth >= 1024 ? leftOpen : false);
    },
    [doc, readOnly, effectiveSelection, selectedSection, commitDoc, leftOpen],
  );

  const handleMoveOrder = useCallback(
    (elId: string, dir: -1 | 1) => {
      if (!doc) return;
      commitDoc(moveElementOrder(doc, elId, dir));
    },
    [doc, commitDoc],
  );

  const handleDuplicate = useCallback(
    (elId: string) => {
      if (!doc) return;
      const res = duplicateElementInDoc(doc, elId);
      if (!res) return;
      commitDoc(res.doc);
      setSelection({ kind: 'element', id: res.newId });
    },
    [doc, commitDoc],
  );

  const handleDelete = useCallback(
    (elId: string) => {
      if (!doc) return;
      const clone = JSON.parse(JSON.stringify(doc)) as BmrDocument;
      if (!removeElementFromDoc(clone, elId)) return;
      commitDoc(clone);
      setSelection((sel) => (sel.kind === 'element' && sel.id === elId ? { kind: 'doc' } : sel));
    },
    [doc, commitDoc],
  );

  const addSection = () => {
    if (!doc || readOnly) return;
    const clone = JSON.parse(JSON.stringify(doc)) as BmrDocument;
    const sec = newSection(clone.sections.length);
    clone.sections.push(sec);
    commitDoc(clone);
    setSelection({ kind: 'section', id: sec.id });
    setLeftTab('sections');
  };

  const duplicateSection = (sectionId: string) => {
    if (!doc || readOnly) return;
    const clone = JSON.parse(JSON.stringify(doc)) as BmrDocument;
    const idx = clone.sections.findIndex((s) => s.id === sectionId);
    if (idx < 0) return;
    const copy = cloneSectionWithNewIds(clone.sections[idx] as unknown as Record<string, any>);
    clone.sections.splice(idx + 1, 0, copy);
    commitDoc(clone);
    setSelection({ kind: 'section', id: copy.id });
  };

  const deleteSection = (sectionId: string) => {
    if (!doc || readOnly) return;
    const sec = doc.sections.find((s) => s.id === sectionId);
    if (!sec) return;
    if (!window.confirm(`Delete section “${sec.title || sec.key}” and all its elements? You can undo with Ctrl+Z before saving.`)) return;
    const clone = JSON.parse(JSON.stringify(doc)) as BmrDocument;
    clone.sections = clone.sections.filter((s) => s.id !== sectionId);
    commitDoc(clone);
    setSelection((sel) => (sel.kind === 'section' && sel.id === sectionId ? { kind: 'doc' } : sel));
  };

  const moveSection = (sectionId: string, dir: -1 | 1) => {
    if (!doc || readOnly) return;
    const clone = JSON.parse(JSON.stringify(doc)) as BmrDocument;
    const idx = clone.sections.findIndex((s) => s.id === sectionId);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= clone.sections.length) return;
    [clone.sections[idx], clone.sections[target]] = [clone.sections[target], clone.sections[idx]];
    commitDoc(clone);
  };

  const toggleSectionHidden = (sectionId: string) => {
    if (!doc || readOnly) return;
    const clone = JSON.parse(JSON.stringify(doc)) as BmrDocument;
    const s = clone.sections.find((x) => x.id === sectionId);
    if (!s) return;
    s.hidden = !s.hidden;
    commitDoc(clone);
  };

  // ---- blocks ----------------------------------------------------------------

  const insertBlock = (block: BmrContentBlock) => {
    if (!doc || readOnly) return;
    if (block.kind === 'SECTION') {
      const clone = JSON.parse(JSON.stringify(doc)) as BmrDocument;
      const sec = cloneSectionWithNewIds(block.content);
      sec.title = String(block.content?.title ?? block.name);
      sec.key = String(block.content?.key ?? `BLOCK_${block.id.slice(-4)}`);
      clone.sections.push(sec);
      commitDoc(clone);
      setSelection({ kind: 'section', id: sec.id });
      return;
    }
    const rawEls: BmrElement[] = Array.isArray(block.content?.elements) ? (block.content.elements as BmrElement[]) : [];
    if (rawEls.length === 0) return;
    const cloned = rawEls.map((e) => cloneWithNewIds(e));
    let base = doc;
    let targetSectionId = selectedSection?.id ?? doc.sections[0]?.id;
    if (!targetSectionId) {
      const clone = JSON.parse(JSON.stringify(doc)) as BmrDocument;
      const sec = newSection(0);
      clone.sections.push(sec);
      base = clone;
      targetSectionId = sec.id;
    }
    const next = appendElementsToSection(base, targetSectionId, cloned);
    commitDoc(next);
    setSelection({ kind: 'element', id: cloned[0].id });
  };

  const saveBlock = async () => {
    if (!doc || readOnly) return;
    const name = blockName.trim();
    if (!name) {
      notify('err', 'Enter a name for the reusable block');
      return;
    }
    let content: Record<string, any> | null = null;
    if (blockKind === 'SECTION') {
      if (!selectedSection) {
        notify('err', 'Select a section in the canvas or Sections tab first');
        return;
      }
      content = selectedSection as unknown as Record<string, any>;
    } else {
      const el = selectedElement ?? (effectiveSelection.kind === 'element' ? findElementInDoc(doc, effectiveSelection.id) : null);
      if (!el) {
        notify('err', 'Select an element on the canvas first');
        return;
      }
      content = { elements: [el] };
    }
    setActionBusy(true);
    try {
      await api.post('/bmr-templates/blocks', { name, kind: blockKind, content });
      setBlockName('');
      await queryClient.invalidateQueries({ queryKey: ['bmr-blocks'] });
      notify('ok', `Saved reusable ${blockKind.toLowerCase()} block “${name}”`);
    } catch (err) {
      notify('err', errMsg(err));
    } finally {
      setActionBusy(false);
    }
  };

  const deleteBlock = async (block: BmrContentBlock) => {
    if (!window.confirm(`Delete reusable block “${block.name}”?`)) return;
    try {
      await api.delete(`/bmr-templates/blocks/${block.id}`);
      await queryClient.invalidateQueries({ queryKey: ['bmr-blocks'] });
      notify('ok', 'Block deleted');
    } catch (err) {
      notify('err', errMsg(err));
    }
  };

  // ---- asset upload ----------------------------------------------------------

  const uploadImage = useCallback(async (file: File): Promise<string> => {
    const fd = new FormData();
    fd.append('file', file);
    try {
      const { data } = await api.post<{ data: BmrAsset }>('/bmr-templates/assets', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      return data.data.url;
    } catch (err) {
      throw new Error(errMsg(err));
    }
  }, []);

  // ---- persistence & lifecycle ----------------------------------------------

  const saveTemplate = useCallback(
    async (opts?: { silent?: boolean }): Promise<BmrTemplateDetail | null> => {
      if (!id || !doc || !detail) return null;
      if (!canManage) {
        notify('err', 'You do not have permission to edit BMR templates');
        return null;
      }
      if (detail.status === 'ARCHIVED') {
        notify('err', 'Archived templates cannot be saved. Restore it from the template list first.');
        return null;
      }
      if (!meta.name.trim()) {
        notify('err', 'Template name is required');
        return null;
      }
      setSaving(true);
      try {
        const { data } = await api.put<{ data: BmrTemplateDetail }>(`/bmr-templates/${id}`, {
          name: meta.name.trim(),
          description: meta.description,
          docId: meta.docId.trim(),
          issueNo: meta.issueNo.trim() || '01',
          effectiveDate: meta.effectiveDate,
          document: doc,
        });
        applyDetail(data.data);
        setActivityKey((k) => k + 1);
        void queryClient.invalidateQueries({ queryKey: ['bmr-templates'] });
        if (!opts?.silent) notify('ok', `Saved as draft · revision ${data.data.revisionNo}`);
        return data.data;
      } catch (err) {
        notify('err', errMsg(err));
        return null;
      } finally {
        setSaving(false);
      }
    },
    [id, doc, meta, detail, canManage, applyDetail, notify, queryClient],
  );

  const saveRef = useRef(saveTemplate);
  saveRef.current = saveTemplate;
  const undoRef = useRef(undo);
  undoRef.current = undo;
  const redoRef = useRef(redo);
  redoRef.current = redo;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      if (key === 's') {
        e.preventDefault();
        void saveRef.current();
        return;
      }
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;
      if (key === 'z' && !e.shiftKey) {
        e.preventDefault();
        undoRef.current();
      } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
        e.preventDefault();
        redoRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const openPreview = useCallback(async () => {
    if (!id || !doc) return;
    setPreviewBusy(true);
    try {
      const { data } = await api.post(`/bmr-templates/${id}/preview`, { document: doc }, { responseType: 'blob' });
      const url = URL.createObjectURL(data as Blob);
      setPreviewUrl((old) => {
        if (old) URL.revokeObjectURL(old);
        return url;
      });
    } catch (err) {
      notify('err', errMsg(err));
    } finally {
      setPreviewBusy(false);
    }
  }, [id, doc, notify]);

  const downloadComponentSheet = useCallback(async () => {
    if (!id || !doc) return;
    setSheetBusy(true);
    try {
      const { data } = await api.post(`/bmr-templates/${id}/components-sheet`, { document: doc }, { responseType: 'blob' });
      const safeName = (meta.name || 'BMR Template').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() || 'BMR Template';
      const url = URL.createObjectURL(data as Blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${safeName} - Component Sheet.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
      notify('ok', 'Component sheet downloaded');
    } catch (err) {
      notify('err', errMsg(err));
    } finally {
      setSheetBusy(false);
    }
  }, [id, doc, meta.name, notify]);

  const closePreview = () => {
    setPreviewUrl((old) => {
      if (old) URL.revokeObjectURL(old);
      return '';
    });
  };

  const submitForReview = async () => {
    if (!id) return;
    setActionBusy(true);
    try {
      const saved = await saveTemplate({ silent: true });
      if (!saved) return;
      const { data } = await api.post<{ data: BmrTemplateDetail }>(`/bmr-templates/${id}/submit`, {});
      applyDetail(data.data);
      setActivityKey((k) => k + 1);
      void queryClient.invalidateQueries({ queryKey: ['bmr-templates'] });
      notify('ok', 'Submitted for review and approval');
    } catch (err) {
      notify('err', errMsg(err));
    } finally {
      setActionBusy(false);
    }
  };

  const doApprove = async (payload: { password: string; comment: string; designation: string; statement: string }) => {
    if (!id) return;
    setActionBusy(true);
    try {
      const { data } = await api.post<{ data: BmrTemplateDetail }>(`/bmr-templates/${id}/approve`, {
        password: payload.password,
        comment: payload.comment || undefined,
        designation: payload.designation || undefined,
        statement: payload.statement || undefined,
      });
      applyDetail(data.data);
      setActivityKey((k) => k + 1);
      setModal(null);
      void queryClient.invalidateQueries({ queryKey: ['bmr-templates'] });
      notify('ok', 'Template approved with electronic signature');
    } catch (err) {
      notify('err', errMsg(err));
    } finally {
      setActionBusy(false);
    }
  };

  const doReject = async (reason: string) => {
    if (!id) return;
    setActionBusy(true);
    try {
      const { data } = await api.post<{ data: BmrTemplateDetail }>(`/bmr-templates/${id}/reject`, { reason });
      applyDetail(data.data);
      setActivityKey((k) => k + 1);
      setModal(null);
      void queryClient.invalidateQueries({ queryKey: ['bmr-templates'] });
      notify('ok', 'Template returned to draft');
    } catch (err) {
      notify('err', errMsg(err));
    } finally {
      setActionBusy(false);
    }
  };

  const doPublish = async (payload: { effectiveDate: string; issueNo: string }) => {
    if (!id) return;
    setActionBusy(true);
    try {
      const { data } = await api.post<{ data: BmrTemplateDetail }>(`/bmr-templates/${id}/publish`, {
        effectiveDate: payload.effectiveDate || undefined,
        issueNo: payload.issueNo || undefined,
      });
      applyDetail(data.data);
      setActivityKey((k) => k + 1);
      setModal(null);
      void queryClient.invalidateQueries({ queryKey: ['bmr-templates'] });
      notify('ok', 'Template published — new batches can now use this version');
    } catch (err) {
      notify('err', errMsg(err));
    } finally {
      setActionBusy(false);
    }
  };

  const previewVersion = async (v: BmrVersionSummary) => {
    if (!id) return;
    setPreviewBusy(true);
    try {
      const { data: vd } = await api.get<{ data: BmrVersionSummary & { document: unknown } }>(`/bmr-templates/${id}/versions/${v.version}`);
      const { data } = await api.post(`/bmr-templates/${id}/preview`, { document: vd.data.document }, { responseType: 'blob' });
      const url = URL.createObjectURL(data as Blob);
      setPreviewUrl((old) => {
        if (old) URL.revokeObjectURL(old);
        return url;
      });
    } catch (err) {
      notify('err', errMsg(err));
    } finally {
      setPreviewBusy(false);
    }
  };

  const restoreVersion = async (v: BmrVersionSummary) => {
    if (!id) return;
    if (!window.confirm(`Restore version v${v.version} (revision ${v.revisionNo}, ${v.status}) into a new draft revision?`)) return;
    setActionBusy(true);
    try {
      const { data } = await api.post<{ data: BmrTemplateDetail }>(`/bmr-templates/${id}/versions/${v.version}/restore`, {});
      applyDetail(data.data);
      setVersionsOpen(false);
      setActivityKey((k) => k + 1);
      void queryClient.invalidateQueries({ queryKey: ['bmr-templates'] });
      notify('ok', `Restored from version v${v.version} as draft revision ${data.data.revisionNo}`);
    } catch (err) {
      notify('err', errMsg(err));
    } finally {
      setActionBusy(false);
    }
  };

  // ---- rendering -------------------------------------------------------------

  if (detailQuery.isLoading && !detail) {
    return (
      <div className="flex h-[70vh] items-center justify-center gap-2 text-sm text-muted">
        <Loader2 size={16} className="animate-spin" /> Loading template builder…
      </div>
    );
  }
  if ((detailQuery.isError && !detail) || !detail || !doc) {
    return (
      <div className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-700">
        <p className="font-semibold">Could not open template builder.</p>
        <p className="mt-1 text-xs">{detailQuery.isError ? errMsg(detailQuery.error) : 'Template not found.'}</p>
        <Link to="/bmr-templates" className="mt-3 inline-block rounded-md bg-white px-3 py-1.5 text-xs font-medium text-rose-700 ring-1 ring-rose-200">Back to templates</Link>
      </div>
    );
  }

  const status = detail.status;
  const canAssign = canManage && (status === 'APPROVED' || status === 'PUBLISHED');
  const blocks = blocksQuery.data ?? [];
  const filteredBlocks = blocks.filter((b) => !search.trim() || b.name.toLowerCase().includes(search.trim().toLowerCase()));

  return (
    <div className="-m-4 flex h-[calc(100vh-4rem)] flex-col overflow-hidden bg-slate-100 md:-m-6 lg:-m-8">
      {/* Top toolbar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-white px-3 py-2">
        <Link to="/bmr-templates" className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium text-slate-600 hover:bg-surface" title="Back to templates">
          <ArrowLeft size={14} /> <span className="hidden xl:inline">Templates</span>
        </Link>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <p className="truncate text-sm font-semibold text-ink" title={meta.name}>{meta.name || 'Untitled template'}</p>
            <span className={cn('shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold', STATUS_STYLES[status])}>
              {status.replace('_', ' ')}
            </span>
            <span className="hidden shrink-0 text-[11px] text-muted sm:inline">Rev {detail.revisionNo} · v{detail.version}</span>
            {dirty && <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">Unsaved</span>}
          </div>
          <p className="truncate text-[10.5px] text-muted">
            {meta.docId || 'No Doc ID'} · Issue {meta.issueNo || '01'}
            {meta.effectiveDate ? ` · Effective ${formatDate(meta.effectiveDate)}` : ''}
            {detail.assignedCount > 0 ? ` · ${detail.assignedCount} product(s) assigned` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <div className="hidden items-center rounded-md border border-line bg-white sm:flex">
            <button type="button" onClick={undo} disabled={past.length === 0} className="rounded-l-md p-2 text-slate-600 hover:bg-surface disabled:opacity-30" title="Undo (Ctrl+Z)"><Undo2 size={14} /></button>
            <button type="button" onClick={redo} disabled={future.length === 0} className="rounded-r-md border-l border-line p-2 text-slate-600 hover:bg-surface disabled:opacity-30" title="Redo (Ctrl+Y)"><Redo2 size={14} /></button>
          </div>
          <div className="hidden items-center rounded-md border border-line bg-white md:flex">
            <button type="button" onClick={() => setZoom((z) => Math.max(0.4, Math.round((z - 0.08) * 100) / 100))} className="p-2 text-slate-600 hover:bg-surface" title="Zoom out"><ZoomOut size={14} /></button>
            <span className="w-11 text-center text-[11px] font-medium text-slate-600">{Math.round(zoom * 100)}%</span>
            <button type="button" onClick={() => setZoom((z) => Math.min(1.6, Math.round((z + 0.08) * 100) / 100))} className="p-2 text-slate-600 hover:bg-surface" title="Zoom in"><ZoomIn size={14} /></button>
          </div>
          <button type="button" onClick={() => setLeftOpen((v) => !v)} className={cn('rounded-md border border-line p-2 hover:bg-surface', leftOpen ? 'bg-accent-50 text-accent-700' : 'bg-white text-slate-600')} title="Toggle left panel"><PanelLeft size={14} /></button>
          <button type="button" onClick={() => setRightOpen((v) => !v)} className={cn('rounded-md border border-line p-2 hover:bg-surface', rightOpen ? 'bg-accent-50 text-accent-700' : 'bg-white text-slate-600')} title="Toggle properties panel"><PanelRight size={14} /></button>
          {canManage && status !== 'ARCHIVED' && (
            <button type="button" onClick={() => void saveTemplate()} disabled={saving} className="inline-flex items-center gap-1.5 rounded-md bg-accent-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-accent-700 disabled:opacity-60" title="Save (Ctrl+S)">
              {saving ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />} Save
            </button>
          )}
          <button type="button" onClick={() => void openPreview()} disabled={previewBusy} className="inline-flex items-center gap-1.5 rounded-md border border-line bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-surface disabled:opacity-60">
            {previewBusy ? <Loader2 size={13} className="animate-spin" /> : <Eye size={13} />} Preview
          </button>
          <button type="button" onClick={() => void downloadComponentSheet()} disabled={sheetBusy} className="inline-flex items-center gap-1.5 rounded-md border border-line bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-surface disabled:opacity-60" title="Download Excel component sheet for the current document">
            {sheetBusy ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />} Component Sheet
          </button>
          {canManage && status === 'DRAFT' && (
            <button type="button" onClick={() => void submitForReview()} disabled={actionBusy} className="inline-flex items-center gap-1.5 rounded-md border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-xs font-semibold text-sky-800 hover:bg-sky-100 disabled:opacity-60">
              <Send size={13} /> Submit
            </button>
          )}
          {canApprove && status === 'IN_REVIEW' && (
            <>
              <button type="button" onClick={() => setModal('approve')} disabled={actionBusy} className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60">
                <CheckCircle2 size={13} /> Approve
              </button>
              <button type="button" onClick={() => setModal('reject')} disabled={actionBusy} className="inline-flex items-center gap-1.5 rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-60">
                <XCircle size={13} /> Reject
              </button>
            </>
          )}
          {canManage && status === 'APPROVED' && (
            <button type="button" onClick={() => setModal('publish')} disabled={actionBusy} className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60">
              <Rocket size={13} /> Publish
            </button>
          )}
          {canAssign && (
            <button type="button" onClick={() => setAssignOpen(true)} className="inline-flex items-center gap-1.5 rounded-md border border-line bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-surface">
              <Users size={13} /> Assign
            </button>
          )}
          <button type="button" onClick={() => { setVersionsOpen(true); }} className="inline-flex items-center gap-1.5 rounded-md border border-line bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-surface" title="Version history">
            <History size={13} /> <span className="hidden xl:inline">Versions</span>
          </button>
          <button type="button" onClick={() => { setActivityOpen(true); setActivityKey((k) => k + 1); }} className="inline-flex items-center gap-1.5 rounded-md border border-line bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-surface" title="Activity log">
            <Activity size={13} /> <span className="hidden xl:inline">Activity</span>
          </button>
        </div>
      </div>

      {status === 'PUBLISHED' && (
        <div className="border-b border-emerald-200 bg-emerald-50 px-3 py-1.5 text-[11px] text-emerald-800">
          Published revision {detail.revisionNo}. New batches use this published version until a newer revision is approved &amp; published. Saving changes creates a new draft revision while the published version remains in force.
        </div>
      )}
      {status === 'APPROVED' && (
        <div className="border-b border-sky-200 bg-sky-50 px-3 py-1.5 text-[11px] text-sky-800">
          Approved revision {detail.revisionNo}. Publish it to make it the effective template for new batches, or assign it to products now. Editing and saving starts a new draft revision.
        </div>
      )}
      {status === 'ARCHIVED' && (
        <div className="border-b border-rose-200 bg-rose-50 px-3 py-1.5 text-[11px] text-rose-800">
          This template is archived (read-only). Restore it from the BMR Templates list to make changes.
        </div>
      )}
      {status === 'IN_REVIEW' && (
        <div className="border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-800">
          In review — awaiting approval by an authorized approver. Editing and saving a draft will withdraw the review submission.
        </div>
      )}

      {toast && (
        <div className={cn('absolute left-1/2 top-16 z-50 -translate-x-1/2 rounded-lg px-3 py-2 text-xs font-medium shadow-lg', toast.type === 'ok' ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white')}>
          {toast.text}
        </div>
      )}

      {/* Workspace */}
      <div className="relative flex min-h-0 flex-1">
        {/* Left panel */}
        <aside className={cn('absolute inset-y-0 left-0 z-30 w-72 shrink-0 flex-col border-r border-line bg-white shadow-xl lg:static lg:z-auto lg:shadow-none', leftOpen ? 'flex' : 'hidden')}>
          <div className="grid grid-cols-3 border-b border-line text-[11px] font-semibold">
            {([
              { id: 'elements', label: 'Elements', icon: LayoutGrid },
              { id: 'sections', label: 'Sections', icon: Layers },
              { id: 'blocks', label: 'Blocks', icon: Boxes },
            ] as const).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setLeftTab(t.id)}
                className={cn('flex items-center justify-center gap-1 py-2.5 transition', leftTab === t.id ? 'border-b-2 border-accent-600 bg-accent-50/60 text-accent-700' : 'text-slate-500 hover:bg-surface')}
              >
                <t.icon size={13} /> {t.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2 border-b border-line px-3 py-2">
            <div className="relative flex-1">
              <Search size={12} className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-slate-400" />
              <input className="w-full rounded-md border border-line py-1 pl-6 pr-2 text-[11px] outline-none focus:border-accent-500" placeholder={leftTab === 'sections' ? 'Filter sections…' : leftTab === 'blocks' ? 'Search blocks…' : 'Search elements…'} value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <button type="button" onClick={() => setLeftOpen(false)} className="rounded p-1 text-slate-400 hover:bg-surface lg:hidden" aria-label="Close panel"><X size={14} /></button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            {leftTab === 'elements' && (
              <ElementsTab search={search} readOnly={readOnly} onAdd={(item) => addElementAtSelection(item.type, item.preset)} />
            )}
            {leftTab === 'sections' && (
              <SectionsTab
                doc={doc}
                search={search}
                readOnly={readOnly}
                selectedSectionId={effectiveSelection.kind === 'section' ? effectiveSelection.id : selectedSection?.id ?? null}
                onAdd={addSection}
                onSelect={(sid) => setSelection({ kind: 'section', id: sid })}
                onMove={moveSection}
                onDuplicate={duplicateSection}
                onDelete={deleteSection}
                onToggleHidden={toggleSectionHidden}
              />
            )}
            {leftTab === 'blocks' && (
              <BlocksTab
                blocks={filteredBlocks}
                loading={blocksQuery.isLoading}
                readOnly={readOnly}
                blockName={blockName}
                setBlockName={setBlockName}
                blockKind={blockKind}
                setBlockKind={setBlockKind}
                canSaveSection={Boolean(selectedSection)}
                canSaveElement={Boolean(selectedElement)}
                busy={actionBusy}
                onSave={() => void saveBlock()}
                onInsert={insertBlock}
                onDelete={(b) => void deleteBlock(b)}
              />
            )}
          </div>
        </aside>

        {/* Center canvas */}
        <main className="min-w-0 flex-1 overflow-auto p-4 sm:p-6" onClick={() => setSelection({ kind: 'doc' })}>
          <div className="mx-auto w-fit">
            <DocumentCanvas
              doc={doc}
              ctx={ctx}
              zoom={zoom}
              selectedId={effectiveSelection.kind === 'element' ? effectiveSelection.id : null}
              selectedSectionId={effectiveSelection.kind === 'section' ? effectiveSelection.id : selectedSection?.id ?? null}
              readOnly={readOnly}
              actions={{
                onSelectElement: (elId) => setSelection({ kind: 'element', id: elId }),
                onSelectSection: (sid) => setSelection({ kind: 'section', id: sid }),
                onDropPayload: handleCanvasDrop,
                onMoveOrder: handleMoveOrder,
                onDuplicate: handleDuplicate,
                onDelete: handleDelete,
              }}
            />
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-[11px] text-slate-500">
              <span className="rounded-md bg-white px-2 py-1 shadow-sm ring-1 ring-line">A4 · {doc.page.orientation}</span>
              <span className="rounded-md bg-white px-2 py-1 shadow-sm ring-1 ring-line">Margins {doc.page.margins.top}/{doc.page.margins.right}/{doc.page.margins.bottom}/{doc.page.margins.left} mm</span>
              <span className="rounded-md bg-white px-2 py-1 shadow-sm ring-1 ring-line">{doc.sections.length} section(s)</span>
              {!readOnly && <span className="hidden sm:inline">Drag elements from the library or click to add to the selected section.</span>}
            </div>
          </div>
        </main>

        {/* Right panel */}
        <aside className={cn('absolute inset-y-0 right-0 z-30 w-80 shrink-0 flex-col border-l border-line bg-white shadow-xl lg:static lg:z-auto lg:shadow-none xl:w-[22rem]', rightOpen ? 'flex' : 'hidden')}>
          <button type="button" onClick={() => setRightOpen(false)} className="absolute right-2 top-2 z-10 rounded p-1 text-slate-400 hover:bg-surface lg:hidden" aria-label="Close properties"><X size={14} /></button>
          <PropertiesPanel
            doc={doc}
            meta={meta}
            selection={effectiveSelection}
            selectedSection={selectedSection}
            selectedElement={selectedElement}
            readOnly={readOnly}
            onChangeDocument={commitDoc}
            onChangeMeta={handleMetaChange}
            onChangeSection={handleSectionChange}
            onChangeElement={handleElementChange}
            onUploadImage={uploadImage}
          />
          {effectiveSelection.kind === 'element' && selectedElement && !readOnly && (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-line bg-surface/70 px-3 py-2">
              <button type="button" onClick={() => handleMoveOrder(selectedElement.id, -1)} className="inline-flex items-center gap-1 rounded border border-line bg-white px-2 py-1 text-[11px] text-slate-600 hover:bg-surface"><ArrowUp size={11} /> Up</button>
              <button type="button" onClick={() => handleMoveOrder(selectedElement.id, 1)} className="inline-flex items-center gap-1 rounded border border-line bg-white px-2 py-1 text-[11px] text-slate-600 hover:bg-surface"><ArrowDown size={11} /> Down</button>
              <button type="button" onClick={() => handleDuplicate(selectedElement.id)} className="inline-flex items-center gap-1 rounded border border-line bg-white px-2 py-1 text-[11px] text-slate-600 hover:bg-surface"><Copy size={11} /> Duplicate</button>
              <button type="button" onClick={() => handleDelete(selectedElement.id)} className="inline-flex items-center gap-1 rounded border border-rose-200 bg-white px-2 py-1 text-[11px] text-rose-600 hover:bg-rose-50"><Trash2 size={11} /> Delete</button>
            </div>
          )}
        </aside>
      </div>

      {/* Preview modal */}
      {previewUrl && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3" role="dialog" aria-modal="true">
          <div className="flex h-[92vh] w-full max-w-5xl flex-col rounded-xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
              <div>
                <p className="text-sm font-semibold text-ink">PDF Preview · {meta.name}</p>
                <p className="text-[11px] text-muted">Generated with sample preview data (or batch data when previewed from a batch).</p>
              </div>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => { closePreview(); void openPreview(); }} className="inline-flex items-center gap-1 rounded-md border border-line px-2.5 py-1.5 text-xs text-slate-600 hover:bg-surface"><Eye size={13} /> Refresh</button>
                <button type="button" onClick={() => window.open(previewUrl, '_blank', 'noopener')} className="rounded-md border border-line px-2.5 py-1.5 text-xs text-slate-600 hover:bg-surface">Open in new tab</button>
                <button type="button" onClick={closePreview} className="rounded-md p-1.5 text-slate-500 hover:bg-surface" aria-label="Close preview"><X size={16} /></button>
              </div>
            </div>
            <iframe title="BMR preview" src={previewUrl} className="h-full w-full flex-1 rounded-b-xl bg-slate-200" />
          </div>
        </div>
      )}

      {/* Approve modal */}
      {modal === 'approve' && (
        <ApproveModal
          templateName={meta.name}
          revisionNo={detail.revisionNo}
          busy={actionBusy}
          onCancel={() => setModal(null)}
          onSubmit={(payload) => void doApprove(payload)}
        />
      )}

      {/* Reject modal */}
      {modal === 'reject' && (
        <SimpleModal title="Reject template" onClose={() => setModal(null)}>
          <RejectForm busy={actionBusy} onCancel={() => setModal(null)} onSubmit={(reason) => void doReject(reason)} />
        </SimpleModal>
      )}

      {/* Publish modal */}
      {modal === 'publish' && (
        <PublishModal
          templateName={meta.name}
          revisionNo={detail.revisionNo}
          defaultIssue={meta.issueNo || detail.issueNo || '01'}
          defaultEffective={meta.effectiveDate || ''}
          busy={actionBusy}
          onCancel={() => setModal(null)}
          onSubmit={(payload) => void doPublish(payload)}
        />
      )}

      {/* Assign modal */}
      {assignOpen && (
        <AssignProductsModal
          template={{ id: detail.id, name: detail.name, status: detail.status, assignedProductIds: detail.assignedProductIds, overrideProductIds: detail.overrideProductIds }}
          onClose={() => setAssignOpen(false)}
          onChanged={(d) => {
            setDetail((prev) =>
              prev
                ? {
                    ...prev,
                    assignedProductIds: d.assignedProductIds,
                    assignments: d.assignments,
                    overrideProductIds: d.overrideProductIds,
                    assignedCount: d.assignedCount,
                  }
                : prev,
            );
            void queryClient.invalidateQueries({ queryKey: ['bmr-templates'] });
          }}
        />
      )}

      {/* Versions drawer */}
      {versionsOpen && (
        <SideDrawer title="Version history" subtitle={`${detail.name} · working rev ${detail.revisionNo} v${detail.version}`} onClose={() => setVersionsOpen(false)}>
          {detail.versions.length === 0 ? (
            <p className="text-xs text-muted">No versions recorded yet.</p>
          ) : (
            <ul className="space-y-2">
              {detail.versions.map((v) => (
                <li key={v.id} className="rounded-lg border border-line bg-white p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold text-ink">v{v.version} · Revision {v.revisionNo} · Issue {v.issueNo || '01'}</p>
                      <p className="mt-0.5 text-[10.5px] text-muted">Created {formatDate(v.createdAt)} by {v.createdByName || '—'}</p>
                      {v.changeNote && <p className="mt-1 text-[11px] text-slate-600">“{v.changeNote}”</p>}
                      {v.approvedByName && <p className="mt-0.5 text-[10.5px] text-slate-600">Approved by {v.approvedByName} · {formatDate(v.approvedAt)}</p>}
                      {v.effectiveDate && <p className="text-[10.5px] text-slate-600">Effective {formatDate(v.effectiveDate)}</p>}
                    </div>
                    <span className={cn('shrink-0 rounded-full border px-1.5 py-0.5 text-[9px] font-semibold', STATUS_STYLES[v.status] ?? STATUS_STYLES.DRAFT)}>{v.status}</span>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <button type="button" disabled={previewBusy} onClick={() => void previewVersion(v)} className="inline-flex items-center gap-1 rounded border border-line px-2 py-1 text-[10.5px] font-medium text-slate-600 hover:bg-surface disabled:opacity-50"><FileText size={11} /> Preview PDF</button>
                    {canManage && detail.status !== 'ARCHIVED' && detail.publishedVersionId !== v.id && (
                      <button type="button" disabled={actionBusy} onClick={() => void restoreVersion(v)} className="inline-flex items-center gap-1 rounded border border-line px-2 py-1 text-[10.5px] font-medium text-accent-700 hover:bg-accent-50 disabled:opacity-50"><History size={11} /> Restore as draft</button>
                    )}
                    {detail.publishedVersionId === v.id && <span className="rounded bg-emerald-50 px-2 py-1 text-[10px] font-semibold text-emerald-700">In force (published)</span>}
                  </div>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-4 border-t border-line pt-3">
            <p className="mb-1.5 text-[11px] font-semibold text-ink">Electronic approval history</p>
            {detail.approvals.length === 0 ? (
              <p className="text-[11px] text-muted">No approval actions yet.</p>
            ) : (
              <ul className="space-y-1.5">
                {detail.approvals.map((a) => (
                  <li key={a.id} className="rounded-md border border-line bg-white px-2.5 py-2 text-[10.5px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-ink">{a.action} · v{a.version} rev {a.revisionNo}</span>
                      <span className="text-muted">{formatDate(a.decidedAt)}</span>
                    </div>
                    <p className="mt-0.5 text-slate-600">
                      {a.userName || 'System'}{a.designation ? ` · ${a.designation}` : ''}{a.role ? ` (${a.role})` : ''}{a.employeeId ? ` · ${a.employeeId}` : ''}
                      {a.method ? ` · ${a.method}` : ''}
                    </p>
                    {a.statement && <p className="mt-0.5 italic text-slate-500">“{a.statement}”</p>}
                    {a.comment && <p className="mt-0.5 text-slate-600">Comment: {a.comment}</p>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </SideDrawer>
      )}

      {/* Activity drawer */}
      {activityOpen && (
        <SideDrawer title="Activity log" subtitle="Who changed what, when and why" onClose={() => setActivityOpen(false)}>
          {activityQuery.isLoading ? (
            <div className="flex items-center gap-2 py-6 text-xs text-muted"><Loader2 size={14} className="animate-spin" /> Loading activity…</div>
          ) : activityQuery.isError ? (
            <p className="text-xs text-rose-600">Could not load activity.</p>
          ) : (activityQuery.data ?? []).length === 0 ? (
            <p className="text-xs text-muted">No activity recorded yet.</p>
          ) : (
            <ul className="space-y-2">
              {(activityQuery.data ?? []).map((a) => (
                <li key={a.id} className="rounded-lg border border-line bg-white p-2.5 text-[11px]">
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-semibold text-ink">{a.action.replace(/_/g, ' ')}</span>
                    <span className="shrink-0 text-[10px] text-muted">{new Date(a.createdAt).toLocaleString('en-GB')}</span>
                  </div>
                  <p className="mt-0.5 text-slate-600">{a.actorName || 'System'}{a.actorEmployeeId ? ` · ${a.actorEmployeeId}` : ''}</p>
                  {a.reason && <p className="mt-1 italic text-slate-500">Reason: {a.reason}</p>}
                  {(a.oldValue !== undefined || a.newValue !== undefined) && (
                    <details className="mt-1">
                      <summary className="cursor-pointer text-[10px] text-accent-700">View details</summary>
                      <pre className="mt-1 max-h-44 overflow-auto rounded bg-surface p-1.5 text-[9.5px] leading-snug text-slate-600">{JSON.stringify({ old: a.oldValue, new: a.newValue }, null, 1)}</pre>
                    </details>
                  )}
                </li>
              ))}
            </ul>
          )}
        </SideDrawer>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Left panel tabs
// ---------------------------------------------------------------------------

function ElementsTab({ search, readOnly, onAdd }: { search: string; readOnly: boolean; onAdd: (item: LibraryItem) => void }) {
  const q = search.trim().toLowerCase();
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  return (
    <div className="space-y-3">
      {readOnly && <p className="rounded-md border border-amber-200 bg-amber-50 px-2 py-1.5 text-[10.5px] text-amber-800">Read-only mode — adding elements is disabled.</p>}
      {ELEMENT_LIBRARY.map((group) => {
        const items = group.items.filter((it) => !q || it.label.toLowerCase().includes(q) || it.type.toLowerCase().includes(q));
        if (items.length === 0) return null;
        const isCollapsed = collapsed[group.id];
        return (
          <div key={group.id}>
            <button
              type="button"
              onClick={() => setCollapsed((c) => ({ ...c, [group.id]: !c[group.id] }))}
              className="flex w-full items-center justify-between rounded-md px-1 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500 hover:bg-surface"
            >
              {group.label} <span className="text-slate-400">{isCollapsed ? '▸' : '▾'}</span>
            </button>
            {!isCollapsed && (
              <div className="mt-1 grid grid-cols-2 gap-1.5">
                {items.map((item) => (
                  <button
                    key={`${item.type}-${item.label}`}
                    type="button"
                    disabled={readOnly}
                    draggable={!readOnly}
                    onDragStart={(e) => {
                      e.dataTransfer.setData('application/x-bmr-element', JSON.stringify({ type: item.type, preset: item.preset }));
                      e.dataTransfer.effectAllowed = 'copy';
                    }}
                    onClick={() => onAdd(item)}
                    title={`Add ${item.label} to selected section (or drag onto the canvas)`}
                    className="flex cursor-grab items-center gap-1.5 rounded-md border border-line bg-white px-2 py-1.5 text-left text-[10.5px] font-medium text-slate-700 transition hover:border-accent-300 hover:bg-accent-50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <item.icon size={13} className="shrink-0 text-accent-700" />
                    <span className="min-w-0 flex-1 leading-tight">{item.label}</span>
                    <GripVertical size={10} className="shrink-0 text-slate-300" />
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function SectionsTab({
  doc,
  search,
  readOnly,
  selectedSectionId,
  onAdd,
  onSelect,
  onMove,
  onDuplicate,
  onDelete,
  onToggleHidden,
}: {
  doc: BmrDocument;
  search: string;
  readOnly: boolean;
  selectedSectionId: string | null;
  onAdd: () => void;
  onSelect: (id: string) => void;
  onMove: (id: string, dir: -1 | 1) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  onToggleHidden: (id: string) => void;
}) {
  const [dragId, setDragId] = useState<string | null>(null);
  const q = search.trim().toLowerCase();
  const sections = doc.sections.filter((s) => !q || s.title.toLowerCase().includes(q) || s.key.toLowerCase().includes(q));
  return (
    <div className="space-y-2">
      {!readOnly && (
        <button type="button" onClick={onAdd} className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-accent-600 px-2 py-1.5 text-[11px] font-semibold text-white hover:bg-accent-700">
          <Plus size={13} /> Add section
        </button>
      )}
      {sections.length === 0 && <p className="py-4 text-center text-[11px] text-muted">No sections match.</p>}
      {sections.map((s) => {
        const index = doc.sections.findIndex((x) => x.id === s.id);
        return (
          <div
            key={s.id}
            draggable={!readOnly}
            onDragStart={(e) => {
              if (readOnly) return;
              setDragId(s.id);
              e.dataTransfer.setData('application/x-bmr-section-id', s.id);
              e.dataTransfer.effectAllowed = 'move';
            }}
            onDragOver={(e) => {
              if (dragId && dragId !== s.id) e.preventDefault();
            }}
            onDrop={(e) => {
              // handled via reorder buttons; DnD reorder is executed by swapping in the list.
              e.preventDefault();
              setDragId(null);
            }}
            onDragEnd={() => setDragId(null)}
            onClick={() => onSelect(s.id)}
            className={cn(
              'cursor-pointer rounded-lg border p-2 text-xs transition',
              selectedSectionId === s.id ? 'border-accent-400 bg-accent-50/70' : 'border-line bg-white hover:border-accent-200',
              s.hidden && 'opacity-60',
            )}
          >
            <div className="flex items-start gap-1.5">
              {!readOnly && <GripVertical size={13} className="mt-0.5 shrink-0 cursor-grab text-slate-300" />}
              <div className="min-w-0 flex-1">
                <p className="truncate text-[11.5px] font-semibold text-ink">{s.title || `Section ${index + 1}`}</p>
                <p className="truncate text-[10px] text-muted">{s.key || 'no key'} · {s.elements.length} element(s){s.pageBreakBefore ? ' · new page' : ''}{s.hidden ? ' · hidden' : ''}</p>
              </div>
              <span className="shrink-0 rounded bg-surface px-1.5 py-0.5 text-[9.5px] font-semibold text-slate-500">#{index + 1}</span>
            </div>
            {!readOnly && (
              <div className="mt-1.5 flex items-center justify-end gap-0.5" onClick={(e) => e.stopPropagation()}>
                <button type="button" title="Move up" disabled={index === 0} onClick={() => onMove(s.id, -1)} className="rounded p-1 text-slate-500 hover:bg-surface disabled:opacity-30"><ChevronUp size={12} /></button>
                <button type="button" title="Move down" disabled={index === doc.sections.length - 1} onClick={() => onMove(s.id, 1)} className="rounded p-1 text-slate-500 hover:bg-surface disabled:opacity-30"><ChevronDown size={12} /></button>
                <button type="button" title={s.hidden ? 'Show in PDF' : 'Hide in PDF'} onClick={() => onToggleHidden(s.id)} className="rounded px-1.5 py-1 text-[10px] text-slate-500 hover:bg-surface">{s.hidden ? 'Show' : 'Hide'}</button>
                <button type="button" title="Duplicate section" onClick={() => onDuplicate(s.id)} className="rounded p-1 text-slate-500 hover:bg-surface"><Copy size={12} /></button>
                <button type="button" title="Delete section" onClick={() => onDelete(s.id)} className="rounded p-1 text-rose-600 hover:bg-rose-50"><Trash2 size={12} /></button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function BlocksTab({
  blocks,
  loading,
  readOnly,
  blockName,
  setBlockName,
  blockKind,
  setBlockKind,
  canSaveSection,
  canSaveElement,
  busy,
  onSave,
  onInsert,
  onDelete,
}: {
  blocks: BmrContentBlock[];
  loading: boolean;
  readOnly: boolean;
  blockName: string;
  setBlockName: (v: string) => void;
  blockKind: 'SECTION' | 'ELEMENT';
  setBlockKind: (v: 'SECTION' | 'ELEMENT') => void;
  canSaveSection: boolean;
  canSaveElement: boolean;
  busy: boolean;
  onSave: () => void;
  onInsert: (b: BmrContentBlock) => void;
  onDelete: (b: BmrContentBlock) => void;
}) {
  const canSave = blockKind === 'SECTION' ? canSaveSection : canSaveElement;
  return (
    <div className="space-y-4">
      {!readOnly && (
        <div className="space-y-2 rounded-lg border border-line bg-surface/60 p-2.5">
          <p className="text-[11px] font-semibold text-ink">Save reusable block</p>
          <div className="grid grid-cols-2 gap-1.5">
            <button type="button" onClick={() => setBlockKind('SECTION')} className={cn('rounded-md border px-2 py-1 text-[10.5px] font-medium', blockKind === 'SECTION' ? 'border-accent-400 bg-accent-50 text-accent-700' : 'border-line bg-white text-slate-600')}>Section</button>
            <button type="button" onClick={() => setBlockKind('ELEMENT')} className={cn('rounded-md border px-2 py-1 text-[10.5px] font-medium', blockKind === 'ELEMENT' ? 'border-accent-400 bg-accent-50 text-accent-700' : 'border-line bg-white text-slate-600')}>Selected element</button>
          </div>
          <input className="w-full rounded-md border border-line bg-white px-2 py-1 text-[11px] outline-none focus:border-accent-500" placeholder="Block name" value={blockName} onChange={(e) => setBlockName(e.target.value)} />
          <button type="button" disabled={busy || !canSave || !blockName.trim()} onClick={onSave} className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-accent-600 px-2 py-1.5 text-[11px] font-semibold text-white hover:bg-accent-700 disabled:opacity-50">
            {busy ? <Loader2 size={12} className="animate-spin" /> : <Upload size={12} />} Save {blockKind === 'SECTION' ? 'selected section' : 'selected element'}
          </button>
          <p className="text-[10px] text-muted">{canSave ? 'The block is stored independently and can be inserted into any template.' : blockKind === 'SECTION' ? 'Select a section on the canvas or in the Sections tab.' : 'Select an element on the canvas.'}</p>
        </div>
      )}
      {loading ? (
        <div className="flex items-center gap-2 py-4 text-[11px] text-muted"><Loader2 size={13} className="animate-spin" /> Loading blocks…</div>
      ) : blocks.length === 0 ? (
        <p className="py-4 text-center text-[11px] text-muted">No reusable blocks yet.</p>
      ) : (
        <ul className="space-y-2">
          {blocks.map((b) => (
            <li key={b.id} className="rounded-lg border border-line bg-white p-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-[11.5px] font-semibold text-ink">{b.name}</p>
                  <p className="text-[10px] text-muted">{b.kind === 'SECTION' ? 'Section block' : 'Element block'}{b.createdByName ? ` · ${b.createdByName}` : ''}</p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button type="button" disabled={readOnly} onClick={() => onInsert(b)} className="rounded border border-line px-2 py-1 text-[10.5px] font-medium text-accent-700 hover:bg-accent-50 disabled:opacity-40">Insert</button>
                  {!readOnly && <button type="button" onClick={() => onDelete(b)} className="rounded p-1 text-rose-600 hover:bg-rose-50" title="Delete block"><Trash2 size={12} /></button>}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Modals / drawer helpers
// ---------------------------------------------------------------------------

function SimpleModal({ title, children, onClose }: { title: string; children: React.ReactNode; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3" role="dialog" aria-modal="true">
      <div className="w-full max-w-md rounded-xl border border-line bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <h2 className="text-sm font-semibold text-ink">{title}</h2>
          <button type="button" onClick={onClose} className="rounded p-1 text-slate-500 hover:bg-surface" aria-label="Close"><X size={16} /></button>
        </div>
        <div className="px-4 py-4">{children}</div>
      </div>
    </div>
  );
}

function SideDrawer({ title, subtitle, children, onClose }: { title: string; subtitle?: string; children: React.ReactNode; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="flex h-full w-full max-w-md flex-col bg-slate-50 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between border-b border-line bg-white px-4 py-3">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-ink">{title}</h2>
            {subtitle && <p className="truncate text-[11px] text-muted">{subtitle}</p>}
          </div>
          <button type="button" onClick={onClose} className="rounded p-1 text-slate-500 hover:bg-surface" aria-label="Close"><X size={16} /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
      </div>
    </div>
  );
}

function ApproveModal({
  templateName,
  revisionNo,
  busy,
  onCancel,
  onSubmit,
}: {
  templateName: string;
  revisionNo: number;
  busy: boolean;
  onCancel: () => void;
  onSubmit: (payload: { password: string; comment: string; designation: string; statement: string }) => void;
}) {
  const [password, setPassword] = useState('');
  const [comment, setComment] = useState('');
  const [designation, setDesignation] = useState('');
  const [statement, setStatement] = useState(`I approve revision ${revisionNo} of ${templateName} for controlled use.`);
  const [error, setError] = useState('');
  return (
    <SimpleModal title="Approve template (electronic signature)" onClose={onCancel}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!password) {
            setError('Enter your account password to sign electronically.');
            return;
          }
          onSubmit({ password, comment, designation, statement });
        }}
      >
        <p className="text-[11px] text-muted">
          Approving locks revision {revisionNo} as an approved snapshot. Your identity, designation, timestamp and statement are recorded in the approval history.
        </p>
        <label className="block space-y-1">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-muted">Designation (optional override)</span>
          <input className="w-full rounded-md border border-line px-2.5 py-1.5 text-xs outline-none focus:border-accent-500" value={designation} onChange={(e) => setDesignation(e.target.value)} placeholder="e.g. QA Head / Authorized Signatory" />
        </label>
        <label className="block space-y-1">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-muted">Approval statement</span>
          <textarea className="w-full rounded-md border border-line px-2.5 py-1.5 text-xs outline-none focus:border-accent-500" rows={2} value={statement} onChange={(e) => setStatement(e.target.value)} />
        </label>
        <label className="block space-y-1">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-muted">Comment (optional)</span>
          <input className="w-full rounded-md border border-line px-2.5 py-1.5 text-xs outline-none focus:border-accent-500" value={comment} onChange={(e) => setComment(e.target.value)} />
        </label>
        <label className="block space-y-1">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-muted">Re-enter your password to sign *</span>
          <input type="password" autoFocus className="w-full rounded-md border border-line px-2.5 py-1.5 text-xs outline-none focus:border-accent-500" value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {error && <p className="text-xs text-rose-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onCancel} className="rounded-md border border-line px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-surface">Cancel</button>
          <button type="submit" disabled={busy} className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
            {busy && <Loader2 size={13} className="animate-spin" />} Sign &amp; Approve
          </button>
        </div>
      </form>
    </SimpleModal>
  );
}

function RejectForm({ busy, onCancel, onSubmit }: { busy: boolean; onCancel: () => void; onSubmit: (reason: string) => void }) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (reason.trim().length < 2) {
          setError('A rejection reason is required.');
          return;
        }
        onSubmit(reason.trim());
      }}
    >
      <p className="text-[11px] text-muted">The template returns to DRAFT so the author can correct it. The rejection reason is recorded in the approval history and audit trail.</p>
      <label className="block space-y-1">
        <span className="text-[10px] font-semibold uppercase tracking-wide text-muted">Reason for rejection *</span>
        <textarea autoFocus rows={3} className="w-full rounded-md border border-line px-2.5 py-1.5 text-xs outline-none focus:border-accent-500" value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      {error && <p className="text-xs text-rose-600">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="rounded-md border border-line px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-surface">Cancel</button>
        <button type="submit" disabled={busy} className="inline-flex items-center gap-1.5 rounded-md bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50">
          {busy && <Loader2 size={13} className="animate-spin" />} Reject
        </button>
      </div>
    </form>
  );
}

function PublishModal({
  templateName,
  revisionNo,
  defaultIssue,
  defaultEffective,
  busy,
  onCancel,
  onSubmit,
}: {
  templateName: string;
  revisionNo: number;
  defaultIssue: string;
  defaultEffective: string;
  busy: boolean;
  onCancel: () => void;
  onSubmit: (payload: { effectiveDate: string; issueNo: string }) => void;
}) {
  const [issueNo, setIssueNo] = useState(defaultIssue);
  const [effectiveDate, setEffectiveDate] = useState(defaultEffective || new Date().toISOString().slice(0, 10));
  return (
    <SimpleModal title="Publish approved template" onClose={onCancel}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit({ effectiveDate, issueNo: issueNo.trim() || '01' });
        }}
      >
        <p className="text-[11px] text-muted">
          Publishing revision {revisionNo} of “{templateName}” makes it the in-force version for new batches of assigned products. Older published snapshots are marked superseded; existing batches keep their snapshot.
        </p>
        <div className="grid grid-cols-2 gap-2">
          <label className="block space-y-1">
            <span className="text-[10px] font-semibold uppercase tracking-wide text-muted">Issue No.</span>
            <input className="w-full rounded-md border border-line px-2.5 py-1.5 text-xs outline-none focus:border-accent-500" value={issueNo} onChange={(e) => setIssueNo(e.target.value)} />
          </label>
          <label className="block space-y-1">
            <span className="text-[10px] font-semibold uppercase tracking-wide text-muted">Effective date</span>
            <input type="date" className="w-full rounded-md border border-line px-2.5 py-1.5 text-xs outline-none focus:border-accent-500" value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} />
          </label>
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onCancel} className="rounded-md border border-line px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-surface">Cancel</button>
          <button type="submit" disabled={busy} className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
            {busy && <Loader2 size={13} className="animate-spin" />} Publish
          </button>
        </div>
      </form>
    </SimpleModal>
  );
}

// keep Settings2 referenced in onboarding tooltips / future use
void Settings2;
void uid;
