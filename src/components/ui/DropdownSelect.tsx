import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { cn } from '../../lib/utils';
import {
  BORDER,
  CONTROL_HEIGHT,
  FOCUS,
  INTERACTIVE,
  RADIUS,
  SHADOW,
  SPACING,
  SURFACE,
  TRANSITION,
} from '../../styles/tokens';

export interface DropdownSelectOption<T extends string = string> {
  value: T;
  label: string;
  disabled?: boolean;
}

export interface DropdownSelectProps<T extends string = string> {
  id?: string;
  options: DropdownSelectOption<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  triggerClassName?: string;
  menuClassName?: string;
}

interface MenuPlacementState {
  placement: 'bottom' | 'top';
  maxHeight: number;
}

const DEFAULT_MENU_MAX_HEIGHT = 240;
// 4px trigger gap (mt-1 / mb-1) + 8px viewport clearance = 12px margin from trigger edge
const VIEWPORT_MARGIN_PX = 12;

export function DropdownSelect<T extends string = string>({
  id,
  options,
  value,
  onChange,
  ariaLabel,
  ariaLabelledBy,
  placeholder = 'Select…',
  disabled = false,
  className,
  triggerClassName,
  menuClassName,
}: DropdownSelectProps<T>) {
  const generatedId = useId();
  const triggerId = id || `dropdown-select-${generatedId.replace(/:/g, '')}`;
  const listboxId = `${triggerId}-listbox`;

  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listboxRef = useRef<HTMLDivElement>(null);
  const optionRefs = useRef<Array<HTMLDivElement | null>>([]);
  const wasOpenRef = useRef(false);
  const highlightedIndexRef = useRef<number>(-1);
  const typeaheadQueryRef = useRef('');
  const typeaheadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const resetTypeahead = React.useCallback(() => {
    typeaheadQueryRef.current = '';
    if (typeaheadTimerRef.current !== null) {
      clearTimeout(typeaheadTimerRef.current);
      typeaheadTimerRef.current = null;
    }
  }, []);

  const [isOpen, setIsOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState<number>(-1);
  const [menuState, setMenuState] = useState<MenuPlacementState>({
    placement: 'bottom',
    maxHeight: DEFAULT_MENU_MAX_HEIGHT,
  });

  const updateHighlightedIndex = React.useCallback((nextIdx: number) => {
    highlightedIndexRef.current = nextIdx;
    setHighlightedIndex(nextIdx);
    if (nextIdx >= 0) {
      optionRefs.current[nextIdx]?.scrollIntoView?.({ block: 'nearest' });
    }
  }, []);

  const selectedIndex = options.findIndex((opt) => opt.value === value);
  const selectedOption = selectedIndex >= 0 ? options[selectedIndex] : undefined;

  const findEnabledIndex = React.useCallback(
    (startIndex: number, step: 1 | -1): number => {
      if (options.length === 0) return -1;
      for (let offset = 1; offset <= options.length; offset++) {
        const idx = (startIndex + offset * step + options.length) % options.length;
        if (!options[idx]?.disabled) {
          return idx;
        }
      }
      return -1;
    },
    [options]
  );

  const getInitialHighlightIndex = React.useCallback(
    (direction: 'first' | 'last' | 'selected' = 'selected'): number => {
      if (options.length === 0) return -1;
      if (
        direction === 'selected' &&
        selectedIndex >= 0 &&
        !options[selectedIndex]?.disabled
      ) {
        return selectedIndex;
      }
      if (direction === 'last') {
        return findEnabledIndex(0, -1);
      }
      return findEnabledIndex(-1, 1);
    },
    [options, selectedIndex, findEnabledIndex]
  );

  const updateMenuPosition = React.useCallback(() => {
    const triggerEl = triggerRef.current;
    if (!triggerEl || typeof window === 'undefined') return;
    const rect = triggerEl.getBoundingClientRect();
    const viewportHeight = window.innerHeight || 0;
    if (viewportHeight <= 0 || (rect.height === 0 && rect.bottom === 0 && rect.top === 0)) {
      setMenuState({ placement: 'bottom', maxHeight: DEFAULT_MENU_MAX_HEIGHT });
      return;
    }

    const spaceBelow = Math.max(0, viewportHeight - rect.bottom - VIEWPORT_MARGIN_PX);
    const spaceAbove = Math.max(0, rect.top - VIEWPORT_MARGIN_PX);
    const openUpward = spaceBelow < DEFAULT_MENU_MAX_HEIGHT && spaceAbove > spaceBelow;
    const availableSpace = openUpward ? spaceAbove : spaceBelow;
    const clampedMaxHeight = Math.min(DEFAULT_MENU_MAX_HEIGHT, availableSpace);

    setMenuState({
      placement: openUpward ? 'top' : 'bottom',
      maxHeight: clampedMaxHeight,
    });
  }, []);

  useLayoutEffect(() => {
    if (!isOpen) return;
    updateMenuPosition();
  }, [isOpen, options.length, updateMenuPosition]);

  useEffect(() => {
    if (!isOpen) return;
    const handleViewportChange = () => updateMenuPosition();
    window.addEventListener('resize', handleViewportChange);
    window.addEventListener('scroll', handleViewportChange, { passive: true, capture: true });
    return () => {
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('scroll', handleViewportChange, true);
    };
  }, [isOpen, updateMenuPosition]);

  useEffect(() => {
    if (!isOpen) {
      wasOpenRef.current = false;
      resetTypeahead();
      return;
    }

    if (!wasOpenRef.current) {
      wasOpenRef.current = true;
      const targetIdx =
        highlightedIndexRef.current >= 0 && !options[highlightedIndexRef.current]?.disabled
          ? highlightedIndexRef.current
          : getInitialHighlightIndex('selected');
      if (targetIdx !== highlightedIndexRef.current || targetIdx !== highlightedIndex) {
        updateHighlightedIndex(targetIdx);
      }
      listboxRef.current?.focus();
    }
  }, [isOpen, highlightedIndex, options, getInitialHighlightIndex, updateHighlightedIndex]);

  useEffect(() => {
    if (!isOpen) return;

    const handleOutsideInteraction = (event: MouseEvent) => {
      const container = containerRef.current;
      if (container && !container.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handleOutsideInteraction);
    document.addEventListener('click', handleOutsideInteraction);
    return () => {
      document.removeEventListener('mousedown', handleOutsideInteraction);
      document.removeEventListener('click', handleOutsideInteraction);
    };
  }, [isOpen]);

  useEffect(() => resetTypeahead, [resetTypeahead]);

  const closeAndRestoreFocus = () => {
    resetTypeahead();
    setIsOpen(false);
    triggerRef.current?.focus();
  };

  const openMenu = (direction: 'first' | 'last' | 'selected' = 'selected') => {
    if (disabled || options.length === 0) return;
    resetTypeahead();
    updateHighlightedIndex(getInitialHighlightIndex(direction));
    setIsOpen(true);
  };

  const selectOption = (opt: DropdownSelectOption<T>) => {
    if (opt.disabled) return;
    if (opt.value !== value) {
      onChange(opt.value);
    }
    resetTypeahead();
    setIsOpen(false);
    triggerRef.current?.focus();
  };

  const moveHighlight = (step: 1 | -1) => {
    const currentIdx = highlightedIndexRef.current;
    const base = currentIdx >= 0 ? currentIdx : selectedIndex >= 0 ? selectedIndex : -1;
    const nextIdx = findEnabledIndex(base, step);
    if (nextIdx >= 0) {
      updateHighlightedIndex(nextIdx);
    }
  };

  const handleTriggerKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled || isOpen) return;

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      openMenu('selected');
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      openMenu('last');
    }
  };

  const handleListboxKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (disabled || !isOpen) return;

    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        moveHighlight(1);
        break;
      case 'ArrowUp':
        event.preventDefault();
        moveHighlight(-1);
        break;
      case 'Home': {
        event.preventDefault();
        const firstIdx = findEnabledIndex(-1, 1);
        if (firstIdx >= 0) {
          updateHighlightedIndex(firstIdx);
        }
        break;
      }
      case 'End': {
        event.preventDefault();
        const lastIdx = findEnabledIndex(0, -1);
        if (lastIdx >= 0) {
          updateHighlightedIndex(lastIdx);
        }
        break;
      }
      case 'Enter':
      case ' ': {
        if (event.key === ' ' && typeaheadQueryRef.current.length > 0) {
          event.preventDefault();
          const query = `${typeaheadQueryRef.current} `;
          typeaheadQueryRef.current = query;
          if (typeaheadTimerRef.current !== null) {
            clearTimeout(typeaheadTimerRef.current);
          }
          typeaheadTimerRef.current = setTimeout(() => {
            typeaheadQueryRef.current = '';
            typeaheadTimerRef.current = null;
          }, 500);
          const start = highlightedIndexRef.current >= 0 ? highlightedIndexRef.current : -1;
          for (let offset = 1; offset <= options.length; offset++) {
            const idx = (start + offset) % options.length;
            const opt = options[idx];
            if (opt && !opt.disabled && opt.label.trim().toLowerCase().startsWith(query)) {
              updateHighlightedIndex(idx);
              break;
            }
          }
          break;
        }
        event.preventDefault();
        const activeIdx = highlightedIndexRef.current;
        const activeOpt = activeIdx >= 0 ? options[activeIdx] : selectedOption;
        if (activeOpt && !activeOpt.disabled) {
          selectOption(activeOpt);
        } else {
          closeAndRestoreFocus();
        }
        break;
      }
      case 'Escape':
        event.preventDefault();
        event.stopPropagation();
        closeAndRestoreFocus();
        break;
      case 'Tab':
        resetTypeahead();
        setIsOpen(false);
        break;
      default: {
        if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
          event.preventDefault();
          const char = event.key.toLowerCase();
          const nextQuery = `${typeaheadQueryRef.current}${char}`;
          typeaheadQueryRef.current = nextQuery;
          if (typeaheadTimerRef.current !== null) {
            clearTimeout(typeaheadTimerRef.current);
          }
          typeaheadTimerRef.current = setTimeout(() => {
            typeaheadQueryRef.current = '';
            typeaheadTimerRef.current = null;
          }, 500);

          const start = highlightedIndexRef.current >= 0 ? highlightedIndexRef.current : -1;
          let matchIdx = -1;
          for (let offset = 1; offset <= options.length; offset++) {
            const idx = (start + offset) % options.length;
            const opt = options[idx];
            if (opt && !opt.disabled && opt.label.trim().toLowerCase().startsWith(nextQuery)) {
              matchIdx = idx;
              break;
            }
          }
          if (matchIdx === -1 && nextQuery.length > 1 && new Set(nextQuery).size === 1) {
            for (let offset = 1; offset <= options.length; offset++) {
              const idx = (start + offset) % options.length;
              const opt = options[idx];
              if (opt && !opt.disabled && opt.label.trim().toLowerCase().startsWith(char)) {
                matchIdx = idx;
                break;
              }
            }
          }
          if (matchIdx >= 0) {
            updateHighlightedIndex(matchIdx);
          }
        }
        break;
      }
    }
  };

  const activeDescendantId =
    isOpen && highlightedIndex >= 0 ? `${listboxId}-opt-${highlightedIndex}` : undefined;

  return (
    <div
      ref={containerRef}
      className={cn('relative w-full', className)}
    >
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabel ? undefined : ariaLabelledBy}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={isOpen ? listboxId : undefined}
        onKeyDown={handleTriggerKeyDown}
        onClick={() => {
          if (disabled) return;
          if (isOpen) {
            closeAndRestoreFocus();
          } else {
            openMenu('selected');
          }
        }}
        className={cn(
          'w-full flex items-center justify-between gap-2 px-3 border text-left font-mono text-xs text-white cursor-pointer select-none',
          SURFACE.subtle,
          BORDER.interactive,
          RADIUS.button,
          CONTROL_HEIGHT.lg,
          'md:min-h-[40px] md:h-10',
          TRANSITION.colors,
          FOCUS.visible,
          isOpen && 'border-orange-500/60 bg-zinc-900/80',
          disabled && INTERACTIVE.disabled,
          triggerClassName
        )}
      >
        <span className="truncate">{selectedOption ? selectedOption.label : placeholder}</span>
        <ChevronDown
          size={14}
          aria-hidden="true"
          className={cn(
            'shrink-0 text-zinc-400',
            TRANSITION.transform,
            isOpen && 'rotate-180 text-zinc-200'
          )}
        />
      </button>

      {isOpen && (
        <div
          ref={listboxRef}
          id={listboxId}
          role="listbox"
          tabIndex={0}
          aria-label={ariaLabel || 'Options'}
          aria-labelledby={ariaLabel ? undefined : ariaLabelledBy}
          aria-activedescendant={activeDescendantId}
          onKeyDown={handleListboxKeyDown}
          style={{ maxHeight: `${menuState.maxHeight}px` }}
          className={cn(
            'absolute left-0 right-0 z-50 border p-1 overflow-y-auto custom-scrollbar space-y-0.5',
            menuState.placement === 'top' ? 'bottom-full mb-1' : 'top-full mt-1',
            SURFACE.elevated,
            BORDER.strong,
            RADIUS.button,
            SHADOW.elevation,
            FOCUS.visible,
            menuClassName
          )}
        >
          {options.map((opt, idx) => {
            const isSelected = opt.value === value;
            const isHighlighted = idx === highlightedIndex;
            const optionId = `${listboxId}-opt-${idx}`;

            return (
              <div
                key={opt.value}
                ref={(el) => {
                  optionRefs.current[idx] = el;
                }}
                id={optionId}
                role="option"
                aria-selected={isSelected}
                aria-disabled={opt.disabled || undefined}
                onMouseEnter={() => {
                  if (!opt.disabled) updateHighlightedIndex(idx);
                }}
                onClick={() => {
                  if (!opt.disabled) selectOption(opt);
                }}
                className={cn(
                  'w-full flex items-center justify-between gap-2 text-left font-mono text-xs cursor-pointer select-none',
                  SPACING.compact,
                  CONTROL_HEIGHT.lg,
                  'md:min-h-[36px] md:h-auto',
                  RADIUS.badge,
                  TRANSITION.colors,
                  isSelected
                    ? 'bg-zinc-800 text-white font-bold'
                    : isHighlighted
                    ? cn('bg-zinc-800/60 text-white', INTERACTIVE.hover)
                    : cn('text-zinc-300', INTERACTIVE.hover),
                  isHighlighted && 'ring-1 ring-inset ring-orange-500/50',
                  opt.disabled && INTERACTIVE.disabled
                )}
              >
                <span className="truncate">{opt.label}</span>
                {isSelected && (
                  <Check size={14} aria-hidden="true" className="shrink-0 text-orange-400" />
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
