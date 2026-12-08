import { createHash, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { writeAudit } from "./audit.js";
import { config } from "./config.js";
import { checkPassphrase, hashPassphrase } from "./crypto.js";
import { pool } from "./db.js";

export function httpError(status: number, message: string, code: string) {
  return Object.assign(new Error(message), { status, code });
}

export const permissionCatalog = [
  { code: "dashboard.view", name: "查看概览", group: "概览" },
  { code: "order.view", name: "查看订单", group: "订单" },
  { code: "order.refund", name: "处理退款", group: "订单" },
  { code: "product.view", name: "查看商品", group: "商品" },
  { code: "product.update", name: "修改商品", group: "商品" },
  { code: "inventory.view", name: "查看库存", group: "库存" },
  { code: "inventory.adjust", name: "调整库存", group: "库存" },
  { code: "provider.view", name: "查看厂家", group: "厂家" },
  { code: "provider.switch", name: "切换厂家", group: "厂家" },
  { code: "provider.config", name: "配置厂家密钥", group: "厂家" },
  { code: "admin.view", name: "查看管理员", group: "管理员" },
  { code: "admin.manage", name: "管理管理员", group: "管理员" },
  { code: "role.view", name: "查看角色", group: "角色" },
  { code: "role.manage", name: "管理角色", group: "角色" },
  { code: "log.view", name: "查看操作日志", group: "日志" },
] as const;

const allCodes = permissionCatalog.map((item) => item.code);
const knownCodes = new Set<string>(allCodes);

const operatorPermissions = [
  "dashboard.view",
  "order.view",
  "product.view",
  "product.update",
  "inventory.view",
  "inventory.adjust",
  "provider.view",
  "provider.switch",
  "log.view",
];

const auditorPermissions = [
  "dashboard.view",
  "order.view",
  "product.view",
  "inventory.view",
  "provider.view",
  "admin.view",
  "role.view",
  "log.view",
];

const builtInRoles = [
  {
    id: "33333333-3333-4333-8333-333333333333",
    code: "super",
    name: "超级管理员",
    permissions: allCodes,
  },
  {
    id: "44444444-4444-4444-8444-444444444444",
    code: "operator",
    name: "运营",
    permissions: operatorPermissions,
  },
  {
    id: "55555555-5555-4555-8555-555555555555",
    code: "auditor",
    name: "审计",
    permissions: auditorPermissions,
  },
];

const SESSION_MS = 12 * 60 * 60 * 1000;
const DUMMY_SALT = "61646d696e2d64756d6d792d73616c74";
const DUMMY_HASH = hashPassphrase("not-a-real-password", DUMMY_SALT).hash;
const failures = new Map<string, number[]>();

const loginSchema = z.object({
  username: z.string().trim().min(1).max(32),
  password: z.string().min(1).max(128),
});

const passwordSchema = z.object({
  oldPassword: z.string().min(1).max(128),
  newPassword: z.string().min(8).max(128),
});

export type AdminActor = {
  id: string;
  username: string;
  displayName: string;
  roleId: string;
  roleCode: string;
  roleName: string;
  permissions: string[];
  sessionId: string;
};

type SessionRow = {
  session_id: string;
  expires_at: Date;
  id: string;
  username: string;
  display_name: string;
  status: string;
  role_id: string;
  role_code: string;
  role_name: string;
  permissions: string[] | null;
};

export function toProfile(actor: AdminActor) {
  return {
    id: actor.id,
    username: actor.username,
    displayName: actor.displayName,
    role: { id: actor.roleId, code: actor.roleCode, name: actor.roleName },
    permissions: actor.permissions,
  };
}

export function assertPermission(actor: AdminActor, code: string) {
  if (!actor.permissions.includes(code)) throw httpError(403, "没有权限", "forbidden");
}

export function assertAnyPermission(actor: AdminActor, codes: string[]) {
  if (!codes.some((code) => actor.permissions.includes(code))) throw httpError(403, "没有权限", "forbidden");
}

export function bearerToken(value: string | string[] | undefined) {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw?.toLowerCase().startsWith("bearer ")) return "";
  return raw.slice(7).trim();
}

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function tooMany(ip: string) {
  const now = Date.now();
  const recent = (failures.get(ip) ?? []).filter((time) => now - time < 10 * 60_000);
  failures.set(ip, recent);
  return recent.length >= 10;
}

function noteFailure(ip: string) {
  const recent = failures.get(ip) ?? [];
  recent.push(Date.now());
  failures.set(ip, recent);
}

function expandPermissions(roleCode: string, permissions: string[] | null) {
  if (roleCode === "super") return [...allCodes];
  return permissions ?? [];
}

function toActor(row: SessionRow): AdminActor {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    roleId: row.role_id,
    roleCode: row.role_code,
    roleName: row.role_name,
    permissions: expandPermissions(row.role_code, row.permissions),
    sessionId: row.session_id,
  };
}

async function loadByToken(token: string) {
  const found = await pool.query<SessionRow>(
    `SELECT s.id AS session_id, s.expires_at,
            u.id, u.username, u.display_name, u.status, u.role_id,
            r.code AS role_code, r.name AS role_name,
            array_remove(array_agg(p.permission_code), NULL) AS permissions
     FROM admin_sessions s
     JOIN admin_users u ON u.id = s.admin_id
     JOIN admin_roles r ON r.id = u.role_id
     LEFT JOIN admin_role_permissions p ON p.role_id = r.id
     WHERE s.token_hash = $1
     GROUP BY s.id, u.id, r.id`,
    [hashToken(token)],
  );
  return found.rows[0] ?? null;
}

export async function authenticate(token: string) {
  if (!token) throw httpError(401, "请先登录", "unauthorized");
  const row = await loadByToken(token);
  if (!row || row.expires_at.getTime() <= Date.now()) {
    if (row) await pool.query("DELETE FROM admin_sessions WHERE id = $1", [row.session_id]);
    throw httpError(401, "登录已过期，请重新登录", "unauthorized");
  }
  if (row.status !== "active") throw httpError(401, "账号已停用", "unauthorized");
  return toActor(row);
}

export async function login(input: unknown, meta: { ip?: string; userAgent?: string }) {
  const body = loginSchema.parse(input);
  const ip = meta.ip ?? "";
  if (tooMany(ip)) throw httpError(429, "尝试过于频繁，请十分钟后再试", "rate_limited");
  const found = await pool.query<{
    id: string;
    username: string;
    display_name: string;
    status: string;
    password_salt: string;
    password_hash: string;
    role_id: string;
  }>(
    `SELECT id, username, display_name, status, password_salt, password_hash, role_id
     FROM admin_users WHERE username = $1`,
    [body.username],
  );
  const user = found.rows[0];
  const matched = user
    ? checkPassphrase(body.password, user.password_salt, user.password_hash)
    : checkPassphrase(body.password, DUMMY_SALT, DUMMY_HASH);
  if (!user || !matched || user.status !== "active") {
    noteFailure(ip);
    await writeAudit({
      adminId: user?.id ?? null,
      username: body.username,
      action: "登录失败",
      target: body.username,
      ip: meta.ip,
    });
    throw httpError(401, "账号或密码不正确", "unauthorized");
  }
  failures.delete(ip);
  const token = randomBytes(32).toString("hex");
  const sessionId = randomUUID();
  const expiresAt = new Date(Date.now() + SESSION_MS);
  await pool.query(
    `INSERT INTO admin_sessions (id, admin_id, token_hash, expires_at, ip, user_agent)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [sessionId, user.id, hashToken(token), expiresAt, meta.ip ?? null, meta.userAgent ?? null],
  );
  await pool.query("UPDATE admin_users SET last_login_at = now() WHERE id = $1", [user.id]);
  const actor = await authenticate(token);
  await writeAudit({ adminId: actor.id, username: actor.username, action: "登录", ip: meta.ip });
  return { token, expiresAt: expiresAt.toISOString(), admin: toProfile(actor) };
}

export async function logout(token: string, ip?: string) {
  if (!token) return;
  const row = await loadByToken(token);
  await pool.query("DELETE FROM admin_sessions WHERE token_hash = $1", [hashToken(token)]);
  if (!row) return;
  await writeAudit({
    adminId: row.id,
    username: row.username,
    action: "退出",
    ip,
  });
}

export async function changePassword(actor: AdminActor, input: unknown, ip?: string) {
  const body = passwordSchema.parse(input);
  const found = await pool.query<{ password_salt: string; password_hash: string }>(
    "SELECT password_salt, password_hash FROM admin_users WHERE id = $1",
    [actor.id],
  );
  const row = found.rows[0];
  if (!row || !checkPassphrase(body.oldPassword, row.password_salt, row.password_hash)) {
    throw httpError(400, "原密码不正确", "bad_request");
  }
  const next = hashPassphrase(body.newPassword);
  await pool.query(
    `UPDATE admin_users
     SET password_salt = $2, password_hash = $3, updated_at = now()
     WHERE id = $1`,
    [actor.id, next.salt, next.hash],
  );
  await pool.query("DELETE FROM admin_sessions WHERE admin_id = $1 AND id <> $2", [actor.id, actor.sessionId]);
  await writeAudit({ adminId: actor.id, username: actor.username, action: "修改密码", ip });
}

async function grant(roleId: string, codes: readonly string[]) {
  await pool.query("DELETE FROM admin_role_permissions WHERE role_id = $1", [roleId]);
  for (const code of codes) {
    await pool.query(
      "INSERT INTO admin_role_permissions (role_id, permission_code) VALUES ($1, $2) ON CONFLICT DO NOTHING",
      [roleId, code],
    );
  }
}

export async function seedRbac() {
  for (const item of permissionCatalog) {
    await pool.query(
      `INSERT INTO admin_permissions (code, name, group_name)
       VALUES ($1, $2, $3)
       ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, group_name = EXCLUDED.group_name`,
      [item.code, item.name, item.group],
    );
  }
  for (const role of builtInRoles) {
    const inserted = await pool.query(
      `INSERT INTO admin_roles (id, code, name, built_in)
       VALUES ($1, $2, $3, true)
       ON CONFLICT (code) DO NOTHING
       RETURNING id`,
      [role.id, role.code, role.name],
    );
    if (inserted.rowCount || role.code === "super") await grant(role.id, role.permissions);
  }
  const existing = await pool.query("SELECT id FROM admin_users LIMIT 1");
  if (existing.rowCount) return;
  const password = hashPassphrase(config.ADMIN_TOKEN);
  await pool.query(
    `INSERT INTO admin_users (id, username, display_name, password_salt, password_hash, status, role_id)
     VALUES ($1, 'admin', '超级管理员', $2, $3, 'active', $4)`,
    [randomUUID(), password.salt, password.hash, builtInRoles[0].id],
  );
}

export function permissionList() {
  return permissionCatalog.map((item) => ({ code: item.code, name: item.name, group: item.group }));
}

export function checkedPermissionCodes(codes: string[]) {
  const unique = [...new Set(codes)];
  if (unique.length === 0) throw httpError(400, "至少选择一项权限", "bad_request");
  if (unique.some((code) => !knownCodes.has(code))) throw httpError(400, "权限不正确", "bad_request");
  return unique;
}
