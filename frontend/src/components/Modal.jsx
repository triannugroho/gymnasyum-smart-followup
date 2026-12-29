import { useEffect, useId, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import useI18n from '../i18n/useI18n.js';
import '../assets/styles/shared/Modal.css';

function Modal({
  open,
  title,
  onClose,
  children,
  actions,
  size = 'medium',
  closeDisabled = false,
  showCancel = true,
  cancelLabel = 'Batal',
  className = '',
}) {
  const { t } = useI18n();
  const titleId = useId();
  const backdropRef = useRef(null);
  const dialogRef = useRef(null);
  const closeButtonRef = useRef(null);
  const onCloseRef = useRef(onClose);
  const closeDisabledRef = useRef(closeDisabled);

  useEffect(() => {
    onCloseRef.current = onClose;
    closeDisabledRef.current = closeDisabled;
  }, [onClose, closeDisabled]);

  useLayoutEffect(() => {
    if (!open || !backdropRef.current) return;

    const themeRoot = document.querySelector(
      '.admin-layout, .customer-layout, .spv-layout, .staff-layout, .login-page',
    );
    if (!themeRoot) return;

    const theme = window.getComputedStyle(themeRoot);
    backdropRef.current.style.colorScheme = theme.colorScheme;
    const themeProperties = [
      '--workspace-background',
      '--sidebar-background',
      '--bg-primary',
      '--bg-secondary',
      '--bg-card',
      '--bg-elevated',
      '--bg-input',
      '--bg-hover',
      '--text-primary',
      '--text-secondary',
      '--border-color',
      '--accent-color',
      '--accent-fill',
      '--accent-ink',
      '--accent-text',
      '--text-on-accent',
      '--accent-hover',
      '--success-color',
      '--warning-color',
      '--danger-color',
      '--danger-solid',
      '--danger-text-on-solid',
      '--info-color',
      '--status-success-bg',
      '--status-success-border',
      '--status-success-text',
      '--status-warning-bg',
      '--status-warning-border',
      '--status-warning-text',
      '--status-danger-bg',
      '--status-danger-border',
      '--status-danger-text',
      '--shadow-color',
      '--overlay-color',
    ];

    themeProperties.forEach((property) => {
      const value = theme.getPropertyValue(property).trim();
      if (value) backdropRef.current.style.setProperty(property, value);
    });
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;

    const previousFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeButtonRef.current?.focus();

    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && !closeDisabledRef.current) {
        event.preventDefault();
        onCloseRef.current?.();
        return;
      }

      if (event.key !== 'Tab') return;
      const focusableElements = dialogRef.current?.querySelectorAll(
        'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
      );
      if (!focusableElements?.length) return;

      const firstElement = focusableElements[0];
      const lastElement = focusableElements[focusableElements.length - 1];
      if (event.shiftKey && document.activeElement === firstElement) {
        event.preventDefault();
        lastElement.focus();
      } else if (!event.shiftKey && document.activeElement === lastElement) {
        event.preventDefault();
        firstElement.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus?.();
    };
  }, [open]);

  if (!open) return null;

  return createPortal(
    <div
      ref={backdropRef}
      className="app-modal-backdrop"
      onMouseDown={(event) => {
        if (
          event.target === event.currentTarget
          && !closeDisabledRef.current
        ) {
          onCloseRef.current?.();
        }
      }}
    >
      <section
        ref={dialogRef}
        className={`app-modal app-modal--${size} ${className}`.trim()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <header className="app-modal__header">
          <h2 id={titleId}>{title}</h2>
          <button
            ref={closeButtonRef}
            className="app-modal__close"
            type="button"
            aria-label={t('Tutup')}
            onClick={() => onCloseRef.current?.()}
            disabled={closeDisabled}
          >
            ×
          </button>
        </header>
        <div className="app-modal__body">{children}</div>
        {(showCancel || actions) && (
          <footer className="app-modal__footer">
            {showCancel && (
              <button
                type="button"
                className="app-modal__cancel"
                onClick={() => onCloseRef.current?.()}
                disabled={closeDisabled}
              >
                {t(cancelLabel)}
              </button>
            )}
            <div className="app-modal__actions">{actions}</div>
          </footer>
        )}
      </section>
    </div>,
    document.body,
  );
}

export default Modal;
