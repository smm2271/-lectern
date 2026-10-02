import {
  createContext,
  useContext,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { PresentationController } from "@lectern/presentation-core";
const Context = createContext<PresentationController | null>(null);
export function PresentationProvider({
  controller,
  children,
}: {
  controller: PresentationController;
  children: ReactNode;
}) {
  return <Context.Provider value={controller}>{children}</Context.Provider>;
}
export function usePresentationController() {
  const c = useContext(Context);
  if (!c) throw Error("Missing PresentationProvider");
  return c;
}
export function usePresentationState() {
  const c = usePresentationController();
  return useSyncExternalStore(c.subscribe, c.readState, c.readState);
}
