import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "Twiggy Genie",
  description: "Order food by talking to Genie. Safe by design: diet, allergens and budget are enforced by the server.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        <nav className="nav" aria-label="Main">
          <Link className="brand" href="/">🧞 Twiggy Genie</Link>
          <Link href="/restaurants">Discover</Link>
          <Link href="/chat">Genie</Link>
          <Link href="/account">Account</Link>
        </nav>
        <main className="shell">{children}</main>
      </body>
    </html>
  );
}
