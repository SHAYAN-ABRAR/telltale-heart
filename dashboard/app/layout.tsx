import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { AppProvider } from "@/components/app-provider";
import { Shell } from "@/components/shell";
import { contentSecurityPolicy } from "@/lib/csp";
import { ONLINE } from "@/lib/site";
import "./globals.css";

const sans = Geist({ subsets: ["latin"], variable: "--font-geist-sans" });
const mono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono" });

export const metadata: Metadata = {
  title: { default: "Telltale Heart, video forensics", template: "%s | Telltale Heart" },
  description: `Checks a video frame by frame for traces of editing${ONLINE ? "" : ", and a face in it for a pulse"}.`,
};

export const viewport: Viewport = { themeColor: "#0a0a0b" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      {ONLINE && ( // GitHub Pages can’t send it as a header
        <head>
          <meta httpEquiv="Content-Security-Policy" content={contentSecurityPolicy} />
        </head>
      )}
      <body>
        <AppProvider>
          <Shell>{children}</Shell>
        </AppProvider>
      </body>
    </html>
  );
}
