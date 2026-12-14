import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "TrustShare — Secure AES-256 File Sharing",
  description: "Encrypted file storage, version control, and controlled secure sharing.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased bg-slate-950 text-slate-100">{children}</body>
    </html>
  );
}
