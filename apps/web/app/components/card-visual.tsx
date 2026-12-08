import { Cpu, ArrowUpRight } from "lucide-react";
export function CardVisual({ graphite = false, lastFour }: { graphite?: boolean; lastFour?: string }) {
  return <div className={`card-visual${graphite ? " graphite" : ""}`} aria-label={lastFour ? `卡片尾号 ${lastFour}` : "Faka 虚拟卡展示"}><div className="card-visual-top"><strong>Faka.</strong><small>DIGITAL ACCESS</small></div><Cpu className="chip" size={28} strokeWidth={1} /><div className="card-visual-bottom"><span>{lastFour ? `••••  ••••  ••••  ${lastFour}` : "VIRTUAL / SUBSCRIPTION"}</span><ArrowUpRight size={16} /></div></div>;
}
