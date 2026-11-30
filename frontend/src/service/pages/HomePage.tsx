import { developmentFeatures } from "../../common/development-features";
import { ArrowRight, Compass, Pause, Play, Search } from "lucide-react";
import { useReducedMotion } from "motion/react";
import { useRef, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { lodgingDemoPath } from "../lodging-demo";
import { useMember } from "../session";
import { useService } from "../state";

const recommendations = [
  { label: "요즘 뜨는 곳 · 해운대 82%", value: "해운대 해수욕장" },
  { label: "골목 산책 · 감천문화마을", value: "감천문화마을" },
  { label: "이번 달 한적한 곳 · 대릉원", value: "대릉원" },
  { label: "도심 전망 · 남산서울타워", value: "남산서울타워" },
];
const poster = "/landing/landing-poster.jpg";

export function HomePage() {
  const [params, setParams] = useSearchParams();
  const activeQuery = params.get("q") ?? "";
  const [draft, setDraft] = useState<string>();
  const [paused, setPaused] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const reduced = useReducedMotion();
  const member = useMember();
  const { openLogin } = useService();
  const query = draft ?? activeQuery;

  function focusSearch() { input.current?.focus(); }
  function updateSearch(value: string) {
    setDraft(undefined);
    setParams(value ? { q: value } : {}, { replace: true });
    focusSearch();
  }
  function select(value: string) {
    if (member) updateSearch(value);
    else openLogin(() => updateSearch(value), value ? "/?q=" + encodeURIComponent(value) : "/");
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    select(query.trim());
  }

  return <>
    <div className="landing-media" aria-hidden="true">
      {reduced ? <img src={poster} alt="" /> : <video ref={video} poster={poster} muted loop autoPlay playsInline
        onPause={() => setPaused(true)} onPlay={() => setPaused(false)}>
        <source src="/landing/landing.webm" type="video/webm" /><source src="/landing/landing.mp4" type="video/mp4" />
      </video>}
    </div>
    <div className="landing-search">
      <h1>어디로 떠나 볼까요?</h1>
      <form role="search" onSubmit={submit}>
        <Search size={20} aria-hidden />
        <input type="search" ref={input} aria-label="관광지 검색" value={query} readOnly={!member} autoComplete="off"
          placeholder="가고 싶은 관광지를 찾아보세요" onChange={(event) => setDraft(event.target.value)} onClick={() => { if (!member) openLogin(focusSearch); }}
          onKeyDown={(event) => {
            if (!member && event.key !== "Tab" && (event.key === "Enter" || event.key.length === 1)) {
              event.preventDefault();
              openLogin(focusSearch);
            }
          }} />
        <button type="submit" aria-label="검색"><ArrowRight size={21} aria-hidden /></button>
      </form>
      <div className="landing-recommendations" aria-label="추천 관광지">
        {recommendations.map(({ label, value }) => <button type="button" key={value} onClick={() => select(value)}><Compass size={13} aria-hidden />{label}</button>)}
        <Link to={lodgingDemoPath}>숙소 예약 데모 <ArrowRight size={13} aria-hidden /></Link>
      </div>
      {developmentFeatures && <Link to="/project" className="landing-project-link">프로젝트 문서 검색과 질문 <ArrowRight size={13} aria-hidden /></Link>}
    </div>
    {!reduced && <button type="button" className="service-icon-button landing-video-control" aria-label={paused ? "영상 재생" : "영상 일시정지"}
      onClick={() => {
        if (video.current?.paused) void video.current.play().catch(() => setPaused(true));
        else video.current?.pause();
      }}>{paused ? <Play size={17} aria-hidden /> : <Pause size={17} aria-hidden />}</button>}
    <small className="landing-attribution">OpenFreeMap © OpenMapTiles © OpenStreetMap</small>
  </>;
}
