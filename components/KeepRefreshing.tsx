"use client";

import { useEffect, useState } from "react";
import { REFRESHING } from "@/components/useAction";

/**
 * React can receive a page's refreshed content and never show it until something else on the page changes. Small updates for
 * a few seconds after each change make it look again. It lives in the layout because the form that asked often closes at once.
 */
export function KeepRefreshing() {
  const [, nudge] = useState(0);
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined, left = 0;
    const start = () => { left = 40; timer ??= setInterval(() => { nudge(n => n + 1); if (--left <= 0) { clearInterval(timer); timer = undefined; } }, 300); };
    window.addEventListener(REFRESHING, start);
    return () => { window.removeEventListener(REFRESHING, start); clearInterval(timer); };
  }, []);
  return null;
}
