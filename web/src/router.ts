// Addresses are plain paths: "/" the website, "/demo/…" the demo and "/app/…" your own agent.

import { useSyncExternalStore } from "react";

const changed = new EventTarget();
const subscribe = (f: () => void) => {
  changed.addEventListener("go", f);
  window.addEventListener("popstate", f);
  return () => {
    changed.removeEventListener("go", f);
    window.removeEventListener("popstate", f);
  };
};

export function go(path: string): void {
  history.pushState(null, "", path);
  changed.dispatchEvent(new Event("go"));
  window.scrollTo(0, 0);
}

export const usePath = (): string => useSyncExternalStore(subscribe, () => location.pathname + location.search);
