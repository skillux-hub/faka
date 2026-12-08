"use client";
import { useState } from "react";
import { Eye, EyeOff, Copy } from "lucide-react";
export function groupPan(pan: string) { return pan.replace(/(.{4})/g, "$1 ").trim(); }
export function SecretCard({ pan, exp, cvv, holder, test }: { pan: string; exp: string; cvv: string; holder: string; test: boolean }) {
  const [visible, setVisible] = useState(false); const [message, setMessage] = useState("");
  return <><div className="secret-surface"><div className="secret-top"><strong>Faka.</strong><span>{test ? "TEST CARD" : "VIRTUAL CARD"}</span></div><p className="secret-pan">{visible ? groupPan(pan) : `•••• •••• •••• ${pan.slice(-4)}`}</p><div className="secret-fields"><div><small>有效期</small>{visible ? exp : "••/••"}</div><div><small>安全码</small>{visible ? cvv : "•••"}</div><div><small>持卡人</small>{visible ? holder : "••••"}</div></div></div><div className="card-controls"><button className="button secondary" onClick={() => setVisible(!visible)}>{visible ? <EyeOff size={16} /> : <Eye size={16} />}{visible ? "隐藏卡密" : "显示卡密"}</button><button className="icon-button" title="复制卡号" aria-label="复制卡号" disabled={!visible} onClick={async () => { try { await navigator.clipboard.writeText(pan); setMessage("卡号已复制"); } catch { setMessage("复制失败，请手动选择卡号"); } }}><Copy size={16} /></button></div>{message && <p role="status" className="form-note">{message}</p>}{test && <p className="form-note">测试卡片，不能用于实际支付。</p>}</>;
}
