import { Bell, CalendarDays, CheckCircle2, Clock3, XCircle } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router";
import type { components } from "../../api/schema";
import { createAuthedClient } from "../../common/auth/client";
import { Button } from "../../common/ui";
import { BOOKING_POLL_MS, pollBooking } from "../booking-poll";

type Feed = components["schemas"]["CartNotifications"];
type Notice = components["schemas"]["CartNotification"];
const api = createAuthedClient();
const icons = { PAYMENT: CheckCircle2, EXPIRED: Clock3, CANCELLED: XCircle, HOLIDAY: CalendarDays };
const time = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });

export function Notifications({ memberId, revision, onGuest }: { memberId?: string; revision: number; onGuest: () => void }) {
  const [feed, setFeed] = useState<Feed>();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState(false);
  const [readError, setReadError] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const panel = useId();
  const readFlight = useRef<AbortController>(null);
  const readVersion = useRef(0);

  useEffect(() => {
    if (!memberId) return;
    return pollBooking(async (signal) => {
      const version = readVersion.current;
      try {
        const { data } = await api.GET("/cart/notifications", { signal });
        if (signal.aborted || version !== readVersion.current) return;
        if (data) setFeed(data);
        setError(!data);
      } catch {
        if (!signal.aborted) setError(true);
      }
    }, BOOKING_POLL_MS);
  }, [memberId, revision]);

  useEffect(() => () => readFlight.current?.abort(), []);

  useEffect(() => {
    if (!open) return;
    function onPointer(event: PointerEvent) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [open]);

  async function markRead(id?: string) {
    if (readFlight.current) return;
    const request = new AbortController();
    readFlight.current = request;
    setReadError(false);
    try {
      const { response } = id
        ? await api.PUT("/cart/notifications/{notificationId}/read", { params: { path: { notificationId: id } }, signal: request.signal })
        : await api.PUT("/cart/notifications/read", { signal: request.signal });
      if (!response.ok) throw new Error("mark notifications");
      if (request.signal.aborted) return;
      readVersion.current += 1;
      setFeed((current) => {
        if (!current) return current;
        const wasUnread = current.items.some((notice) => notice.id === id && !notice.read);
        const items = current.items.map((notice) => ({ ...notice, read: notice.read || !id || notice.id === id }));
        return { items, unreadCount: id ? Math.max(0, current.unreadCount - Number(wasUnread)) : 0 };
      });
    } catch {
      if (!request.signal.aborted) setReadError(true);
    } finally {
      readFlight.current = null;
    }
  }

  const unread = feed?.unreadCount ?? 0;
  return <div className="service-notifications" ref={root} onKeyDown={(event) => {
    if (event.key === "Escape" && open) { setOpen(false); button.current?.focus(); }
  }}>
    <button type="button" ref={button} className="service-icon-button" aria-label={unread ? "알림 " + unread + "개 읽지 않음" : "알림"}
      aria-expanded={open} aria-controls={open ? panel : undefined} onClick={() => memberId ? setOpen(!open) : onGuest()}>
      <Bell size={19} aria-hidden />{unread > 0 && <span className="notification-count" aria-hidden>{unread}</span>}
    </button>
    {open && <section className="service-popover notification-panel" id={panel} aria-label="알림 목록">
      <header><strong>알림</strong><Button variant="text" onClick={() => void markRead()} disabled={!unread}>모두 읽음</Button></header>
      {readError && <p className="notification-empty" role="alert">읽음 상태를 저장하지 못했어요. 다시 시도해 주세요.</p>}
      {error && !feed ? <p className="notification-empty" role="alert">알림을 불러오지 못했어요.</p>
        : !feed ? <p className="notification-empty" role="status">알림을 불러오고 있어요.</p>
        : !feed.items.length ? <p className="notification-empty">새 알림이 없어요.</p>
        : <ul>{feed.items.map((notice) => <NotificationRow key={notice.id} notice={notice} onSelect={() => {
          if (!notice.read) void markRead(notice.id);
          setOpen(false);
        }} />)}</ul>}
    </section>}
  </div>;
}

function NotificationRow({ notice, onSelect }: { notice: Notice; onSelect: () => void }) {
  const Icon = icons[notice.kind];
  const content = <>
      <span className="notice-icon" data-kind={notice.kind}><Icon size={16} aria-hidden /></span>
      <span><strong>{notice.title}</strong><span>{notice.body}</span><time dateTime={notice.createdAt}>{time.format(new Date(notice.createdAt))}</time></span>
      {!notice.read && <i aria-label="읽지 않음" />}
  </>;
  return <li data-read={notice.read}>
    {notice.reservationId ? <Link to={"/reservations/" + encodeURIComponent(notice.reservationId)} onClick={onSelect}>{content}</Link>
      : <a href="/holiday" onClick={onSelect}>{content}</a>}
  </li>;
}
