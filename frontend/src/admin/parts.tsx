import { X } from "lucide-react";
import { useId, useLayoutEffect, useRef, type ReactNode } from "react";

export function PageTitle({ title, summary, children }: { title: string; summary: string; children?: ReactNode }) {
  return <header className="ops-page-title"><div><h1>{title}</h1><p>{summary}</p></div>{children}</header>;
}

export function CardTitle({ title, description, children }: { title: string; description?: string; children?: ReactNode }) {
  return <header className="ops-card-title"><div><h2>{title}</h2>{description && <p>{description}</p>}</div>{children}</header>;
}

export function Tag({ children, tone = "neutral" }: { children: ReactNode; tone?: string }) {
  return <span className="ops-tag" data-tone={tone}>{children}</span>;
}

export function LoadNotice({ kind, refresh }: { kind: string; refresh: () => void }) {
  if (kind === "loading") return <p className="ops-notice" role="status">불러오는 중…</p>;
  return <p className="ops-notice" role="status">정보를 불러오지 못했어요. <button className="ops-button" onClick={refresh}>다시 시도</button></p>;
}

export function Drawer({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  return <dialog className="ops-drawer" ref={dialog} aria-labelledby={id} onCancel={(event) => { event.preventDefault(); close(); }}>
    <header><h2 id={id}>{title}</h2><button className="ops-icon-button" aria-label="닫기" onClick={close}><X size={19} /></button></header>
    <div>{children}</div>
  </dialog>;
}
