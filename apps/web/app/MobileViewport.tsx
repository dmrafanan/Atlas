"use client";

import { useEffect } from "react";

// Fixed chat panels follow the visible area when a phone keyboard opens.
export function MobileViewport() {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const root = document.documentElement;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        root.style.setProperty("--phone-height", `${viewport.height}px`);
        root.style.setProperty("--phone-top", `${viewport.offsetTop}px`);
      });
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      cancelAnimationFrame(frame);
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      root.style.removeProperty("--phone-height");
      root.style.removeProperty("--phone-top");
    };
  }, []);
  return null;
}
