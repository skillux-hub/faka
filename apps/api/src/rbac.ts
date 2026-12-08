import { randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { writeAudit } from "./audit.js";
import { type AdminActor, checkedPermissionCodes, httpError, permissionCatalog } from "./access.js";
import { hashPassphrase } from "./crypto.js";
import { pool } from "./db.js";

const createAdminSchema = z.object({
  username: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{2,31}$/),
  displayName: z.string().trim().min(1).max(40),
  password: z.string().min(8).max(128),
  roleId: z.string().uuid(),
});

const updateAdminSchema = z
  .object({
    displayName: z.string().trim().min(1).max(40).optional(),
    roleId: z.string().uuid().optional(),
    status: z.enum(["active", "disabled"]).optional(),
    password: z.string().min(8).max(128).optional(),
  })
  .refine((body) => body.displayName || body.roleId || body.status || body.password, {
    message: "没有要修改的内容",
  });

const roleSchema = z.object({
  name: z.string().trim().min(1).max(40),
  permissionCodes: z.array(z.string()).max(40),
});

type AdminRow = {
  id: string;
  username: string;
  display_name: string;
  status: string;
  role_code: string;
  role_id: string;
};

async function assertRole(roleId: string) {
  const found = await pool.query<{ id: string; code: string }>("SELECT id, code FROM admin_roles WHERE id = $1", [roleId]);
  if (!found.rows[0]) throw httpError(404, "角色不存在", "not_found");
  return found.rows[0];
}

async function assertKeepsSuper(client: { query: typeof pool.query }, id: string, leaving: boolean) {
  if (!leaving) return;
  const others = await client.query<{ n: number }>(
    `SELECT count(*)::int AS n
     FROM admin_users u
     JOIN admin_roles r ON r.id = u.role_id
     WHERE r.code = 'super' AND u.status = 'active' AND u.id <> $1`,
    [id],
  );
  if ((others.rows[0]?.n ?? 0) < 1) throw httpError(409, "至少保留一名启用的超级管理员", "conflict");
}

export async function listAdmins() {
  const result = await pool.query(
    `SELECT u.id, u.username, u.display_name, u.status, u.created_at, u.last_login_at,
            r.id AS role_id, r.code AS role_code, r.name AS role_name
     FROM admin_users u
     JOIN admin_roles r ON r.id = u.role_id
     ORDER BY u.created_at`,
  );
  return result.rows;
}

export async function createAdmin(actor: AdminActor, input: unknown, ip?: string) {
  const body = createAdminSchema.parse(input);
  await assertRole(body.roleId);
  const password = hashPassphrase(body.password);
  try {
    await pool.query(
      `INSERT INTO admin_users (id, username, display_name, password_salt, password_hash, status, role_id)
       VALUES ($1, $2, $3, $4, $5, 'active', $6)`,
      [randomUUID(), body.username, body.displayName, password.salt, password.hash, body.roleId],
    );
  } catch (error) {
    if ((error as { code?: string }).code === "23505") throw httpError(409, "用户名已存在", "conflict");
    throw error;
  }
  await writeAudit({
    adminId: actor.id,
    username: actor.username,
    action: "新建管理员",
    target: body.username,
    detail: { roleId: body.roleId },
    ip,
  });
}

export async function updateAdmin(actor: AdminActor, id: string, input: unknown, ip?: string) {
  const body = updateAdminSchema.parse(input);
  const client = await pool.connect();
  let username = "";
  try {
    await client.query("BEGIN");
    const current = await client.query<AdminRow>(
      `SELECT u.id, u.username, u.display_name, u.status, u.role_id, r.code AS role_code
       FROM admin_users u
       JOIN admin_roles r ON r.id = u.role_id
       WHERE u.id = $1
       FOR UPDATE OF u`,
      [id],
    );
    const row = current.rows[0];
    if (!row) throw httpError(404, "管理员不存在", "not_found");
    username = row.username;
    const nextRole = body.roleId ? await assertRole(body.roleId) : { id: row.role_id, code: row.role_code };
    const nextStatus = body.status ?? row.status;
    if (actor.id === id && nextStatus === "disabled") throw httpError(409, "不能停用自己", "conflict");
    const leaving =
      row.role_code === "super" && row.status === "active" && (nextRole.code !== "super" || nextStatus !== "active");
    await assertKeepsSuper(client, id, leaving);
    const password = body.password ? hashPassphrase(body.password) : null;
    await client.query(
      `UPDATE admin_users
       SET display_name = $2,
           role_id = $3,
           status = $4,
           password_salt = COALESCE($5, password_salt),
           password_hash = COALESCE($6, password_hash),
           updated_at = now()
       WHERE id = $1`,
      [id, body.displayName ?? row.display_name, nextRole.id, nextStatus, password?.salt ?? null, password?.hash ?? null],
    );
    if (nextStatus === "disabled") await client.query("DELETE FROM admin_sessions WHERE admin_id = $1", [id]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  await writeAudit({
    adminId: actor.id,
    username: actor.username,
    action: "修改管理员",
    target: username,
    detail: {
      displayName: body.displayName,
      roleId: body.roleId,
      status: body.status,
      passwordReset: Boolean(body.password),
    },
    ip,
  });
}

export async function deleteAdmin(actor: AdminActor, id: string, ip?: string) {
  if (actor.id === id) throw httpError(409, "不能删除自己", "conflict");
  const client = await pool.connect();
  let username = "";
  try {
    await client.query("BEGIN");
    const current = await client.query<AdminRow>(
      `SELECT u.id, u.username, u.display_name, u.status, u.role_id, r.code AS role_code
       FROM admin_users u
       JOIN admin_roles r ON r.id = u.role_id
       WHERE u.id = $1
       FOR UPDATE OF u`,
      [id],
    );
    const row = current.rows[0];
    if (!row) throw httpError(404, "管理员不存在", "not_found");
    username = row.username;
    await assertKeepsSuper(client, id, row.role_code === "super" && row.status === "active");
    await client.query("DELETE FROM admin_users WHERE id = $1", [id]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  await writeAudit({
    adminId: actor.id,
    username: actor.username,
    action: "删除管理员",
    target: username,
    ip,
  });
}

export async function listRoles() {
  const result = await pool.query<{
    id: string;
    code: string;
    name: string;
    built_in: boolean;
    permissions: string[] | null;
  }>(
    `SELECT r.id, r.code, r.name, r.built_in,
            array_remove(array_agg(p.permission_code), NULL) AS permissions
     FROM admin_roles r
     LEFT JOIN admin_role_permissions p ON p.role_id = r.id
     GROUP BY r.id
     ORDER BY r.built_in DESC, r.created_at`,
  );
  const everyCode = permissionCatalog.map((item) => item.code);
  return result.rows.map((row) => ({
    id: row.id,
    code: row.code,
    name: row.name,
    builtIn: row.built_in,
    permissionCodes: row.code === "super" ? everyCode : (row.permissions ?? []),
  }));
}

export async function createRole(actor: AdminActor, input: unknown, ip?: string) {
  const body = roleSchema.parse(input);
  const codes = checkedPermissionCodes(body.permissionCodes);
  const id = randomUUID();
  const code = `r${randomBytes(4).toString("hex")}`;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("INSERT INTO admin_roles (id, code, name, built_in) VALUES ($1, $2, $3, false)", [
      id,
      code,
      body.name,
    ]);
    for (const permission of codes) {
      await client.query("INSERT INTO admin_role_permissions (role_id, permission_code) VALUES ($1, $2)", [id, permission]);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  await writeAudit({
    adminId: actor.id,
    username: actor.username,
    action: "新建角色",
    target: body.name,
    detail: { permissionCodes: codes },
    ip,
  });
}

export async function updateRole(actor: AdminActor, id: string, input: unknown, ip?: string) {
  const body = roleSchema.parse(input);
  const codes = checkedPermissionCodes(body.permissionCodes);
  const found = await pool.query<{ code: string; name: string; built_in: boolean }>(
    "SELECT code, name, built_in FROM admin_roles WHERE id = $1",
    [id],
  );
  const role = found.rows[0];
  if (!role) throw httpError(404, "角色不存在", "not_found");
  if (role.code === "super") throw httpError(409, "超级管理员始终拥有全部权限", "conflict");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("UPDATE admin_roles SET name = $2 WHERE id = $1", [id, body.name]);
    await client.query("DELETE FROM admin_role_permissions WHERE role_id = $1", [id]);
    for (const permission of codes) {
      await client.query("INSERT INTO admin_role_permissions (role_id, permission_code) VALUES ($1, $2)", [id, permission]);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  await writeAudit({
    adminId: actor.id,
    username: actor.username,
    action: "修改角色",
    target: body.name,
    detail: { permissionCodes: codes },
    ip,
  });
}

export async function deleteRole(actor: AdminActor, id: string, ip?: string) {
  const found = await pool.query<{ name: string; built_in: boolean }>("SELECT name, built_in FROM admin_roles WHERE id = $1", [id]);
  const role = found.rows[0];
  if (!role) throw httpError(404, "角色不存在", "not_found");
  if (role.built_in) throw httpError(409, "不能删除内置角色", "conflict");
  const used = await pool.query("SELECT id FROM admin_users WHERE role_id = $1 LIMIT 1", [id]);
  if (used.rowCount) throw httpError(409, "仍有管理员使用该角色", "conflict");
  await pool.query("DELETE FROM admin_roles WHERE id = $1", [id]);
  await writeAudit({
    adminId: actor.id,
    username: actor.username,
    action: "删除角色",
    target: role.name,
    ip,
  });
}
