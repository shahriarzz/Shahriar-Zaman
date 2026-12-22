import { useCallback, useEffect, useRef } from 'react';
import { SetLog } from '../../types/fitness';
import { SetInputField, SetInputFocusTarget } from './SessionSetRow';

interface UseSessionFocusManagerOptions {
  expandedExId: string | null;
  setExpandedExId: (id: string | null) => void;
  sessionSets: Record<string, SetLog[]>;
  activeRoutineId: string | undefined;
}

export function useSessionFocusManager({
  expandedExId,
  setExpandedExId,
  sessionSets,
  activeRoutineId,
}: UseSessionFocusManagerOptions) {
  const inputRegistryRef = useRef<Map<string, HTMLInputElement>>(new Map());
  const pendingFocusRef = useRef<(SetInputFocusTarget & { token: number }) | null>(null);
  const focusTokenRef = useRef<number>(0);
  const expandedExIdRef = useRef(expandedExId);
  expandedExIdRef.current = expandedExId;

  const cancelPendingFocus = useCallback(() => {
    focusTokenRef.current += 1;
    pendingFocusRef.current = null;
  }, []);

  const registerInput = useCallback(
    (assignmentKey: string, setKey: string, field: SetInputField, el: HTMLInputElement | null) => {
      const key = `${assignmentKey}:${setKey}:${field}`;
      if (el) {
        inputRegistryRef.current.set(key, el);
      } else {
        inputRegistryRef.current.delete(key);
      }
    },
    []
  );

  const requestFocus = useCallback(
    (target: SetInputFocusTarget) => {
      const token = ++focusTokenRef.current;
      const key = `${target.assignmentKey}:${target.setKey}:${target.field}`;

      if (expandedExIdRef.current === target.assignmentKey) {
        const el = inputRegistryRef.current.get(key);
        if (el && el.isConnected && !el.disabled) {
          pendingFocusRef.current = null;
          el.focus();
          return;
        }
      }

      pendingFocusRef.current = { token, ...target };
      if (expandedExIdRef.current !== target.assignmentKey) {
        setExpandedExId(target.assignmentKey);
      }
    },
    [setExpandedExId]
  );

  useEffect(() => {
    const pending = pendingFocusRef.current;
    if (!pending) return;

    if (pending.token !== focusTokenRef.current) {
      pendingFocusRef.current = null;
      return;
    }

    if (expandedExId !== pending.assignmentKey) return;

    const currentSets = sessionSets[pending.assignmentKey] || [];
    const targetStillExists = currentSets.some((s, idx) => (s.id || String(idx)) === pending.setKey);
    if (!targetStillExists) {
      pendingFocusRef.current = null;
      return;
    }

    const key = `${pending.assignmentKey}:${pending.setKey}:${pending.field}`;
    const el = inputRegistryRef.current.get(key);
    if (el && el.isConnected && !el.disabled) {
      pendingFocusRef.current = null;
      el.focus();
    }
  }, [expandedExId, sessionSets]);

  useEffect(() => {
    cancelPendingFocus();
  }, [activeRoutineId, cancelPendingFocus]);

  return {
    cancelPendingFocus,
    registerInput,
    requestFocus,
  };
}
