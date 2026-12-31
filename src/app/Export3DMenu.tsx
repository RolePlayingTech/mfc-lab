import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { TranslationDictionary } from '../i18n/types.ts';

export type Export3DFormat = 'stl' | 'obj';

export interface Export3DMenuProps {
  readonly use2D: boolean;
  readonly webglSupported: boolean;
  readonly exportBlocked: boolean;
  readonly blockedReason: string;
  readonly onExportFormat: (format: Export3DFormat) => boolean;
  readonly onSwitchTo3D?: () => void;
  readonly t: TranslationDictionary;
}

/**
 * Single accessible 3D hardware export menu consolidating STL (.stl) and OBJ (.obj)
 * behind one toolbar trigger (Issue #64 Part C & #33).
 *
 * Preserves canonical frozen schematic-hardware export semantics, explicit non-fabrication
 * CAD warning, 2D / WebGL-unavailable explanation, and actionable error/retry states.
 */
export function Export3DMenu({
  use2D,
  webglSupported,
  exportBlocked,
  blockedReason,
  onExportFormat,
  onSwitchTo3D,
  t,
}: Export3DMenuProps) {
  const [open, setOpen] = useState(false);
  const [menuAlign, setMenuAlign] = useState<'left' | 'right'>('left');
  const [localError, setLocalError] = useState<{
    readonly format: Export3DFormat;
    readonly message: string;
  } | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  const vm = t.visualModes;
  const unavailable2D = use2D && webglSupported;
  const unavailableWebgl = !webglSupported;
  const formatActionsDisabled = exportBlocked || use2D || !webglSupported;

  const closeMenu = useCallback((restoreFocus: boolean) => {
    setOpen(false);
    if (restoreFocus) {
      triggerRef.current?.focus();
    }
  }, []);

  useEffect(() => {
    if (!open || typeof window === 'undefined') return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeMenu(true);
        return;
      }

      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
        const items = Array.from(
          menuRef.current?.querySelectorAll<HTMLButtonElement>(
            'button[role="menuitem"]:not(:disabled)'
          ) ?? []
        );
        if (items.length === 0) return;
        e.preventDefault();
        const activeIdx = items.findIndex((el) => el === document.activeElement);
        let nextIdx: number;
        if (e.key === 'Home') {
          nextIdx = 0;
        } else if (e.key === 'End') {
          nextIdx = items.length - 1;
        } else if (e.key === 'ArrowDown') {
          nextIdx = activeIdx >= 0 ? (activeIdx + 1) % items.length : 0;
        } else {
          nextIdx = activeIdx > 0 ? activeIdx - 1 : items.length - 1;
        }
        items[nextIdx]?.focus();
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && containerRef.current && !containerRef.current.contains(target)) {
        setOpen(false);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [open, closeMenu]);

  const dispatchFormat = (format: Export3DFormat) => {
    if (formatActionsDisabled) return;
    setLocalError(null);
    try {
      const started = onExportFormat(format);
      if (!started) {
        setLocalError({ format, message: vm.export3DErrorNotReady });
        return;
      }
      closeMenu(true);
    } catch {
      setLocalError({ format, message: vm.export3DErrorNotReady });
    }
  };

  return (
    <div ref={containerRef} className={`export-3d-menu-wrap${open ? ' is-open' : ''}`}>
      <button
        ref={triggerRef}
        type="button"
        className={`btn-small export-3d-trigger${open ? ' active' : ''}`}
        data-testid="export-3d-menu-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={vm.export3DMenuAria}
        onClick={() => {
          setOpen((prev) => {
            const next = !prev;
            if (
              next &&
              typeof window !== 'undefined' &&
              triggerRef.current &&
              typeof triggerRef.current.getBoundingClientRect === 'function'
            ) {
              const triggerRect = triggerRef.current.getBoundingClientRect();
              const boundaryEl =
                typeof containerRef.current?.closest === 'function'
                  ? containerRef.current.closest('.viewport-area')
                  : null;
              const boundaryRect = boundaryEl?.getBoundingClientRect();
              const rightEdge = boundaryRect ? boundaryRect.right : window.innerWidth;
              const leftEdge = boundaryRect ? boundaryRect.left : 0;
              const spaceRight = rightEdge - triggerRect.left;
              const spaceLeft = triggerRect.right - leftEdge;
              setMenuAlign(spaceRight >= 316 || spaceRight >= spaceLeft ? 'left' : 'right');
            }
            return next;
          });
          setLocalError(null);
        }}
      >
        <span>{vm.export3DMenu}</span>
        <span aria-hidden="true">{open ? '▴' : '▾'}</span>
      </button>

      {open && (
        <div
          ref={menuRef}
          id={menuId}
          className={`export-3d-menu align-${menuAlign}`}
          role="menu"
          aria-label={vm.export3DMenuAria}
          data-testid="export-3d-menu"
        >
          <div className="export-3d-options">
            <button
              type="button"
              role="menuitem"
              className="export-3d-option"
              data-testid="export-stl-btn"
              disabled={formatActionsDisabled}
              onClick={() => dispatchFormat('stl')}
            >
              <strong>STL (.stl)</strong>
              <span>{vm.exportStlDesc}</span>
            </button>

            <button
              type="button"
              role="menuitem"
              className="export-3d-option"
              data-testid="export-obj-btn"
              disabled={formatActionsDisabled}
              onClick={() => dispatchFormat('obj')}
            >
              <strong>OBJ (.obj)</strong>
              <span>{vm.exportObjDesc}</span>
            </button>
          </div>

          {unavailableWebgl && (
            <div className="export-3d-notice" role="status" data-testid="export-3d-unavailable">
              {vm.export3DUnavailableWebgl}
            </div>
          )}

          {unavailable2D && (
            <div className="export-3d-notice" role="status" data-testid="export-3d-unavailable">
              <span>{vm.export3DUnavailable2D}</span>
              {onSwitchTo3D && (
                <button
                  type="button"
                  className="btn-small"
                  data-testid="export-3d-switch-3d-btn"
                  onClick={() => {
                    onSwitchTo3D();
                    setLocalError(null);
                  }}
                >
                  {vm.export3DSwitchTo3D}
                </button>
              )}
            </div>
          )}

          {!unavailableWebgl && !unavailable2D && exportBlocked && (
            <div className="export-3d-notice" role="status" data-testid="export-3d-blocked">
              {blockedReason}
            </div>
          )}

          {localError && (
            <div className="export-3d-error" role="alert" data-testid="export-3d-menu-error">
              <span>{localError.message}</span>
              <div className="export-3d-error-actions">
                <button
                  type="button"
                  className="btn-small"
                  data-testid="export-3d-retry-btn"
                  onClick={() => dispatchFormat(localError.format)}
                >
                  {vm.export3DErrorRetry}
                </button>
                <button
                  type="button"
                  className="btn-small"
                  onClick={() => setLocalError(null)}
                >
                  {vm.export3DDismissError}
                </button>
              </div>
            </div>
          )}

          <p className="export-3d-disclaimer" data-testid="export-3d-disclaimer">
            {vm.export3DDisclaimer}
          </p>
        </div>
      )}
    </div>
  );
}
