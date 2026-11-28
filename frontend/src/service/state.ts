import { useOutletContext } from "react-router";

export type ServiceContext = {
  openLogin: (resume?: () => void, returnTo?: string) => void;
  refreshNotifications: () => void;
};

export function useService() {
  return useOutletContext<ServiceContext>();
}
