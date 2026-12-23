import "./globals.css";
import "./account.css";
import AccountShell from "../features/auth/AccountShell";

export const metadata = { title: "Frap-E" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body><AccountShell>{children}</AccountShell></body></html>;
}
