import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "simUPI — Virtual UPI Simulator",
  description: "A safe virtual UPI payment simulator for learning and testing payment flows.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
