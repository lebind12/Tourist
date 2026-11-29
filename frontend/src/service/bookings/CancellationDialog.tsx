import { useCallback, useState } from "react";
import { Button, Modal } from "../../common/ui";
import { CapacityNotice, retryAtCapacity, useRequestScope, type RunRequest } from "./booking-retry";
import { bookingApi, RequestFailure, requestData, useBookingData, won, type Cancellation, type Reservation } from "./data";

export function CancellationDialog({ reservation, onClose, onCancelled }: {
  reservation: Reservation; onClose: () => void; onCancelled: (result: Cancellation) => void;
}) {
  const load = useCallback(async (signal: AbortSignal, run: RunRequest) => requestData(
    await run(() => bookingApi.GET("/cart/reservations/{reservationId}/cancellation-quote", {
      params: { path: { reservationId: reservation.id } }, signal,
    })), "환불 금액을 불러오지 못했어요.",
  ), [reservation.id]);
  const { result, retry, retryAt } = useBookingData(load);
  const scope = useRequestScope();
  const [cancelRetryAt, setCancelRetryAt] = useState<number>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function confirm() {
    setPending(true);
    setError("");
    const { signal } = scope.current;
    try {
      const data = requestData(await retryAtCapacity(() => bookingApi.POST("/cart/reservations/{reservationId}/cancellation", {
        params: { path: { reservationId: reservation.id } }, signal,
      }), signal, setCancelRetryAt), "예약을 취소하지 못했어요.");
      if (!signal.aborted) onCancelled(data);
    } catch (failure) {
      if (!signal.aborted) setError(failure instanceof RequestFailure ? failure.message : "예약을 취소하지 못했어요. 다시 시도해 주세요.");
    } finally {
      if (!signal.aborted) setPending(false);
    }
  }

  function close() { if (!pending) onClose(); }
  return <Modal open title="예약을 취소할까요?" onClose={close} footer={<div className="cancel-actions">
    <Button variant="secondary" disabled={pending} onClick={close}>예약 유지</Button>
    <Button variant="danger" disabled={pending || result.state !== "ready"} onClick={() => void confirm()}>예약 취소 확정</Button>
  </div>}>
    <div className="cancel-body">
      <p><strong>{reservation.title}</strong> <small>{reservation.id}</small></p>
      {retryAt !== undefined ? <CapacityNotice retryAt={retryAt} compact />
        : result.state === "loading" && <p role="status">환불 금액을 확인하고 있어요.</p>}
      {cancelRetryAt !== undefined && <CapacityNotice retryAt={cancelRetryAt} compact />}
      {result.state === "error" && <p role="alert">{result.message} <Button variant="text" onClick={retry}>다시 시도</Button></p>}
      {result.state === "ready" && <>
        <div className="cancel-rule"><h3>{result.data.policy.article}</h3><small>데모 서비스용 가상 규정</small></div>
        <table><thead><tr><th scope="col">취소 시점</th><th scope="col">환불 기준</th></tr></thead>
          <tbody>{result.data.policy.rules.map(({ when, terms }) => <tr key={when}><td>{when}</td><td>{terms}</td></tr>)}</tbody>
        </table>
        <h3 className="screen-reader-only">예상 환불 금액</h3>
        <dl className="refund-calculation">
          <div><dt>결제 금액</dt><dd>{won(result.data.originalAmount)}</dd></div>
          <div><dt>취소 수수료 ({result.data.feeRate}%)</dt><dd>− {won(result.data.feeAmount)}</dd></div>
          <div><dt>예상 환불 금액</dt><dd>{won(result.data.refundAmount)}</dd></div>
        </dl>
      </>}
      {error && <p role="alert" className="booking-error">{error}</p>}
    </div>
  </Modal>;
}
