import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { BRAND } from "@/lib/brand";
import "@fontsource/roboto/latin-400.css";
import "@fontsource/roboto/latin-500.css";
import "@fontsource/roboto/latin-700.css";
import "@fontsource/yantramanav/latin-500.css";
import "@fontsource/yantramanav/latin-700.css";
import "@fontsource/roboto-mono/latin-400.css";
import "@fontsource/roboto-mono/latin-500.css";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: BRAND.name, template: `%s | ${BRAND.name}` },
  description: BRAND.tagline,
  robots: { index: false, follow: false },
  icons: { icon: "/brand/hospital-favicon.png", apple: "/brand/hospital-favicon.png" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#F6F8FB" },
    { media: "(prefers-color-scheme: dark)", color: "#0B1220" },
  ],
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const theme = (await cookies()).get("rr_theme")?.value;
  const dataTheme = theme === "dark" ? "dark" : "light";
  return (
    <html lang="en-KE" data-theme={dataTheme} suppressHydrationWarning>
      <body suppressHydrationWarning>{children}</body>
    </html>
  );
}
