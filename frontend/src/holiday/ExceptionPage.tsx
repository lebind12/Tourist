import { ScreenTitle } from "./ScreenTitle";
import { ArrowRight, Clock3, Copy, TrainFront } from "lucide-react";
import { Button } from "../common/ui/controls";
import { Coast } from "./Coast";
import type { Failure } from "./data";

const copy = {
  expired: { Icon: Clock3, title: "입장 시간이 지났어요. 다시 줄을 서 주세요", summary: "예매에 다시 참여하려면 새 순번을 받아 주세요." },
  "other-window": { Icon: Copy, title: "이 입장권은 다른 창에서 쓰고 있어요", summary: "먼저 입장한 창에서 좌석 예매를 이어갈 수 있어요." },
  "sold-out": { Icon: TrainFront, title: "대상 열차 좌석이 모두 팔렸어요", summary: "다른 날짜의 운행편은 서비스 앱에서 확인할 수 있어요." },
};

export default function ExceptionPage({ failure, join, joining, error }: { failure: Failure; join: () => void; joining: boolean; error: string }) {
  const { Icon, title, summary } = copy[failure];
  return <section className="holiday-card holiday-exception">
    <Coast />
    <div><span className="holiday-icon"><Icon size={20} aria-hidden /></span><ScreenTitle>{title}</ScreenTitle><p>{summary}</p>
      {failure === "expired" ? <Button disabled={joining} onClick={join}>다시 줄 서기 <ArrowRight size={16} aria-hidden /></Button>
        : <a href="/" className="ui-button">서비스 앱으로 <ArrowRight size={16} aria-hidden /></a>}
      {error && <p className="holiday-error" role="alert">{error}</p>}
    </div>
  </section>;
}
