import { ChevronDown, SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import { Button } from "../common/ui/controls";
import type { Failure } from "./data";

export type DemoTarget = "admitted" | "seats" | "bus";

export default function DemoPanel({ canJoin, jump, fail }: { canJoin: boolean; jump: (target?: DemoTarget) => void; fail: (failure: Failure) => void }) {
  const [open, setOpen] = useState(false);
  function show(action: () => void) { setOpen(false); action(); }
  return <aside className="holiday-demo" aria-label="데모 조작 패널">
    {open && <div className="holiday-demo-controls" id="holiday-demo-controls">
      <Button variant="secondary" onClick={() => window.location.assign("/holiday/seollal-preview")}>카운트다운</Button>
      <Button variant="secondary" onClick={() => window.location.assign("/holiday/seollal")}>오픈</Button>
      <Button variant="secondary" disabled={!canJoin} onClick={() => show(() => jump())}>대기</Button>
      <Button variant="secondary" disabled={!canJoin} onClick={() => show(() => jump("admitted"))}>입장</Button>
      <Button variant="secondary" disabled={!canJoin} title="새 체험 계정으로 좌석 시연" onClick={() => show(() => jump("seats"))}>좌석</Button>
      <Button variant="secondary" disabled={!canJoin} title="새 체험 계정으로 버스 좌석 시연" onClick={() => show(() => jump("bus"))}>버스 배치도</Button>
      <Button variant="secondary" onClick={() => show(() => fail("expired"))}>입장권 만료</Button>
      <Button variant="secondary" onClick={() => show(() => fail("other-window"))}>다른 창 사용</Button>
      <Button variant="secondary" onClick={() => show(() => fail("sold-out"))}>매진</Button>
    </div>}
    <button type="button" className="holiday-demo-toggle" aria-expanded={open} aria-controls={open ? "holiday-demo-controls" : undefined} onClick={() => setOpen(!open)}>
      <SlidersHorizontal size={15} aria-hidden /> 데모 조작 <ChevronDown size={14} aria-hidden />
    </button>
  </aside>;
}
