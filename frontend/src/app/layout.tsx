import "./globals.css";
import "./account.css";
import AccountShell from "../features/auth/AccountShell";

export const metadata = { title: "Frap-E" };
// A nonce is valid for one HTML response only.
export const dynamic = "force-dynamic";

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body><AccountShell>{children}</AccountShell></body></html>;
}
