"use client";

import { FormEvent, useEffect, useState } from "react";
import { api } from "../../../lib/api";
import { useSession } from "../../../lib/session";
import { PageHeading } from "../../../lib/ui";

type Permission = { code: string; name: string; group: string };
type Role = { id: string; code: string; name: string; builtIn: boolean; permissionCodes: string[] };

export default function RolesPage() {
  const { profile } = useSession();
  const [roles, setRoles] = useState<Role[]>([]);
  const [permissions, setPermissions] = useState<Permission[]>([]);
  const [message, setMessage] = useState("");
  const [draft, setDraft] = useState<string[]>([]);
  const canManage = profile?.permissions.includes("role.manage") ?? false;
  const groups = [...new Set(permissions.map((item) => item.group))];

  async function refresh() {
    const [roleBody, permissionBody] = await Promise.all([
      api<{ roles: Role[] }>("/admin/api/roles"),
      api<{ permissions: Permission[] }>("/admin/api/permissions"),
    ]);
    setRoles(roleBody.roles);
    setPermissions(permissionBody.permissions);
  }

  useEffect(() => {
    if (!profile) return;
    refresh().catch((error) => setMessage(error instanceof Error ? error.message : "加载失败"));
  }, [profile]);

  function toggle(code: string) {
    setDraft((current) => (current.includes(code) ? current.filter((item) => item !== code) : [...current, code]));
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const name = String(new FormData(form).get("name") ?? "");
    await api("/admin/api/roles", { method: "POST", body: JSON.stringify({ name, permissionCodes: draft }) });
    form.reset();
    setDraft([]);
    setMessage("角色已创建");
    await refresh();
  }

  return (
    <>
      <PageHeading title="角色权限" eyebrow="System / Permissions" />
      {message ? <p className="muted">{message}</p> : null}
      {roles.map((role) => (
        <RoleCard
          key={role.id}
          role={role}
          permissions={permissions}
          groups={groups}
          canManage={canManage}
          onMessage={setMessage}
          onSaved={refresh}
        />
      ))}
      {canManage ? (
        <form
          className="panel"
          onSubmit={(event) => {
            void create(event).catch((error) => setMessage(error instanceof Error ? error.message : "创建失败"));
          }}
        >
          <h2>新建角色</h2>
          <div className="row">
            <input name="name" placeholder="角色名称" required />
            <button type="submit">创建</button>
          </div>
          <PermissionChecks groups={groups} permissions={permissions} selected={draft} disabled={false} onToggle={toggle} />
        </form>
      ) : null}
    </>
  );
}

function RoleCard({
  role,
  permissions,
  groups,
  canManage,
  onMessage,
  onSaved,
}: {
  role: Role;
  permissions: Permission[];
  groups: string[];
  canManage: boolean;
  onMessage: (message: string) => void;
  onSaved: () => Promise<void>;
}) {
  const [selected, setSelected] = useState(role.permissionCodes);
  const [name, setName] = useState(role.name);
  const locked = role.code === "super";

  useEffect(() => {
    setSelected(role.permissionCodes);
    setName(role.name);
  }, [role]);

  return (
    <section className="panel">
      <div className="row">
        <input value={name} aria-label="角色名称" disabled={!canManage || locked} onChange={(event) => setName(event.target.value)} />
        <span className="muted">{role.builtIn ? "内置" : role.code}</span>
        {canManage && !locked ? (
          <button
            type="button"
            onClick={() => {
              void api(`/admin/api/roles/${role.id}`, {
                method: "PATCH",
                body: JSON.stringify({ name, permissionCodes: selected }),
              })
                .then(async () => {
                  onMessage("角色已保存");
                  await onSaved();
                })
                .catch((error) => onMessage(error instanceof Error ? error.message : "保存失败"));
            }}
          >
            保存
          </button>
        ) : null}
        {canManage && !role.builtIn ? (
          <button
            type="button"
            className="danger"
            onClick={() => {
              void api(`/admin/api/roles/${role.id}`, { method: "DELETE" })
                .then(async () => {
                  onMessage("角色已删除");
                  await onSaved();
                })
                .catch((error) => onMessage(error instanceof Error ? error.message : "删除失败"));
            }}
          >
            删除
          </button>
        ) : null}
      </div>
      <PermissionChecks
        groups={groups}
        permissions={permissions}
        selected={selected}
        disabled={!canManage || locked}
        onToggle={(code) => setSelected((current) => (current.includes(code) ? current.filter((item) => item !== code) : [...current, code]))}
      />
    </section>
  );
}

function PermissionChecks({
  groups,
  permissions,
  selected,
  disabled,
  onToggle,
}: {
  groups: string[];
  permissions: Permission[];
  selected: string[];
  disabled: boolean;
  onToggle: (code: string) => void;
}) {
  return (
    <>
      {groups.map((group) => (
        <div key={group}>
          <h3>{group}</h3>
          <div className="checks">
            {permissions
              .filter((item) => item.group === group)
              .map((item) => (
                <label key={item.code}>
                  <input type="checkbox" checked={selected.includes(item.code)} disabled={disabled} onChange={() => onToggle(item.code)} />
                  {item.name}
                </label>
              ))}
          </div>
        </div>
      ))}
    </>
  );
}
