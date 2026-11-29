import { A2uiSurface, type ReactCatalogComponent } from "@a2ui/react";
import { basicCatalog, injectBasicCatalogStyles, MessageProcessor, type SurfaceModel } from "@a2ui/web_core/v1_0";
import { useEffect, useId, useRef, useState } from "react";
import type { ConsentAction, ConsentMessages } from "./api";

export default function ConsentDialog({ messages, busy, error, onAction }: {
  messages: ConsentMessages; busy: boolean; error: string; onAction: (value: ConsentAction) => void;
}) {
  const surfaceId = messages.find((message) => message.createSurface)?.createSurface?.surfaceId;
  const [surface, setSurface] = useState<SurfaceModel<ReactCatalogComponent>>();
  const [failed, setFailed] = useState(false);
  const [initialMessages] = useState(messages);
  const send = useRef(onAction);
  const dialog = useRef<HTMLDialogElement>(null);
  const label = useId();

  useEffect(() => { send.current = onAction; }, [onAction]);
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  useEffect(() => {
    injectBasicCatalogStyles();
    let active = true;
    const processor = new MessageProcessor<ReactCatalogComponent>([basicCatalog], (action) => {
      const source = action.sourceComponentId;
      if (!active || action.surfaceId !== surfaceId || (source !== "approve" && source !== "decline")
        || (action.name !== "lookup.approve" && action.name !== "lookup.decline")
        || action.name !== `lookup.${source}` || Object.keys(action.context).length > 0) return;
      send.current({ version: "1.0", action: {
        name: action.name, sourceComponentId: source, surfaceId, timestamp: action.timestamp, context: {},
      } });
    });
    const frames = initialMessages.map(({ version, createSurface, updateComponents }) => {
      if (createSurface && !updateComponents) return { version, createSurface };
      if (updateComponents && !createSurface) return { version, updateComponents };
      return null;
    });
    if (frames.some((frame) => frame === null)) {
      setFailed(true);
      return () => processor.dispose();
    }
    void processor.processMessagesAsync(frames.filter((frame) => frame !== null)).then(() => {
      if (!active) return;
      const next = surfaceId ? processor.getSurface(surfaceId) : undefined;
      if (next) setSurface(next);
      else setFailed(true);
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; processor.dispose(); };
  }, [initialMessages, surfaceId]);

  function decline() {
    if (busy || !surfaceId) return;
    onAction({ version: "1.0", action: {
      name: "lookup.decline", surfaceId, sourceComponentId: "decline", timestamp: new Date().toISOString(), context: {},
    } });
  }

  return <dialog ref={dialog} className="support-consent" aria-labelledby={label}
    onKeyDown={(event) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      event.preventDefault();
      decline();
    }}
    onCancel={(event) => { event.preventDefault(); decline(); }}>
    <div className="support-consent-heading">
      <h2 id={label}>예약 조회 동의</h2>
      <button type="button" aria-label="동의 카드 닫기" disabled={busy} onClick={decline}>×</button>
    </div>
    {error && <p role="alert" className="support-error">{error}</p>}
    {surface ? <fieldset disabled={busy} aria-busy={busy}><A2uiSurface surface={surface} /></fieldset>
      : <p role="status">{failed ? "동의 화면을 표시할 수 없어요." : "동의 화면을 불러오는 중이에요."}</p>}
  </dialog>;
}
