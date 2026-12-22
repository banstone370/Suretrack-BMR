import type { DropTarget } from './Canvas';
import { createElement, uid } from './definitions';
import type { BmrDocument, BmrElement, BmrSection } from './types';

export type DropPayload = { kind: 'new'; type: string; preset?: Record<string, any> } | { kind: 'move'; id: string };

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function childLists(el: BmrElement): BmrElement[][] {
  if (el.type === 'columns') return (el.columns ?? []).map((c) => c.elements ?? []);
  if (el.type === 'container') return [el.elements ?? []];
  return [];
}

export function findElement(elements: BmrElement[], id: string): BmrElement | null {
  for (const el of elements) {
    if (el.id === id) return el;
    for (const list of childLists(el)) {
      const found = findElement(list, id);
      if (found) return found;
    }
  }
  return null;
}

export function findElementInDoc(doc: BmrDocument, id: string): BmrElement | null {
  for (const s of doc.sections) {
    const found = findElement(s.elements, id);
    if (found) return found;
  }
  return null;
}

export function findSectionOfElement(elements: BmrElement[], id: string): BmrElement | null {
  for (const el of elements) {
    if (el.id === id) return el;
    for (const list of childLists(el)) {
      const found = findSectionOfElement(list, id);
      if (found) return found;
    }
  }
  return null;
}

function removeFromList(elements: BmrElement[], id: string): BmrElement | null {
  const idx = elements.findIndex((e) => e.id === id);
  if (idx >= 0) return elements.splice(idx, 1)[0];
  for (const el of elements) {
    for (const list of childLists(el)) {
      const found = removeFromList(list, id);
      if (found) return found;
    }
  }
  return null;
}

export function removeElementFromDoc(doc: BmrDocument, id: string): boolean {
  for (const s of doc.sections) {
    if (removeFromList(s.elements, id)) return true;
  }
  return false;
}

export function updateElementInDoc(doc: BmrDocument, id: string, updater: (el: BmrElement) => void): boolean {
  const el = findElementInDoc(doc, id);
  if (!el) return false;
  updater(el);
  return true;
}

/** True if `id` refers to this element, one of its columns, or any descendant. */
export function elementContains(el: BmrElement, id: string): boolean {
  if (el.id === id) return true;
  if (el.type === 'columns') {
    for (const c of el.columns ?? []) {
      if (c.id === id) return true;
      if (findElement(c.elements ?? [], id)) return true;
    }
  }
  for (const list of childLists(el)) {
    if (findElement(list, id)) return true;
  }
  return false;
}

export function cloneWithNewIds(el: BmrElement): BmrElement {
  const copy = deepClone(el);
  const refresh = (e: BmrElement) => {
    e.id = uid('el');
    if (e.type === 'columns') {
      for (const c of e.columns ?? []) {
        c.id = uid('col');
        for (const child of c.elements ?? []) refresh(child);
      }
    } else if (e.type === 'container') {
      for (const child of e.elements ?? []) refresh(child);
    }
  };
  refresh(copy);
  return copy;
}

/** Locate the mutable element list a drop target points to (undefined container => section root). */
export function targetList(doc: BmrDocument, target: DropTarget): BmrElement[] | null {
  const section = doc.sections.find((s) => s.id === target.sectionId);
  if (!section) return null;
  if (!target.containerId) return section.elements;
  const container = findElement(section.elements, target.containerId);
  if (container) {
    if (container.type === 'container') return (container.elements ??= []);
    return null;
  }
  // containerId may be a column id inside a `columns` element
  const searchCols = (els: BmrElement[]): BmrElement[] | null => {
    for (const el of els) {
      if (el.type === 'columns') {
        for (const c of el.columns ?? []) {
          if (c.id === target.containerId) return (c.elements ??= []);
          const nested = searchCols(c.elements ?? []);
          if (nested) return nested;
        }
      } else if (el.type === 'container') {
        const nested = searchCols(el.elements ?? []);
        if (nested) return nested;
      }
    }
    return null;
  };
  return searchCols(section.elements);
}

export function applyDrop(
  doc: BmrDocument,
  payload: DropPayload,
  target: DropTarget,
): { doc: BmrDocument; newId?: string } {
  // Moving an element into itself/its descendant is not allowed.
  if (payload.kind === 'move') {
    const source = findElementInDoc(doc, payload.id);
    if (!source) return { doc };
    if (target.anchorId === payload.id) return { doc };
    if (target.containerId && elementContains(source, target.containerId)) return { doc };
    if (target.anchorId && elementContains(source, target.anchorId)) return { doc };
  }
  const next = deepClone(doc);
  let newEl: BmrElement;
  if (payload.kind === 'move') {
    const removed = removeElementFromDoc(next, payload.id);
    if (!removed) return { doc };
    // Re-fetch the moved element from the original doc (it was removed from the clone).
    const source = findElementInDoc(doc, payload.id)!;
    newEl = deepClone(source);
    // If the drop target disappeared with the moved element, abort.
    if (target.containerId && findElementInDoc(doc, target.containerId) && elementContains(source, target.containerId)) {
      return { doc };
    }
    if (!targetList(next, target)) return { doc };
  } else {
    newEl = createElement(payload.type, payload.preset ?? {}) as BmrElement;
  }
  const list = targetList(next, target);
  if (!list) return { doc };
  if (target.anchorId) {
    const idx = list.findIndex((e) => e.id === target.anchorId);
    if (idx >= 0) {
      const at = target.position === 'after' ? idx + 1 : idx;
      list.splice(at, 0, newEl);
      return { doc: next, newId: newEl.id };
    }
  }
  list.push(newEl);
  return { doc: next, newId: newEl.id };
}

function findParentList(elements: BmrElement[], id: string): BmrElement[] | null {
  const idx = elements.findIndex((e) => e.id === id);
  if (idx >= 0) return elements;
  for (const el of elements) {
    for (const list of childLists(el)) {
      const found = findParentList(list, id);
      if (found) return found;
    }
  }
  return null;
}

export function moveElementOrder(doc: BmrDocument, id: string, dir: -1 | 1): BmrDocument | null {
  const next = deepClone(doc);
  for (const s of next.sections) {
    const list = findParentList(s.elements, id);
    if (!list) continue;
    const idx = list.findIndex((e) => e.id === id);
    const target = idx + dir;
    if (target < 0 || target >= list.length) return null;
    [list[idx], list[target]] = [list[target], list[idx]];
    return next;
  }
  return null;
}

export function duplicateElementInDoc(doc: BmrDocument, id: string): { doc: BmrDocument; newId: string } | null {
  const next = deepClone(doc);
  for (const s of next.sections) {
    const list = findParentList(s.elements, id);
    if (!list) continue;
    const idx = list.findIndex((e) => e.id === id);
    if (idx < 0) continue;
    const copy = cloneWithNewIds(list[idx]);
    list.splice(idx + 1, 0, copy);
    return { doc: next, newId: copy.id };
  }
  return null;
}

export function appendElementsToSection(doc: BmrDocument, sectionId: string, elements: BmrElement[]): BmrDocument {
  const next = deepClone(doc);
  const section = next.sections.find((s) => s.id === sectionId);
  if (!section) return doc;
  section.elements.push(...elements);
  return next;
}

export function newSection(index: number): BmrSection {
  return {
    id: uid('sec'),
    key: `SECTION_${index + 1}`,
    title: `New Section ${index + 1}`,
    signatureMode: 'BOTH',
    signRoles: [
      { id: 'DONE_BY', label: 'Done By', userId: '' },
      { id: 'CHECKED_BY', label: 'Checked By', userId: '' },
    ],
    doneByUserId: '',
    checkedByUserId: '',
    hidden: false,
    pageBreakBefore: false,
    instructions: '',
    elements: [],
  };
}

export function cloneSectionWithNewIds(section: Record<string, any>): BmrSection {
  const copy = deepClone(section) as BmrSection;
  copy.id = uid('sec');
  copy.title = `${copy.title || 'Section'} (Copy)`;
  copy.key = copy.key ? `${copy.key}_COPY` : '';
  copy.elements = (copy.elements ?? []).map((el) => cloneWithNewIds(el as BmrElement));
  return copy;
}
