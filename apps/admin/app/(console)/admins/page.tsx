"use client";

import { FormEvent, useEffect, useState } from "react";
import { api, formatTime } from "../../../lib/api";
import { useSession } from "../../../lib/session";
import { PageHeading } from "../../../lib/ui";

type AdminRow = {
  id: string;
  username: string;
  display_name: string;
  status: string;
  last_login_at: string | null;
  role_id: string;
  role_name: string;
};

type RoleOption = { id: string; name: string };

export default function AdminsPage() {
  const { profile } = useSession();
  const [admins, setAdmins] = useState<AdminRow[]>([]);
  const [roles, setRoles] = useState<RoleOption[]>([]);
  const [message, setMessage] = useState("");
  const canManage = profile?.permissions.includes("admin.manage") ?? false;

  async function refresh() {
    const [adminBody, roleBody] = await Promise.all([
      api<{ admins: AdminRow[] }>("/admin/api/admins"),
      profile?.permissions.includes("role.view") || profile?.permissions.includes("admin.manage")
        ? api<{ roles: RoleOption[] }>("/admin/api/roles")
        : Promise.resolve({ roles: [] as RoleOption[] }),
    ]);
    setAdmins(adminBody.admins);
    setRoles(roleBody.roles);
  }

  useEffect(() => {
    if (!profile) return;
    refresh().catch((error) => setMessage(error instanceof Error ? error.message : "加载失败"));
  }, [profile]);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setMessage("");
    await api("/admin/api/admins", {
      method: "POST",
      body: JSON.stringify({
        username: data.get("username"),
        displayName: data.get("displayName"),
        password: data.get("password"),
        roleId: data.get("roleId"),
      }),
    });
    form.reset();
    setMessage("管理员已创建");
    await refresh();
  }

  return (
    <>
      <PageHeading title="管理员" eyebrow="System / Team" />
      {message ? <p className="muted">{message}</p> : null}
      {canManage && roles.length > 0 ? (
        <form
          className="form-band"
          onSubmit={(event) => {
            void create(event).catch((error) => setMessage(error instanceof Error ? error.message : "创建失败"));
          }}
        >
          <label>用户名<input name="username" placeholder="字母开头" required /></label>
          <label>显示名称<input name="displayName" placeholder="显示名称" required /></label>
          <label>初始密码<input name="password" type="password" placeholder="至少 8 位" minLength={8} required /></label>
          <label>分配角色<select name="roleId" defaultValue={roles[0]?.id} required>
            {roles.map((role) => (
              <option key={role.id} value={role.id}>
                {role.name}
              </option>
            ))}
          </select></label>
          <button type="submit">新建</button>
        </form>
      ) : null}
      <div className="table-scroll" style={{ marginTop: 24 }}><table className="admin-table">
        <thead>
          <tr>
            <th>用户名</th>
            <th>显示名</th>
            <th>角色</th>
            <th>状态</th>
            <th>最近登录</th>
            {canManage ? <th>重置密码</th> : null}
            {canManage ? <th></th> : null}
          </tr>
        </thead>
        <tbody>
          {admins.map((admin) => (
            <tr key={admin.id}>
              <td>{admin.username}</td>
              {canManage ? (
                <AdminEditor
                  admin={admin}
                  roles={roles.length ? roles : [{ id: admin.role_id, name: admin.role_name }]}
                  self={admin.id === profile?.id}
                  onError={setMessage}
                  onSaved={async (text) => {
                    setMessage(text);
                    await refresh();
                  }}
                />
              ) : (
                <>
                  <td>{admin.display_name}</td>
                  <td>{admin.role_name}</td>
                  <td>{admin.status === "active" ? "启用" : "停用"}</td>
                  <td>{formatTime(admin.last_login_at)}</td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table></div>
    </>
  );
}

function AdminEditor({
  admin,
  roles,
  self,
  onSaved,
  onError,
}: {
  admin: AdminRow;
  roles: RoleOption[];
  self: boolean;
  onSaved: (message: string) => Promise<void>;
  onError: (message: string) => void;
}) {
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const password = String(form.get("password") ?? "");
    const status = form.get("status");
    await api(`/admin/api/admins/${admin.id}`, {
      method: "PATCH",
      body: JSON.stringify({
        displayName: form.get("displayName"),
        roleId: form.get("roleId"),
        ...(typeof status === "string" ? { status } : {}),
        ...(password ? { password } : {}),
      }),
    });
    await onSaved("已保存");
  }

  return (
    <>
      <td><input form={`admin-${admin.id}`} name="displayName" defaultValue={admin.display_name} aria-label="显示名" required /></td>
      <td><select form={`admin-${admin.id}`} name="roleId" defaultValue={admin.role_id} aria-label="角色">
            {roles.map((role) => (
              <option key={role.id} value={role.id}>
                {role.name}
              </option>
            ))}
          </select></td>
      <td><select form={`admin-${admin.id}`} name="status" defaultValue={admin.status} aria-label="状态" disabled={self}>
            <option value="active">启用</option>
            <option value="disabled">停用</option>
          </select></td>
      <td><span className="muted">{formatTime(admin.last_login_at)}</span></td>
      <td><input form={`admin-${admin.id}`} name="password" type="password" placeholder="留空则不改" aria-label="重置密码" /></td>
      <td><form id={`admin-${admin.id}`} className="row" onSubmit={(event) => { void save(event).catch((error) => onError(error instanceof Error ? error.message : "保存失败")); }}>
          <button type="submit">保存</button>
          {self ? null : (
            <button
              type="button"
              className="danger"
              onClick={() => {
                void api(`/admin/api/admins/${admin.id}`, { method: "DELETE" })
                  .then(() => onSaved("已删除"))
                  .catch((error) => onError(error instanceof Error ? error.message : "删除失败"));
              }}
            >
              删除
            </button>
          )}
        </form>
      </td>
    </>
  );
}
