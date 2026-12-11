"use client";

import { useSyncExternalStore } from "react";
import { SupportApp } from "./SupportApp";
import { PortfolioApp } from "./portfolio/PortfolioApp";

const subscribe = () => () => {};
const localSnapshot = () => ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
export function HomeApp() {
  const local = useSyncExternalStore(subscribe, localSnapshot, () => false);
  return local ? <SupportApp /> : <PortfolioApp />;
}
