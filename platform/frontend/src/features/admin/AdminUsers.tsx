// This file is part of Prometheus
// https://inl.gov/super-intelligence/prometheus/
//
// Copyright 2026 Battelle Energy Alliance, LLC
// All rights reserved, see NOTICE.txt for full restrictions
// https://github.com/idaholab/prometheus_core/blob/main/NOTICE.txt
//
// Licensed under the MIT License, please see LICENSE for details
// https://github.com/idaholab/prometheus_core/blob/main/LICENSE
//
// SPDX-License-Identifier: MIT

import { useRef, useState } from "react";
import { Plus, Shield, User } from "lucide-react";
import type { AdminUser } from "@/lib/api/types";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { DataTable, type DataTableColumn } from "@/components/ui/DataTable";
import { StatusPill } from "@/components/ui/StatusPill";
import { Tag } from "@/components/ui/Tag";
import { apiErrorMessage } from "@/lib/api/baseApi";
import {
  useCreateAdminUserMutation,
  useDeleteAdminUserMutation,
  useListAdminUsersQuery,
  useUpdateAdminUserMutation,
  LIST_MAX_AGE_SECONDS,
} from "./adminApi";

/**
 * Org settings > Members & roles. Create/edit use native <dialog class="modal">
 * (DaisyUI's modal pattern), controlled via refs rather
 * than a boolean + conditional render so DaisyUI's open/close transition and
 * backdrop-click-to-close (`method="dialog"` inside the form) work for free.
 *
 * Server data comes from RTK Query (adminApi.ts): the list is cached, and a
 * create, edit or delete invalidates it so it refetches. Coming back to the
 * tab shows the cached list at once, and refreshes it once it's older than
 * LIST_MAX_AGE_SECONDS.
 */
export function AdminUsers() {
  const list = useListAdminUsersQuery(undefined, { refetchOnMountOrArgChange: LIST_MAX_AGE_SECONDS });
  // A failed load shows its error in place of the table, never rows from before
  // it. RTK keeps the error while the list refetches, so it stays up until a load succeeds
  const loadError = list.error ? apiErrorMessage(list.error, "Could not load users") : "";
  const users = list.error ? null : (list.data ?? null);
  const [createUser] = useCreateAdminUserMutation();
  const [updateUser] = useUpdateAdminUserMutation();
  const [deleteUser] = useDeleteAdminUserMutation();
  const [deleteError, setDeleteError] = useState("");

  const createDialogRef = useRef<HTMLDialogElement>(null);
  const [createUsername, setCreateUsername] = useState("");
  const [createPassword, setCreatePassword] = useState("");
  const [createRole, setCreateRole] = useState("user");
  const [createError, setCreateError] = useState("");
  const [creating, setCreating] = useState(false);

  const editDialogRef = useRef<HTMLDialogElement>(null);
  const [editing, setEditing] = useState<AdminUser | null>(null);
  const [editRole, setEditRole] = useState("user");
  const [editActive, setEditActive] = useState(true);
  const [editPassword, setEditPassword] = useState("");
  const [editError, setEditError] = useState("");
  const [saving, setSaving] = useState(false);

  const openCreate = () => {
    setCreateUsername("");
    setCreatePassword("");
    setCreateRole("user");
    setCreateError("");
    createDialogRef.current?.showModal();
  };

  const submitCreate = async () => {
    if (!createUsername.trim() || !createPassword) {
      setCreateError("Username and password are required");
      return;
    }
    setCreating(true);
    setCreateError("");
    try {
      await createUser({ username: createUsername, password: createPassword, role: createRole }).unwrap();
      createDialogRef.current?.close();
    } catch (err) {
      setCreateError(apiErrorMessage(err, "Could not create user"));
    } finally {
      setCreating(false);
    }
  };

  const openEdit = (user: AdminUser) => {
    setEditing(user);
    setEditRole(user.role);
    setEditActive(user.is_active);
    setEditPassword("");
    setEditError("");
    editDialogRef.current?.showModal();
  };

  const submitEdit = async () => {
    if (!editing) return;
    setSaving(true);
    setEditError("");
    try {
      await updateUser({
        id: editing.id,
        patch: {
          role: editRole,
          is_active: editActive,
          ...(editPassword ? { password: editPassword } : {}),
        },
      }).unwrap();
      editDialogRef.current?.close();
    } catch (err) {
      setEditError(apiErrorMessage(err, "Could not update user"));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (user: AdminUser) => {
    if (!window.confirm(`Delete user "${user.username}"? This cannot be undone.`)) return;
    setDeleteError("");
    try {
      await deleteUser(user.id).unwrap();
    } catch (err) {
      setDeleteError(apiErrorMessage(err, "Could not delete user"));
    }
  };

  const columns: DataTableColumn<AdminUser>[] = [
    { id: "username", header: "Username", value: (u) => u.username },
    {
      id: "role",
      header: "Role",
      cell: (u) => <Tag label={u.role} icon={u.role === "admin" ? Shield : User} />,
    },
    { id: "provider", header: "Provider", value: (u) => u.provider, className: "text-content-subtle" },
    {
      id: "status",
      header: "Status",
      cell: (u) => (
        <StatusPill label={u.is_active ? "active" : "inactive"} tone={u.is_active ? "success" : "neutral"} />
      ),
    },
    {
      id: "lastLogin",
      header: "Last login",
      value: (u) => (u.last_login_at ? new Date(u.last_login_at).toLocaleString() : "never"),
      className: "text-content-subtle",
    },
    {
      id: "actions",
      header: "Actions",
      cell: (u) => (
        <div className="flex gap-1">
          <Button size="xs" outline label="Edit" srLabel={u.username} onClick={() => openEdit(u)} />
          <Button
            size="xs"
            variant="error"
            outline
            label="Delete"
            srLabel={u.username}
            onClick={() => handleDelete(u)}
          />
        </div>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-4 p-4 flex-1 overflow-y-auto">
      <div className="flex items-center justify-between">
        <h3>Users</h3>
        <Button variant="primary" size="sm" icon={<Plus />} label="New user" onClick={openCreate} />
      </div>

      {deleteError && <Alert tone="error">{deleteError}</Alert>}

      {loadError ? (
        <Alert tone="error">{loadError}</Alert>
      ) : users === null ? (
        <div className="text-sm text-content-subtle">Loading...</div>
      ) : (
        <DataTable data={users} columns={columns} rowId={(u) => u.id} empty="No users yet." label="Users" />
      )}

      <dialog ref={createDialogRef} className="modal" aria-labelledby="admin-create-title">
        <div className="modal-box max-w-sm">
          <h3 id="admin-create-title" className="font-medium mb-3">
            New user
          </h3>
          <div className="space-y-3">
            {createError && <Alert tone="error">{createError}</Alert>}
            <div className="form-control">
              <label className="label pb-1" htmlFor="admin-create-username">
                <span className="label-text text-xs uppercase tracking-wider">Username</span>
              </label>
              <input
                id="admin-create-username"
                className="input input-bordered w-full"
                value={createUsername}
                onChange={(e) => setCreateUsername(e.target.value)}
                autoFocus
              />
            </div>
            <div className="form-control">
              <label className="label pb-1" htmlFor="admin-create-password">
                <span className="label-text text-xs uppercase tracking-wider">Password</span>
              </label>
              <input
                id="admin-create-password"
                className="input input-bordered w-full"
                type="password"
                value={createPassword}
                onChange={(e) => setCreatePassword(e.target.value)}
              />
            </div>
            <div className="form-control">
              <label className="label pb-1" htmlFor="admin-create-role">
                <span className="label-text text-xs uppercase tracking-wider">Role</span>
              </label>
              <select
                id="admin-create-role"
                className="select select-bordered w-full"
                value={createRole}
                onChange={(e) => setCreateRole(e.target.value)}
              >
                <option value="user">user</option>
                <option value="admin">admin</option>
              </select>
            </div>
          </div>
          <div className="modal-action">
            <form method="dialog">
              <Button variant="ghost" size="sm" type="submit" label="Cancel" />
            </form>
            <Button
              variant="primary"
              size="sm"
              type="submit"
              label={creating ? "Creating..." : "Create"}
              loading={creating}
              onClick={submitCreate}
            />
          </div>
        </div>
        <form method="dialog" className="modal-backdrop">
          <button>close</button>
        </form>
      </dialog>

      <dialog ref={editDialogRef} className="modal" aria-labelledby="admin-edit-title">
        <div className="modal-box max-w-sm">
          <h3 id="admin-edit-title" className="font-medium mb-3">
            Edit {editing?.username}
          </h3>
          <div className="space-y-3">
            {editError && <Alert tone="error">{editError}</Alert>}
            <div className="form-control">
              <label className="label pb-1" htmlFor="admin-edit-role">
                <span className="label-text text-xs uppercase tracking-wider">Role</span>
              </label>
              <select
                id="admin-edit-role"
                className="select select-bordered w-full"
                value={editRole}
                onChange={(e) => setEditRole(e.target.value)}
              >
                <option value="user">user</option>
                <option value="admin">admin</option>
              </select>
            </div>
            <div className="form-control">
              <label className="label cursor-pointer justify-start gap-2">
                <input
                  type="checkbox"
                  className="checkbox checkbox-sm"
                  checked={editActive}
                  onChange={(e) => setEditActive(e.target.checked)}
                />
                <span className="label-text text-xs uppercase tracking-wider">Active</span>
              </label>
            </div>
            <div className="form-control">
              <label className="label pb-1" htmlFor="admin-edit-password">
                <span className="label-text text-xs uppercase tracking-wider">New password (optional)</span>
              </label>
              <input
                id="admin-edit-password"
                className="input input-bordered w-full"
                type="password"
                placeholder="Leave blank to keep current password"
                value={editPassword}
                onChange={(e) => setEditPassword(e.target.value)}
              />
            </div>
          </div>
          <div className="modal-action">
            <form method="dialog">
              <Button variant="ghost" size="sm" type="submit" label="Cancel" />
            </form>
            <Button
              variant="primary"
              size="sm"
              type="submit"
              label={saving ? "Saving..." : "Save"}
              loading={saving}
              onClick={submitEdit}
            />
          </div>
        </div>
        <form method="dialog" className="modal-backdrop">
          <button>close</button>
        </form>
      </dialog>
    </div>
  );
}
