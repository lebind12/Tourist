import { ArrowLeft, BedDouble, CalendarDays, MapPin, SlidersHorizontal } from "lucide-react";
import { useCallback, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { seoulCalendarDay } from "../../common/seoul-date";
import { Badge, EmptyImage, Panel, PhotoSlider, Tabs } from "../../common/ui";
import { CapacityNotice, retryAtCapacity, useRequestScope, type RunRequest } from "../bookings/booking-retry";
import { bookingApi, RequestFailure, requestData, shortDate, useBookingData, won } from "../bookings/data";
import { lodgingDemoPath } from "../lodging-demo";
import { useMember } from "../session";
import { useService } from "../state";
import { stayDetail, stayReviews } from "./api";
import { AddToPlan, type MapCart } from "./CartDock";
import { Counter } from "./MapFields";
import { dateOffset, defaultVisit, searchDate, type Stay, type StayDates, type StayFilters } from "./model";

const labels = { HOTEL: "호텔", MOTEL: "모텔", PENSION: "펜션", GUESTHOUSE: "게스트하우스" } as const;
const stayTypes = Object.keys(labels) as Stay["type"][];
const defaultMin = 0;
const defaultMax = 300000;

function StayPeriod({ values, setValues, clear = false, initiallyOpen = false }: {
  values: StayDates; setValues: (value: StayDates) => void; clear?: boolean; initiallyOpen?: boolean;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  const { checkIn, checkOut, guests } = values;
  const nights = checkIn && checkOut ? Math.round((Date.parse(checkOut) - Date.parse(checkIn)) / 86400000) : 0;
  return <div className="map-stay-period">
    <button className="map-date-button" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
      <CalendarDays size={15} aria-hidden />{nights ? shortDate(checkIn) + "–" + shortDate(checkOut) + " · " + nights + "박" : "체크인·체크아웃"}
    </button>
    <Counter label="인원" value={guests} suffix="명" onChange={(guests) => setValues({ ...values, guests })} />
    {open && <div className="map-date-fields" onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); setOpen(false); } }}>
      <label>체크인<input type="date" value={checkIn} onChange={(event) => {
        const value = searchDate(event.target.value) ?? "";
        const next = value && (checkOut > value ? checkOut : dateOffset(value, 2));
        setValues({ ...values, checkIn: value, checkOut: next });
      }} /></label>
      <label>체크아웃<input type="date" value={checkOut} min={checkIn ? dateOffset(checkIn, 1) : undefined}
        onChange={(event) => {
          const value = event.target.value;
          if (!value || !checkIn || value <= checkIn) return;
          setValues({ ...values, checkOut: value });
        }} /></label>
      {clear && (checkIn || checkOut) && <button type="button" className="service-text-link"
        onClick={() => setValues({ ...values, checkIn: "", checkOut: "" })}>날짜 지우기</button>}
      <button type="button" className="service-text-link" onClick={() => setOpen(false)}>날짜 선택 닫기</button>
    </div>}
  </div>;
}

function StayFiltersForm({ values, onChange, openDates }: { values: StayFilters; onChange: (value: StayFilters) => void; openDates?: boolean }) {
  const set = (changes: Partial<StayFilters>) => onChange({ ...values, ...changes, page: 1 });
  const min = values.minNightlyPrice ?? defaultMin;
  const max = values.maxNightlyPrice ?? defaultMax;
  return <div className="map-stay-filters">
    <StayPeriod values={values} setValues={set} clear initiallyOpen={openDates} />
    <fieldset className="map-price-filter">
      <legend><SlidersHorizontal size={12} aria-hidden /> 1박 가격대</legend>
      <output>{won(min)}–{max === defaultMax ? "전체" : won(max)}</output>
      <div className="map-price-sliders">
        <input aria-label="최소 1박 가격" type="range" min={defaultMin} max={defaultMax} step={5000}
          value={min} onChange={(event) => set({ minNightlyPrice: Math.min(event.currentTarget.valueAsNumber, max) })} />
        <input aria-label="최대 1박 가격" type="range" min={defaultMin} max={defaultMax} step={5000}
          value={max} onChange={(event) => set({ maxNightlyPrice: event.currentTarget.valueAsNumber === defaultMax
            ? undefined : Math.max(event.currentTarget.valueAsNumber, min) })} />
      </div>
    </fieldset>
    <div className="map-filter-options" role="group" aria-label="숙소 유형">
      {stayTypes.map((type) => <button type="button" key={type} aria-pressed={values.type === type}
        onClick={() => set({ type: values.type === type ? undefined : type })}>{labels[type]}</button>)}
    </div>
    <div className="map-filter-options" role="group" aria-label="거리와 정렬">
      {[1000, 2000, undefined].map((distance) => <button type="button" key={distance ?? "all"}
        aria-pressed={values.maxDistanceMeters === distance} onClick={() => set({ maxDistanceMeters: distance })}>
        {distance ? distance / 1000 + "km" : "전체"}</button>)}
      <select aria-label="숙소 정렬" value={values.sort}
        onChange={(event) => set({ sort: event.currentTarget.value as StayFilters["sort"] })}>
        <option value="DISTANCE">거리순</option><option value="PRICE_ASC">낮은 가격순</option><option value="PRICE_DESC">높은 가격순</option>
      </select>
    </div>
  </div>;
}

function StayCard({ property, active, onHover, onSelect }: {
  property: Stay; active: boolean; onHover: (id?: string) => void; onSelect: (id: string, trigger: HTMLElement) => void;
}) {
  const [failed, setFailed] = useState(false);
  return <button type="button" className="map-stay-card" data-highlighted={active}
    onMouseEnter={() => onHover(property.id)} onMouseLeave={() => onHover()}
    onFocus={() => onHover(property.id)} onBlur={() => onHover()} onClick={(event) => onSelect(property.id, event.currentTarget)}>
    <div className="map-card-photo">{property.photo && !failed
      ? <img src={property.photo.url} alt={property.photo.alt} loading="lazy" onError={() => setFailed(true)} /> : <EmptyImage />}</div>
    <span className="map-card-copy"><span>
      <strong>{property.name}</strong><small>{labels[property.type]} · 직선 {property.distanceMeters.toLocaleString("ko-KR")}m</small>
    </span><span className="map-card-price">
      <small>{property.nights ? property.nights + "박 총액" : "1박 최저"}</small>
      <strong>{won(property.totalPrice ?? property.nightlyPrice)}{property.totalPrice === null && "~"}</strong>
    </span></span>
  </button>;
}

type DetailDates = { values: StayDates; onChange: (dates: StayDates) => void };

export type LodgingPanelProps = {
  name: string; attractionId?: string; filters: StayFilters; onFilter: (value: StayFilters) => void; items: Stay[];
  openDates?: boolean;
  detailDates?: DetailDates;
  result: { retryAt?: number; loading?: boolean; error?: string; total: number }; retry: () => void; pageSize: number;
  hovered?: string; selected?: string; onSelect: (id?: string) => void; onHover: (id?: string) => void; close: () => void; cart: MapCart;
};
export function LodgingPanel(props: LodgingPanelProps) {
  const { name, filters, items, result, hovered, selected, onSelect, onHover, onFilter, close } = props;
  const selectedCard = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!selected) {
      selectedCard.current?.focus({ preventScroll: true });
      selectedCard.current = null;
    }
  }, [selected]);
  return <Panel title={selected
    ? <button className="service-text-link" type="button" onClick={() => onSelect()}><ArrowLeft size={14} aria-hidden /> 목록</button>
    : <><small><BedDouble size={14} aria-hidden />{name}</small>주변 숙소</>} side="right" focusKey={selected ?? "list"} onClose={close}>
    <div hidden={Boolean(selected)}>
      <StayFiltersForm values={filters} onChange={onFilter} openDates={props.openDates && !selected} />
      <div className="map-stay-list">
        <Link className="service-text-link" to={lodgingDemoPath}>숙소 예약 데모</Link>
        {result.retryAt !== undefined ? <CapacityNotice compact retryAt={result.retryAt} />
          : result.loading && <p role="status">숙소를 불러오는 중이에요.</p>}
        {result.error && <p role="status">{result.error} <button className="service-text-link" onClick={props.retry}>다시 시도</button></p>}
        {!result.loading && !result.error && <p className="map-result-count">숙소 {result.total}곳</p>}
        {!items.length && !result.loading && !result.error && <p>조건에 맞는 숙소가 없어요.</p>}
        {items.map((item) => <StayCard key={item.id} property={item} active={hovered === item.id} onHover={onHover} onSelect={(id, trigger) => { selectedCard.current = trigger; onSelect(id); }} />)}
        {result.total > props.pageSize && <nav className="map-pages" aria-label="숙소 목록 페이지">
          <button type="button" disabled={filters.page <= 1} onClick={() => onFilter({ ...filters, page: filters.page - 1 })}>이전</button>
          <span>{filters.page} / {Math.ceil(result.total / props.pageSize)}</span>
          <button type="button" disabled={filters.page * props.pageSize >= result.total} onClick={() => onFilter({ ...filters, page: filters.page + 1 })}>다음</button>
        </nav>}
      </div>
    </div>
    {selected && <StayDetails key={selected} id={selected} attractionId={props.attractionId} filters={filters}
      cart={props.cart} openDates={props.openDates} detailDates={props.detailDates} />}
  </Panel>;
}

function StayDetails({ id, attractionId, filters, cart, openDates, detailDates }: {
  id: string; attractionId?: string; filters: StayFilters; cart: MapCart; openDates?: boolean; detailDates?: DetailDates;
}) {
  const [localDates, setLocalDates] = useState<StayDates>(() => {
    const checkIn = filters.checkIn || defaultVisit();
    return { checkIn, checkOut: filters.checkOut || dateOffset(checkIn, 2), guests: filters.guests };
  });
  const dates = detailDates?.values ?? localDates;
  const [roomId, setRoomId] = useState<string>();
  const load = useCallback(async (signal: AbortSignal, run: RunRequest) => ({
    dates, detail: await stayDetail(id, dates, signal, run, attractionId),
  }), [id, dates, attractionId]);
  const { result, retry, retryAt } = useBookingData(load);
  const detail = result.state === "ready" && result.data.dates === dates ? result.data.detail : undefined;
  const rooms = detail?.rooms ?? [];
  const room = rooms.find((entry) => entry.id === roomId) ?? rooms[0];
  const draft = room && dates.checkIn && dates.checkOut
    ? { kind: "LODGING" as const, selection: { lodgingId: id, roomId: room.id, ...dates } } : undefined;
  return <div className="map-stay-detail-view">
    <div className="map-stay-detail-scroll">
      {retryAt !== undefined ? <CapacityNotice compact retryAt={retryAt} />
        : result.state === "loading" && <p className="map-panel-message" role="status">숙소를 불러오는 중이에요.</p>}
      {result.state === "error" && <p className="map-panel-message" role="status">{result.message} <button type="button" onClick={retry}>다시 시도</button></p>}
      {detail && <div className="map-stay-detail">
        <PhotoSlider photos={detail.photos.map(({ url, alt }) => ({ src: url, alt }))} label="유형 예시 사진" />
        <h2>{detail.name}</h2>
        <p className="map-distance"><MapPin size={14} aria-hidden /> {labels[detail.type]}
          {detail.distanceMeters !== undefined && <> · 직선 {detail.distanceMeters.toLocaleString("ko-KR")}m</>}</p>
        <Tabs label="숙소 상세" tabs={[
          { id: "info", label: "숙소 정보", content: <section>
            <h3>숙소 소개</h3><p>{detail.description}</p>
            <h3>객실 종류</h3>
            {!rooms.length && <p>선택한 인원과 날짜에 맞는 객실이 없어요.</p>}
            <div className="map-rooms">{rooms.map((entry) => <button key={entry.id} type="button" aria-pressed={entry.id === room?.id}
              onClick={() => setRoomId(entry.id)}><strong>{entry.name}</strong><span>{won(entry.nightlyPrice)} <small>/ 1박</small></span>
              <small>최대 {entry.capacity}명</small></button>)}</div>
            {!!detail.facilities.length && <><h3>편의시설</h3><p>{detail.facilities.join(" · ")}</p></>}
          </section> },
          { id: "reviews", label: "리뷰", content: <StayReviewList id={id} /> },
          { id: "checkin", label: "체크인", content: <section>
            <h3>입실과 퇴실</h3>
            {detail.checkIn.from.trim() || detail.checkIn.checkOutBy.trim() ? <dl className="map-checkin-times">
              {detail.checkIn.from.trim() && <div><dt>체크인</dt><dd>{detail.checkIn.from}부터</dd></div>}
              {detail.checkIn.checkOutBy.trim() && <div><dt>체크아웃</dt><dd>{detail.checkIn.checkOutBy}까지</dd></div>}
            </dl> : <p>입실·퇴실 시간은 숙소에 문의해 주세요.</p>}
            <p>{detail.checkIn.instructions.trim() || "체크인 방법은 숙소에 문의해 주세요."}</p>
            <h3>주차와 이용 수칙</h3><p>{detail.checkIn.parking.trim() || "주차와 이용 수칙은 숙소에 문의해 주세요."}</p>
            <h3>취소·환불</h3><p>{detail.cancellationSummary}</p>
          </section> },
        ]} />
      </div>}
    </div>
    <footer className="ui-frame-footer">
      <StayPeriod values={dates} setValues={detailDates?.onChange ?? setLocalDates} initiallyOpen={openDates} />
      <label className="map-room-select">객실<select aria-label="객실" value={room?.id ?? ""} disabled={!room}
        onChange={(event) => setRoomId(event.currentTarget.value)}>
        {!room && <option value="">선택 가능한 객실 없음</option>}
        {rooms.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
      </select></label>
      <div className="map-purchase"><span><small>{detail?.nights ? detail.nights + "박 총액" : "1박 요금"}</small>
        <strong>{room ? won(room.totalPrice ?? room.nightlyPrice) : "—"}</strong></span><AddToPlan cart={cart} draft={draft} /></div>
    </footer>
  </div>;
}

function StayReviewList({ id }: { id: string }) {
  const load = useCallback((signal: AbortSignal, run: RunRequest) => stayReviews(id, signal, run), [id]);
  const { result, retry, retryAt } = useBookingData(load);
  const member = useMember();
  const { openLogin } = useService();
  const [editing, setEditing] = useState(false);
  const [sort, setSort] = useState<"latest" | "rating">("latest");
  const [handled, setHandled] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  if (retryAt !== undefined) return <CapacityNotice compact retryAt={retryAt} />;
  if (result.state === "loading") return <p role="status">리뷰를 불러오는 중이에요.</p>;
  if (result.state === "error") return <p role="status">{result.message} <button type="button" onClick={retry}>다시 시도</button></p>;
  const { items, summary } = result.data;
  const ordered = [...items].sort((a, b) => (sort === "rating" ? b.rating - a.rating : 0)
    || Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return <section className="map-stay-reviews">
    {items.some(({ source }) => source === "GENERATED") && <p className="map-review-note">데모용 생성 리뷰는 공개 시설 정보를 바탕으로 작성했어요. 평균 별점과 리뷰 수는 실제 이용자 리뷰로 집계해요.</p>}
    <header><h3>{summary.average === null ? "등록된 실제 리뷰가 아직 없어요" : "평균 " + summary.average.toFixed(1) + " · " + summary.count + "개"}</h3>
      <button type="button" className="service-text-link" onClick={() => {
        if (!member) { openLogin(() => setEditing(true)); return; }
        setEditing(!editing); setNotice("");
      }}>
        {editing ? "리뷰 작성 닫기" : "리뷰 쓰기"}</button></header>
    {notice && <p role="status">{notice}</p>}
    {editing && member && <ReviewForm key={member.id} id={id} handled={handled} onSaved={(reservationId) => {
      setHandled([...handled, reservationId]); setEditing(false); setNotice("리뷰를 등록했어요."); retry();
    }} />}
    <div className="map-filter-options" aria-label="리뷰 정렬">
      <button type="button" onClick={() => setSort("latest")} aria-pressed={sort === "latest"}>최신순</button>
      <button type="button" onClick={() => setSort("rating")} aria-pressed={sort === "rating"}>점수순</button>
    </div>
    {ordered.map((review) => <article key={review.id}>
      <div><strong>{review.author}</strong> {review.source === "GENERATED" ? <Badge kind="GENERATED_REVIEW" /> : <small>투숙 완료</small>}</div>
      <small>별점 {review.rating} / 5 · {review.createdAt.slice(0, 10)}</small><p>{review.comment}</p>
    </article>)}
  </section>;
}

function ReviewForm({ id, handled, onSaved }: { id: string; handled: string[]; onSaved: (reservationId: string) => void }) {
  const load = useCallback(async (signal: AbortSignal, run: RunRequest) => {
    const { items } = requestData(await run(() => bookingApi.GET("/cart/reservations", { params: { query: { period: "PAST" } }, signal })),
      "이용 완료 예약을 확인하지 못했어요.");
    const today = seoulCalendarDay();
    return items.filter((item) => item.kind === "LODGING" && item.selection.lodgingId === id
      && item.status === "CONFIRMED" && item.selection.checkOut < today);
  }, [id]);
  const { result, retry, retryAt } = useBookingData(load);
  const [reservation, setReservation] = useState("");
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [submitRetryAt, setSubmitRetryAt] = useState<number>();
  const scope = useRequestScope();
  const [message, setMessage] = useState("");
  const [duplicates, setDuplicates] = useState<string[]>([]);
  const eligible = result.state === "ready"
    ? result.data.filter(({ id }) => !handled.includes(id) && !duplicates.includes(id)) : [];
  const reservationId = eligible.find((item) => item.id === reservation)?.id ?? eligible[0]?.id ?? "";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !reservationId || !comment.trim()) return;
    setBusy(true); setMessage("");
    const { signal } = scope.current;
    try {
      const result = await retryAtCapacity(() => bookingApi.POST("/lodging/properties/{lodgingId}/reviews", {
        params: { path: { lodgingId: id } }, body: { reservationId, rating, comment: comment.trim() }, signal,
      }), signal, setSubmitRetryAt);
      if (signal.aborted) return;
      if (result.response.status === 409) {
        setDuplicates([...duplicates, reservationId]);
        setMessage("이 예약의 리뷰는 이미 등록됐어요.");
      } else if (result.response.status === 403) {
        setMessage("이용이 완료된 예약으로 리뷰를 쓸 수 있어요."); retry();
      } else {
        requestData(result, "리뷰를 등록하지 못했어요.");
        onSaved(reservationId);
      }
    } catch (error) {
      if (!signal.aborted) setMessage(error instanceof RequestFailure ? error.message : "리뷰를 등록하지 못했어요. 다시 시도해 주세요.");
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  return <div className="map-review-form">
    {message && <p role="status">{message}</p>}
    {retryAt !== undefined ? <CapacityNotice compact retryAt={retryAt} />
      : result.state === "loading" && <p role="status">이용 완료 예약을 확인하고 있어요.</p>}
    {submitRetryAt !== undefined && <CapacityNotice compact retryAt={submitRetryAt} />}
    {result.state === "error" && <p role="status">{result.message} <button type="button" onClick={retry}>다시 시도</button></p>}
    {result.state === "ready" && !eligible.length && <p>체크아웃 다음 날부터 리뷰를 쓸 수 있어요. 이 숙소에서 지금 리뷰를 쓸 수 있는 예약이 없어요.</p>}
    {!!eligible.length && <form onSubmit={(event) => { void submit(event); }}>
      <label>이용 완료 예약<select aria-label="이용 완료 예약" value={reservationId} onChange={(event) => setReservation(event.target.value)}>
        {eligible.map((item) => <option key={item.id} value={item.id}>{item.id} · {item.startsAt.slice(0, 10)}</option>)}
      </select></label>
      <label>별점<select aria-label="별점" value={rating} onChange={(event) => setRating(Number(event.target.value))}>
        {[5, 4, 3, 2, 1].map((value) => <option key={value} value={value}>{value}점</option>)}
      </select></label>
      <label>리뷰 내용<textarea required maxLength={1000} value={comment} onChange={(event) => setComment(event.target.value)} /></label>
      <button type="submit" className="ui-button" data-variant="primary" disabled={busy || !comment.trim()}>리뷰 등록</button>
    </form>}
  </div>;
}
