"use client";

import { useEffect, useState } from "react";
import { api, formatTime } from "../../../lib/api";
import { useSession } from "../../../lib/session";
import { PageHeading } from "../../../lib/ui";
import { ChevronLeft, ChevronRight } from "lucide-react";

type LogRow = {
  id: string;
  admin_username: string;
  action: string;
  target: string | null;
  detail: Record<string, unknown>;
  ip: string | null;
  created_at: string;
};

const pageSize = 30;

export default function LogsPage() {
  const { profile } = useSession();
  const [logs, setLogs] = useState<LogRow[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (!profile) return;
    api<{ logs: LogRow[]; total: number }>(`/admin/api/logs?limit=${pageSize}&offset=${offset}`)
      .then((body) => {
        setLogs(body.logs);
        setTotal(body.total);
      })
      .catch((error) => setMessage(error instanceof Error ? error.message : "加载失败"));
  }, [profile, offset]);

  return (
    <>
      <PageHeading title="操作日志" eyebrow="System / Activity log" />
      {message ? <p className="error">{message}</p> : null}
      <div className="table-scroll"><table>
        <thead>
          <tr>
            <th>时间</th>
            <th>管理员</th>
            <th>动作</th>
            <th>对象</th>
            <th>详情</th>
            <th>IP</th>
          </tr>
        </thead>
        <tbody>
          {logs.map((log) => (
            <tr key={log.id}>
              <td>{formatTime(log.created_at)}</td>
              <td>{log.admin_username}</td>
              <td>{log.action}</td>
              <td>{log.target ?? ""}</td>
              <td>{detailText(log.detail)}</td>
              <td>{log.ip ?? ""}</td>
            </tr>
          ))}
        </tbody>
      </table></div>
      {logs.length === 0 ? <p className="muted">还没有操作日志。</p> : null}
      <div className="row" style={{ marginTop: 12 }}>
        <button type="button" className="ghost icon-button" title="上一页" aria-label="上一页" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - pageSize))}>
          <ChevronLeft size={16} />
        </button>
        <span className="muted">
          {total === 0 ? "0" : `${offset + 1}–${Math.min(offset + pageSize, total)}`} / {total}
        </span>
        <button type="button" className="ghost icon-button" title="下一页" aria-label="下一页" disabled={offset + pageSize >= total} onClick={() => setOffset(offset + pageSize)}>
          <ChevronRight size={16} />
        </button>
      </div>
    </>
  );
}

function detailText(detail: Record<string, unknown> | null) {
  if (!detail || Object.keys(detail).length === 0) return "";
  return JSON.stringify(detail);
}
