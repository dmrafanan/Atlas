import type { Metadata, Viewport } from "next";
import "./globals.css";
import { DemoBanner } from "./demo/DemoBanner";
import { MobileViewport } from "./MobileViewport";
import "./mobile.css";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
};

export const metadata: Metadata = {
  title: "Harbor Electronics — Good tech. Better everyday.",
  description:
    "Thoughtfully chosen electronics for your everyday, with a helpful shopping assistant. A working portfolio store.",
  openGraph: {
    title: "Harbor Electronics — Good tech. Better everyday.",
    description:
      "Discover audio, workspace essentials, and accessories, with answers from our catalogue and policies.",
  },
  twitter: {
    card: "summary_large_image",
    title: "Harbor Electronics — Good tech. Better everyday.",
    description:
      "Discover audio, workspace essentials, and accessories, with answers from our catalogue and policies.",
  },
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body><MobileViewport /><DemoBanner />{children}</body>
    </html>
  );
}
