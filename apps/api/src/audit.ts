import { pool } from "./db.js";

export async function writeAudit(entry: {
  adminId: string | null;
  username: string;
  action: string;
  target?: string | null;
  detail?: Record<string, unknown>;
  ip?: string | null;
}) {
  await pool.query(
    `INSERT INTO admin_audit_logs (admin_id, admin_username, action, target, detail, ip)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
    [
      entry.adminId,
      entry.username,
      entry.action,
      entry.target ?? null,
      JSON.stringify(entry.detail ?? {}),
      entry.ip ?? null,
    ],
  );
}

export async function listAuditLogs(limit: number, offset: number) {
  const [rows, total] = await Promise.all([
    pool.query(
      `SELECT id::text, admin_username, action, target, detail, ip, created_at
       FROM admin_audit_logs
       ORDER BY created_at DESC, admin_audit_logs.id DESC
       LIMIT $1 OFFSET $2`,
      [limit, offset],
    ),
    pool.query<{ n: string }>("SELECT count(*)::text AS n FROM admin_audit_logs"),
  ]);
  return { logs: rows.rows, total: Number(total.rows[0]?.n ?? 0) };
}
