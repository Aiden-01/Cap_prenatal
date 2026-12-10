import { useId, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";

const FOCUSABLE = "button:not([disabled]), input:not([disabled]):not([type='hidden']), select:not([disabled]), textarea:not([disabled]), a[href], summary, [tabindex]:not([tabindex='-1'])";

export default function SeguimientoMpDialog({
  title,
  description,
  icon: Icon,
  children,
  onClose,
  busy = false,
  initialFocusRef,
  returnFocusRef,
}) {
  const titleId = useId();
  const descriptionId = useId();
  const dialog = useRef(null);
  const closeAction = useRef(onClose);
  const busyState = useRef(busy);
  const restoreFrame = useRef(null);

  useLayoutEffect(() => {
    closeAction.current = onClose;
    busyState.current = busy;
  }, [onClose, busy]);

  useLayoutEffect(() => {
    if (restoreFrame.current !== null) cancelAnimationFrame(restoreFrame.current);
    const panel = dialog.current;
    const previousFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    function focusable() {
      return Array.from(panel.querySelectorAll(FOCUSABLE)).filter((element) => !element.closest("[hidden], [inert]"));
    }

    (initialFocusRef?.current || focusable()[0] || panel).focus();

    function keepFocus(event) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (!busyState.current) closeAction.current?.();
      }
      if (event.key !== "Tab") return;
      const elements = focusable();
      const first = elements[0];
      const last = elements.at(-1);
      if (!first) {
        event.preventDefault();
        panel.focus();
      } else if (!elements.includes(document.activeElement) || (event.shiftKey && document.activeElement === first)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", keepFocus, true);
    return () => {
      document.removeEventListener("keydown", keepFocus, true);
      document.body.style.overflow = previousOverflow;
      restoreFrame.current = requestAnimationFrame(() => {
        const target = returnFocusRef?.current || previousFocus;
        const activeDialog = document.querySelector(".mp-dialog[aria-modal='true']");
        if (target?.isConnected && (!activeDialog || activeDialog.contains(target))) target.focus();
      });
    };
  }, [initialFocusRef, returnFocusRef]);

  return createPortal(
    <div className="mp-dialog-backdrop">
      <section
        ref={dialog}
        className="mp-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        aria-busy={busy || undefined}
        tabIndex={-1}
      >
        {Icon && <span className="mp-dialog-icon" aria-hidden="true"><Icon size={22} /></span>}
        <h2 id={titleId}>{title}</h2>
        {description && <p id={descriptionId}>{description}</p>}
        {children}
      </section>
    </div>,
    document.body,
  );
}
