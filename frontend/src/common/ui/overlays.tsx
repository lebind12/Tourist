import { X } from "lucide-react";
import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { Button } from "./controls";

type FrameProps = { title: ReactNode; footer?: ReactNode; children: ReactNode };

export function Panel({ side, title, footer, children, onClose }: FrameProps & {
  side: "left" | "right";
  onClose?: () => void;
}) {
  const titleId = useId();
  return <aside aria-labelledby={titleId} data-side={side} className="ui-panel">
    <header className="ui-frame-header">
      <h2 id={titleId}>{title}</h2>
      {onClose && <CloseButton onClick={onClose} />}
    </header>
    <div className="ui-frame-body">{children}</div>
    {footer && <footer className="ui-frame-footer">{footer}</footer>}
  </aside>;
}

type OverlayProps = FrameProps & { open: boolean; onClose: () => void };

export function Modal(props: OverlayProps) {
  return <Overlay {...props} variant="modal" />;
}

export function Sheet(props: OverlayProps) {
  return <Overlay {...props} variant="sheet" />;
}

function Overlay({ variant, title, open, onClose, children, footer }: OverlayProps & {
  variant: "modal" | "sheet";
}) {
  const titleId = useId();
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog || !open) return;
    dialog.showModal();
    return () => dialog.close();
  }, [open]);

  return <dialog
    ref={ref}
    aria-labelledby={titleId}
    className={`ui-dialog ui-${variant}`}
    onCancel={(event) => {
      event.preventDefault();
      onClose();
    }}
    onClick={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}
  >
    <div className="ui-dialog-frame">
      <header className="ui-frame-header">
        <h2 id={titleId}>{title}</h2>
        <CloseButton onClick={onClose} />
      </header>
      <div className="ui-frame-body">{children}</div>
      {footer && <footer className="ui-frame-footer">{footer}</footer>}
    </div>
  </dialog>;
}

function CloseButton({ onClick }: { onClick: () => void }) {
  return <Button variant="text" aria-label="닫기" onClick={onClick}><X size={18} aria-hidden /></Button>;
}

export function Toast({ children }: { children: ReactNode }) {
  return <div role="status" className="ui-toast">{children}</div>;
}
