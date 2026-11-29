import { useOutletContext } from "react-router";
import type { Reservation } from "./bookings/data";

export type ServiceContext = {
  openLogin: (resume?: () => void, returnTo?: string) => void;
  cancelledReservations?: ReadonlyMap<string, Reservation>;
  recordCancellation: (reservation: Reservation) => void;
};

export function useService() {
  return useOutletContext<ServiceContext>();
}
