import { X } from "lucide-react";
import { motion, useIsPresent } from "motion/react";
import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { Button } from "./controls";
import { immediateTransition, panelSpring, useReducedMotionPreference } from "../design/motion";

type FrameProps = { title: ReactNode; footer?: ReactNode; children: ReactNode };

export function Panel({ side, title, footer, children, onClose, focusKey }: FrameProps & {
  side: "left" | "right";
  onClose?: () => void;
  focusKey?: string;
}) {
  const titleId = useId();
  const reduced = useReducedMotionPreference();
  const present = useIsPresent();
  const heading = useRef<HTMLHeadingElement>(null);
  const offscreen = { x: side === "left" ? "-100%" : "100%" };
  useLayoutEffect(() => { if (present) heading.current?.focus({ preventScroll: true }); }, [present, focusKey]);
  return <motion.aside aria-labelledby={titleId} data-side={side} className="ui-panel" data-motion={reduced ? "instant" : "animated"}
    inert={!present}
    onKeyDown={(event) => {
      if (event.key === "Escape" && !event.defaultPrevented && onClose) { event.stopPropagation(); onClose(); }
    }}
    initial={reduced ? false : offscreen} animate={{ x: 0 }} exit={reduced ? { x: 0 } : offscreen}
    transition={reduced ? immediateTransition : panelSpring}>
    <header className="ui-frame-header">
      <h2 id={titleId} ref={heading} tabIndex={-1}>{title}</h2>
      {onClose && <CloseButton onClick={onClose} />}
    </header>
    <div className="ui-frame-body">{children}</div>
    {footer && <footer className="ui-frame-footer">{footer}</footer>}
  </motion.aside>;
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
  const reduced = useReducedMotionPreference();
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
    data-motion={reduced || variant === "modal" ? "instant" : "animated"}
    className={`ui-dialog ui-${variant}`}
    onCancel={(event) => {
      event.preventDefault();
      onClose();
    }}
    onClick={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}
  >
    <motion.div className="ui-dialog-frame" initial={variant === "sheet" && !reduced ? { y: "100%" } : false}
      animate={{ y: variant === "sheet" && !open && !reduced ? "100%" : 0 }}
      transition={reduced ? immediateTransition : panelSpring}>
      <header className="ui-frame-header">
        <h2 id={titleId}>{title}</h2>
        <CloseButton onClick={onClose} />
      </header>
      <div className="ui-frame-body">{children}</div>
      {footer && <footer className="ui-frame-footer">{footer}</footer>}
    </motion.div>
  </dialog>;
}

function CloseButton({ onClick }: { onClick: () => void }) {
  return <Button variant="text" aria-label="닫기" onClick={onClick}><X size={18} aria-hidden /></Button>;
}

export function Toast({ children }: { children: ReactNode }) {
  return <div role="status" className="ui-toast">{children}</div>;
}
