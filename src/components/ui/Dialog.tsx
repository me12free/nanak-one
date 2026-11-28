"use client";

import { useEffect, useId, useRef } from "react";
import { IconClose } from "@/components/icons";

interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  tone?: "default" | "danger";
  dismissable?: boolean;
}

export function Dialog({ open, onClose, title, description, children, footer, tone = "default", dismissable = true }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) {
      el.showModal();
      const first = el.querySelector<HTMLElement>("[data-autofocus], input, textarea, select");
      first?.focus();
    } else if (!open && el.open) {
      el.close();
    }
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      onCancel={(e) => {
        e.preventDefault();
        if (dismissable) onClose();
      }}
      className="m-0 h-dvh max-h-none w-full max-w-none bg-transparent p-0 backdrop:bg-[var(--overlay)] md:m-auto md:h-auto md:max-h-[90dvh] md:w-[480px]"
    >
      {open && (
        <div
          className={`enter-dialog flex h-full flex-col bg-surface text-text md:h-auto md:max-h-[90dvh] md:rounded-xl md:shadow-e3 ${tone === "danger" ? "md:border-t-4 md:border-danger" : ""}`}
        >
          <div className="flex items-start gap-3 border-b border-line px-5 pb-4 pt-5">
            <div className="min-w-0 flex-1">
              <h2 id={titleId} className="text-lg font-bold">
                {title}
              </h2>
              {description && (
                <div id={descId} className="mt-1 text-[0.9375rem] text-muted">
                  {description}
                </div>
              )}
            </div>
            {dismissable && (
              <button type="button" onClick={onClose} aria-label="Close" className="btn btn-ghost -mr-2 -mt-2 w-11 px-0">
                <IconClose size={20} />
              </button>
            )}
          </div>
          <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
          {footer && <div className="flex flex-col-reverse gap-2 border-t border-line px-5 py-4 md:flex-row md:justify-end">{footer}</div>}
        </div>
      )}
    </dialog>
  );
}
