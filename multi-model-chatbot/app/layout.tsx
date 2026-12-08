import "../src/styles.css";
import type { ReactNode } from "react";
export const metadata = {
  title: "Multi Model — Chat",
  description: "Your multi-provider text chat workspace",
};
export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
