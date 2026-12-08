import { type ReactNode } from "react";
import { type LucideIcon } from "lucide-react";

export function PageHeading({ title, eyebrow, actions }: { title: string; eyebrow: string; actions?: ReactNode }) {
  return <div className="page-heading"><div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1></div><div className="row">{actions}</div></div>;
}
export function Metric({ label, value, unit, icon: Icon, tone = "green" }: { label: string; value: ReactNode; unit?: string; icon: LucideIcon; tone?: string }) {
  return <div className={`stat ${tone}`}><div className="metric-top"><span>{label}</span><Icon size={18} aria-hidden="true" /></div><strong>{value}<small>{unit}</small></strong></div>;
}
export function Status({ value, children }: { value: string; children: ReactNode }) {
  const tone = ["completed", "delivered", "available", "active"].includes(value) ? "ok" : ["draft", "submitting", "awaiting_credit", "processing", "pending_payment", "issuing", "inventory_held"].includes(value) ? "wait" : ["failed", "review", "refund_pending"].includes(value) ? "bad" : "neutral";
  return <span className={`pill ${tone}`}><span className="status-dot" />{children}</span>;
}
