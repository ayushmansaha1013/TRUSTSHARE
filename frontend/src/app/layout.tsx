import type { Metadata } from "next";
import "./globals.css";
import { ToastProvider } from "@/components/ui/Toast";

export const metadata: Metadata = {
  title: "TrustShare — Encrypted File Sharing",
  description: "Clean, minimalist AES-256-GCM encrypted file vault and secure sharing.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased bg-[#f6f6f7] text-neutral-900">
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
