import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api } from '../../lib/api';
import { ALL_PERMISSIONS, PERMISSION_GROUPS } from '../../lib/permissions';
import { ROLE_LABELS } from '../../lib/utils';
import type { ApiResponse, Role } from '../../types';

interface UserRow {
  _id: string;
  employeeId: string;
  name: string;
  email: string;
  role: Role;
  department?: string;
  isActive: boolean;
  permissions?: string[];
  customPermissions?: boolean;
}

const ROLES: Role[] = [
  'ADMIN',
  'PRODUCTION_CHEMIST',
  'QC_OFFICER',
  'PACKING_OPERATOR',
  'STERILIZATION_OPERATOR',
  'QA_APPROVER',
  'DISPATCH_USER',
];

const EMPTY = {
  employeeId: '',
  name: '',
  email: '',
  password: '',
  role: 'PRODUCTION_CHEMIST' as Role,
  department: '',
};

function errorMessage(err: unknown, fallback: string) {
  return (
    (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error
      ?.message ?? fallback
  );
}

export function UsersPage() {
  const queryClient = useQueryClient();
  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [passwordUser, setPasswordUser] = useState<UserRow | null>(null);
  const [passwordForm, setPasswordForm] = useState({ password: '', confirm: '' });
  const [passwordError, setPasswordError] = useState('');

  const [permissionUser, setPermissionUser] = useState<UserRow | null>(null);
  const [selectedPermissions, setSelectedPermissions] = useState<string[]>([]);
  const [permissionError, setPermissionError] = useState('');

  const users = useQuery({
    queryKey: ['users'],
    queryFn: async () => {
      const { data } = await api.get<ApiResponse<UserRow[]>>('/users');
      return data.data;
    },
  });

  const create = useMutation({
    mutationFn: async () => {
      await api.post('/users', form);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['users'] });
      setForm(EMPTY);
      setShowForm(false);
      setError('');
      setNotice('User created successfully.');
    },
    onError: (err: unknown) => setError(errorMessage(err, 'Create failed')),
  });

  const update = useMutation({
    mutationFn: async () => {
      if (!editId) return;
      await api.patch(`/users/${editId}`, {
        name: form.name,
        email: form.email,
        role: form.role,
        department: form.department,
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['users'] });
      setEditId(null);
      setForm(EMPTY);
      setShowForm(false);
      setError('');
      setNotice('User updated successfully.');
    },
    onError: (err: unknown) => setError(errorMessage(err, 'Update failed')),
  });

  const changePassword = useMutation({
    mutationFn: async () => {
      if (!passwordUser) return;
      await api.patch(`/users/${passwordUser._id}/password`, {
        password: passwordForm.password,
      });
    },
    onSuccess: () => {
      setNotice(`Password updated for ${passwordUser?.name ?? 'user'}.`);
      setPasswordUser(null);
      setPasswordForm({ password: '', confirm: '' });
      setPasswordError('');
    },
    onError: (err: unknown) => setPasswordError(errorMessage(err, 'Password update failed')),
  });

  const savePermissions = useMutation({
    mutationFn: async () => {
      if (!permissionUser) return;
      await api.patch(`/users/${permissionUser._id}`, { permissions: selectedPermissions });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['users'] });
      setNotice(`Permissions updated for ${permissionUser?.name ?? 'user'}.`);
      setPermissionUser(null);
      setPermissionError('');
    },
    onError: (err: unknown) => setPermissionError(errorMessage(err, 'Permission update failed')),
  });

  const resetPermissions = useMutation({
    mutationFn: async () => {
      if (!permissionUser) return;
      await api.patch(`/users/${permissionUser._id}`, { resetPermissions: true });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['users'] });
      setNotice(`Permissions reset to role defaults for ${permissionUser?.name ?? 'user'}.`);
      setPermissionUser(null);
      setPermissionError('');
    },
    onError: (err: unknown) => setPermissionError(errorMessage(err, 'Reset failed')),
  });

  const deactivate = useMutation({
    mutationFn: async (id: string) => {
      await api.post(`/users/${id}/deactivate`);
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['users'] }),
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (editId) update.mutate();
    else create.mutate();
  }

  function onPasswordSubmit(e: FormEvent) {
    e.preventDefault();
    setPasswordError('');
    if (passwordForm.password.length < 8) {
      setPasswordError('Password must be at least 8 characters.');
      return;
    }
    if (passwordForm.password !== passwordForm.confirm) {
      setPasswordError('Passwords do not match.');
      return;
    }
    changePassword.mutate();
  }

  function startEdit(u: UserRow) {
    setEditId(u._id);
    setShowForm(true);
    setPermissionUser(null);
    setPasswordUser(null);
    setForm({
      employeeId: u.employeeId,
      name: u.name,
      email: u.email,
      password: '',
      role: u.role,
      department: u.department ?? '',
    });
    setError('');
  }

  function startPasswordChange(u: UserRow) {
    setPasswordUser(u);
    setPasswordForm({ password: '', confirm: '' });
    setPasswordError('');
    setShowForm(false);
    setEditId(null);
    setPermissionUser(null);
  }

  function startPermissions(u: UserRow) {
    setPermissionUser(u);
    setSelectedPermissions(u.permissions ?? []);
    setPermissionError('');
    setShowForm(false);
    setEditId(null);
    setPasswordUser(null);
  }

  function togglePermission(key: string) {
    setSelectedPermissions((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key],
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-xl font-semibold text-brand-950 sm:text-2xl">Users</h1>
          <p className="mt-1 text-sm text-muted">
            Manage user profiles, passwords and per-user operation permissions
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setShowForm((v) => !v);
            setEditId(null);
            setForm(EMPTY);
            setError('');
            setPasswordUser(null);
            setPermissionUser(null);
          }}
          className="rounded-md bg-brand-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-brand-800"
        >
          {showForm ? 'Cancel' : 'Add user'}
        </button>
      </div>

      {notice && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-line bg-brand-50 px-4 py-2.5 text-sm text-brand-900">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice('')} className="text-xs underline">
            Dismiss
          </button>
        </div>
      )}

      {passwordUser && (
        <form
          onSubmit={onPasswordSubmit}
          className="space-y-3 rounded-xl border border-line bg-white/90 p-4 shadow-sm sm:p-5"
        >
          <div>
            <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">
              Change password
            </h2>
            <p className="mt-0.5 text-sm text-muted">
              {passwordUser.name} ({passwordUser.email})
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm font-medium">
              New password
              <input
                required
                type="password"
                minLength={8}
                value={passwordForm.password}
                onChange={(e) =>
                  setPasswordForm((prev) => ({ ...prev, password: e.target.value }))
                }
                className="mt-1 w-full rounded-md border border-line px-3 py-2 outline-none ring-brand-800 focus:ring-2"
              />
            </label>
            <label className="text-sm font-medium">
              Confirm new password
              <input
                required
                type="password"
                minLength={8}
                value={passwordForm.confirm}
                onChange={(e) => setPasswordForm((prev) => ({ ...prev, confirm: e.target.value }))}
                className="mt-1 w-full rounded-md border border-line px-3 py-2 outline-none ring-brand-800 focus:ring-2"
              />
            </label>
          </div>
          {passwordError && <p className="text-sm text-danger">{passwordError}</p>}
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={changePassword.isPending}
              className="rounded-md bg-accent-600 px-4 py-2 text-sm font-medium text-white hover:bg-accent-500 disabled:opacity-60"
            >
              {changePassword.isPending ? 'Saving...' : 'Update password'}
            </button>
            <button
              type="button"
              onClick={() => {
                setPasswordUser(null);
                setPasswordError('');
              }}
              className="rounded-md border border-line px-4 py-2 text-sm hover:bg-brand-50"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {permissionUser && (
        <div className="space-y-4 rounded-xl border border-line bg-white/90 p-4 shadow-sm sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">
                Permissions
              </h2>
              <p className="mt-0.5 text-sm text-muted">
                {permissionUser.name} ({ROLE_LABELS[permissionUser.role] ?? permissionUser.role})
                {permissionUser.customPermissions ? ' - custom permissions' : ' - role defaults'}
              </p>
            </div>
            {permissionUser.role !== 'ADMIN' && (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedPermissions([...ALL_PERMISSIONS])}
                  className="rounded-md border border-line px-3 py-1.5 text-xs hover:bg-brand-50"
                >
                  Select all
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedPermissions([])}
                  className="rounded-md border border-line px-3 py-1.5 text-xs hover:bg-brand-50"
                >
                  Clear all
                </button>
              </div>
            )}
          </div>

          {permissionUser.role === 'ADMIN' ? (
            <p className="rounded-lg bg-brand-50 px-4 py-3 text-sm text-muted">
              Administrators always have all permissions, including BMR templates, ETO cartridges,
              SOPs, users and system settings.
            </p>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {PERMISSION_GROUPS.map((group) => (
                <fieldset key={group.title} className="rounded-lg border border-line p-3">
                  <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-brand-900">
                    {group.title}
                  </legend>
                  {group.description && (
                    <p className="mb-2 text-xs text-muted">{group.description}</p>
                  )}
                  <div className="space-y-1.5">
                    {group.permissions.map((permission) => (
                      <label
                        key={permission.key}
                        className="flex cursor-pointer items-center gap-2 text-sm"
                      >
                        <input
                          type="checkbox"
                          checked={selectedPermissions.includes(permission.key)}
                          onChange={() => togglePermission(permission.key)}
                          className="h-4 w-4 rounded border-line text-brand-900"
                        />
                        <span>{permission.label}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              ))}
            </div>
          )}

          {permissionError && <p className="text-sm text-danger">{permissionError}</p>}

          <div className="flex flex-wrap gap-2">
            {permissionUser.role !== 'ADMIN' && (
              <>
                <button
                  type="button"
                  disabled={savePermissions.isPending}
                  onClick={() => savePermissions.mutate()}
                  className="rounded-md bg-accent-600 px-4 py-2 text-sm font-medium text-white hover:bg-accent-500 disabled:opacity-60"
                >
                  {savePermissions.isPending ? 'Saving...' : 'Save permissions'}
                </button>
                <button
                  type="button"
                  disabled={resetPermissions.isPending}
                  onClick={() => resetPermissions.mutate()}
                  className="rounded-md border border-line px-4 py-2 text-sm hover:bg-brand-50 disabled:opacity-60"
                >
                  Use role defaults
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => {
                setPermissionUser(null);
                setPermissionError('');
              }}
              className="rounded-md border border-line px-4 py-2 text-sm hover:bg-brand-50"
            >
              {permissionUser.role === 'ADMIN' ? 'Close' : 'Cancel'}
            </button>
          </div>
        </div>
      )}

      {showForm && (
        <form
          onSubmit={onSubmit}
          className="grid gap-3 rounded-xl border border-line bg-white/90 p-4 shadow-sm sm:grid-cols-2 sm:p-5"
        >
          {!editId && (
            <label className="text-sm font-medium">
              Employee ID
              <input
                required
                value={form.employeeId}
                onChange={(e) => setForm((f) => ({ ...f, employeeId: e.target.value }))}
                className="mt-1 w-full rounded-md border border-line px-3 py-2"
              />
            </label>
          )}
          <label className="text-sm font-medium">
            Name
            <input
              required
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              className="mt-1 w-full rounded-md border border-line px-3 py-2"
            />
          </label>
          <label className="text-sm font-medium">
            Email
            <input
              required
              type="email"
              value={form.email}
              onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
              className="mt-1 w-full rounded-md border border-line px-3 py-2"
            />
          </label>
          {!editId && (
            <label className="text-sm font-medium">
              Password
              <input
                required
                type="password"
                minLength={8}
                value={form.password}
                onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))}
                className="mt-1 w-full rounded-md border border-line px-3 py-2"
              />
            </label>
          )}
          <label className="text-sm font-medium">
            Role
            <select
              value={form.role}
              onChange={(e) => setForm((f) => ({ ...f, role: e.target.value as Role }))}
              className="mt-1 w-full rounded-md border border-line px-3 py-2"
            >
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r] ?? r}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm font-medium">
            Department
            <input
              value={form.department}
              onChange={(e) => setForm((f) => ({ ...f, department: e.target.value }))}
              className="mt-1 w-full rounded-md border border-line px-3 py-2"
            />
          </label>
          {editId && (
            <p className="text-xs text-muted sm:col-span-2">
              Use the Change password action in the table to set a new password. Changing the role
              resets custom permissions to the new role defaults.
            </p>
          )}
          <div className="sm:col-span-2">
            <button
              type="submit"
              disabled={create.isPending || update.isPending}
              className="rounded-md bg-accent-600 px-4 py-2 text-sm font-medium text-white hover:bg-accent-500 disabled:opacity-60"
            >
              {editId ? 'Update user' : 'Create user'}
            </button>
            {error && <p className="mt-2 text-sm text-danger">{error}</p>}
          </div>
        </form>
      )}

      <div className="table-scroll rounded-xl border border-line bg-white/80 shadow-sm">
        <table className="min-w-full text-left text-sm">
          <thead className="bg-brand-50/80 text-xs uppercase tracking-wide text-muted">
            <tr>
              <th className="px-5 py-3 font-medium">Employee ID</th>
              <th className="px-5 py-3 font-medium">Name</th>
              <th className="px-5 py-3 font-medium">Email</th>
              <th className="px-5 py-3 font-medium">Role</th>
              <th className="px-5 py-3 font-medium">Department</th>
              <th className="px-5 py-3 font-medium">Permissions</th>
              <th className="px-5 py-3 font-medium">Status</th>
              <th className="px-5 py-3 font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {(users.data ?? []).map((user) => (
              <tr key={user._id} className="border-t border-line/70">
                <td className="px-5 py-3 font-medium">{user.employeeId}</td>
                <td className="px-5 py-3">{user.name}</td>
                <td className="px-5 py-3 text-muted">{user.email}</td>
                <td className="px-5 py-3">{ROLE_LABELS[user.role] ?? user.role}</td>
                <td className="px-5 py-3 text-muted">{user.department ?? '-'}</td>
                <td className="px-5 py-3 text-xs text-muted">
                  {user.role === 'ADMIN'
                    ? 'All permissions'
                    : user.customPermissions
                      ? `Custom (${user.permissions?.length ?? 0})`
                      : 'Role defaults'}
                </td>
                <td className="px-5 py-3">{user.isActive ? 'Active' : 'Inactive'}</td>
                <td className="px-5 py-3">
                  <div className="flex flex-wrap gap-x-3 gap-y-1.5">
                    <button
                      type="button"
                      onClick={() => startEdit(user)}
                      className="text-xs text-brand-800 hover:underline"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => startPasswordChange(user)}
                      className="text-xs text-brand-800 hover:underline"
                    >
                      Change password
                    </button>
                    <button
                      type="button"
                      onClick={() => startPermissions(user)}
                      className="text-xs text-brand-800 hover:underline"
                    >
                      Permissions
                    </button>
                    {user.isActive && (
                      <button
                        type="button"
                        onClick={() => deactivate.mutate(user._id)}
                        className="text-xs text-danger hover:underline"
                      >
                        Deactivate
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
