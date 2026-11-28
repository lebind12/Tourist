import type { ReactNode } from "react";

function focus(node: HTMLHeadingElement | null) {
  node?.focus({ preventScroll: true });
}

export function ScreenTitle({ children }: { children: ReactNode }) {
  return <h1 ref={focus} tabIndex={-1}>{children}</h1>;
}
