import type { Metadata } from "next";
import { AccountShell } from "./shell";
export const metadata: Metadata = { title: "账户空间", robots: { index: false, follow: false } };
export default function Layout({ children }: { children: React.ReactNode }) { return <AccountShell>{children}</AccountShell>; }
