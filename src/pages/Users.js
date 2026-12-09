import { useCallback, useEffect, useMemo, useState } from 'react';
import { getRoles, getAllPermissions, getEffectivePermissions, getPermissionGroups, hasPermission, getCurrentUser, permissionLabel, PERMISSIONS } from '../state/ops';
import { listUsers, upsertUser, removeUser, resetUserPassword, setUserEnabled } from '../api';
import { showError, showSuccess, showWarning } from '../components/Toaster';
import { confirm, prompt } from '../components/Confirm';
import Pager from '../components/Pager';
import { IconFilter, IconX, IconSave, IconEdit, IconTrash, IconCheck, IconDownload, IconPlus } from '../components/Icons';
import Modal from '../components/Modal';
import ExportColumnsModal from '../components/ExportColumnsModal';
import { downloadCsvFile } from '../utils/downloads';
import { openBrandedPrintWindow } from '../utils/printLayouts';

const USER_EXPORT_COLS = [
  { key: 'username', label: 'Username' },
  { key: 'fullName', label: 'Name' },
  { key: 'email', label: 'Email' },
  { key: 'phone', label: 'Phone' },
  { key: 'department', label: 'Department' },
  { key: 'role', label: 'Role' },
  { key: 'enabled', label: 'Status' },
];

export default function Users() {
  const allowed = hasPermission(PERMISSIONS.USERS_MANAGE);
  const viewer = getCurrentUser();
  const viewerRole = viewer.role || '';
  const [users, setUsers] = useState([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [exportCols, setExportCols] = useState({ username: true, fullName: false, email: false, phone: false, department: false, role: true, enabled: false });
  const [exportOpen, setExportOpen] = useState(false);
  const [permTab, setPermTab] = useState('expenses');
  const blankForm = {
    fullName: '',
    username: '',
    email: '',
    phone: '',
    department: '',
    position: '',
    dateEmployed: '',
    contractEndDate: '',
    role: getRoles().ADMIN,
    enabled: true,
    permsAdd: [],
    permsRemove: [],
    password: '',
  };
  const [form, setForm] = useState(blankForm);
  const [modalOpen, setModalOpen] = useState(false);
  const [changingPassword, setChangingPassword] = useState('');
  const [approvalCode, setApprovalCode] = useState('');
  const roles = getRoles();
  const [filterDept, setFilterDept] = useState('');
  const [filterRole, setFilterRole] = useState('');
  const [filterAutoDisabled, setFilterAutoDisabled] = useState(false);
  const [filterEmp, setFilterEmp] = useState('');
  const allPerms = getAllPermissions();
  const viewerPerms = useMemo(() => getEffectivePermissions(viewer), [viewer]);
  const manageablePerms = useMemo(() => {
    if (viewer.role === 'Super Admin') return allPerms;
    return allPerms.filter(p => viewerPerms.has(p));
  }, [allPerms, viewer, viewerPerms]);
  const manageableSet = useMemo(() => new Set(manageablePerms), [manageablePerms]);
  const permGroups = useMemo(
    () => getPermissionGroups()
      .map((g) => ({ ...g, perms: g.perms.filter((p) => manageableSet.has(p)) }))
      .filter((g) => g.perms.length),
    [manageableSet],
  );
  const baseSet = useMemo(() => getEffectivePermissions({ role: form.role, permsAdd: [], permsRemove: [] }), [form.role]);
  const effectiveSet = useMemo(() => getEffectivePermissions(form), [form]);
  useEffect(() => {
    if (!permGroups.length) return;
    if (!permGroups.some((g) => g.id === permTab)) setPermTab(permGroups[0].id);
  }, [permGroups, permTab]);
  const reload = useCallback(async (filters = null) => {
    try {
      const list = await listUsers(filters || {
        department: filterDept || undefined,
        role: filterRole || undefined,
        empno: filterEmp || undefined,
      });
      setUsers(list);
    } catch {
      setUsers([]);
    }
  }, [filterDept, filterRole, filterEmp]);
  useEffect(() => { reload(); }, [reload]);
  const isSuperAdmin = viewerRole === 'Super Admin';
  const isAdmin = viewerRole === 'Admin';
  const isAdminOrSuper = isAdmin || isSuperAdmin;
  const roleOrder = ['Customer Service', 'Teller', 'Account Manager', 'Loan Officer', 'Loan Manager', 'Admin', 'Super Admin'];
  const canSeeRole = (r) => {
    const i = roleOrder.indexOf(r);
    const v = roleOrder.indexOf(viewerRole);
    return (i !== -1 && v !== -1 && i <= v);
  };
  const viewerCanSeeRow = (u) => {
    if (isSuperAdmin) return canSeeRole(u.role);
    if (isAdmin) return u.role !== 'Super Admin';
    return canSeeRole(u.role) && u.role !== 'Super Admin' && u.role !== 'Admin';
  };
  const isAutoDisabled = (u) => {
    if (u && u.enabled === false && u.contractEndDate) {
      const d = new Date(u.contractEndDate);
      if (d.toString() !== 'Invalid Date') return (new Date() > d);
    }
    return false;
  };
  const toggleExportCol = (k) => setExportCols(prev => ({ ...prev, [k]: !prev[k] }));
  const downloadCSV = () => {
    const cols = Object.keys(exportCols).filter(k => exportCols[k]);
    if (cols.length === 0) return;
    const eligible = users.filter(u => viewerCanSeeRow(u)).filter(u => !filterAutoDisabled || isAutoDisabled(u));
    downloadCsvFile('users_export.csv', cols, eligible.map(u => {
      const row = {};
      row.username = u.username || '';
      row.fullName = u.fullName || '';
      row.email = u.email || '';
      row.phone = u.phone || '';
      row.department = u.department || '';
      row.role = u.role || '';
      row.enabled = typeof u.enabled === 'boolean' ? (u.enabled ? 'Enabled' : 'Disabled') : '';
      return row;
    }));
  };
  const exportPdf = () => {
    const cols = Object.keys(exportCols).filter(k => exportCols[k]);
    if (cols.length === 0) return;
    const labelMap = {
      username: 'Username',
      fullName: 'Name',
      email: 'Email',
      phone: 'Phone',
      department: 'Department',
      role: 'Role',
      enabled: 'Status',
    };
    const eligible = users.filter(u => viewerCanSeeRow(u)).filter(u => !filterAutoDisabled || isAutoDisabled(u));
    openBrandedPrintWindow({
      title: 'User List Export',
      subtitle: 'Staff user listing',
      summaryCards: [
        { label: 'Rows', value: String(eligible.length) },
        { label: 'Visible Columns', value: cols.map((c) => labelMap[c] || c).join(', ') },
      ],
      tables: [{
        title: 'Users',
        columns: cols.map((c) => ({ key: c, label: labelMap[c] || c })),
        rows: eligible.map((u) => ({
          username: u.username || '',
          fullName: u.fullName || '',
          email: u.email || '',
          phone: u.phone || '',
          department: u.department || '',
          role: u.role || '',
          enabled: typeof u.enabled === 'boolean' ? (u.enabled ? 'Enabled' : 'Disabled') : '',
        })),
        emptyText: 'No users available for export.',
      }],
    });
  };
  const assignableRoles = Object.values(roles).filter((r) => {
    if (isSuperAdmin) {
      if (form.role === roles.SUPER_ADMIN) return canSeeRole(r);
      return canSeeRole(r) && r !== roles.SUPER_ADMIN;
    }
    if (isAdmin) return r !== roles.SUPER_ADMIN;
    return canSeeRole(r) && r !== roles.SUPER_ADMIN && r !== roles.ADMIN;
  });
  const change = (e) => setForm({ ...form, [e.target.name]: e.target.value });
  const togglePerm = (perm) => {
    const base = baseSet.has(perm);
    const has = effectiveSet.has(perm);
    let add = new Set(form.permsAdd || []);
    let rem = new Set(form.permsRemove || []);
    if (!has) {
      if (!base) add.add(perm);
      rem.delete(perm);
    } else {
      if (base) rem.add(perm);
      add.delete(perm);
    }
    setForm({ ...form, permsAdd: Array.from(add), permsRemove: Array.from(rem) });
  };
  const editUser = (u) => {
    setModalOpen(true);
    setForm({
    fullName: u.fullName || '',
    username: u.username,
    email: u.email || '',
    phone: u.phone || '',
    department: u.department || '',
    position: u.position || '',
    dateEmployed: u.dateEmployed || '',
    contractEndDate: u.contractEndDate || '',
    role: u.role,
    enabled: typeof u.enabled === 'boolean' ? u.enabled : true,
    permsAdd: u.permsAdd || [],
    permsRemove: u.permsRemove || [],
    password: '',
  });
  };
  const submit = async (e) => {
    e.preventDefault();
    const payload = { ...form };
    if (!payload.username.trim()) return;
    if (!users.find(u => u.username === payload.username) && !payload.password) {
      showWarning('Password is required for new user');
      return;
    }
    try {
      const saved = await upsertUser(payload);
      setForm({ ...form, password: '' });
      await reload();
      // focus edited
      setForm({
        fullName: saved.fullName || '',
        username: saved.username,
        email: saved.email || '',
        phone: saved.phone || '',
        department: saved.department || '',
        position: saved.position || '',
        dateEmployed: saved.dateEmployed || '',
        contractEndDate: saved.contractEndDate || '',
        role: saved.role,
        enabled: typeof saved.enabled === 'boolean' ? saved.enabled : true,
        permsAdd: saved.permsAdd || [],
        permsRemove: saved.permsRemove || [],
        password: '',
      });
    } catch (e2) {
      showError('Failed to save user');
    }
  };
  const remove = async (u) => {
    const ok = await confirm('Delete this user to Super Bin?');
    if (!ok) return;
    try {
      await removeUser(u.username);
      await reload();
      if (form.username === u.username) {
        setForm({
          fullName: '',
          username: '',
          email: '',
          phone: '',
          department: '',
          position: '',
          dateEmployed: '',
          contractEndDate: '',
          role: roles.ADMIN,
          enabled: true,
          permsAdd: [],
          permsRemove: [],
          password: '',
        });
      }
    } catch {
      showError('Failed to delete user');
    }
  };
  if (!allowed) return <div className="card">Not authorized.</div>;
  return (
    <div className="stack">
      <div className="page-head">
        <h1>Users</h1>
        {isAdminOrSuper && (
          <button className="btn btn-primary" type="button" onClick={() => { setForm(blankForm); setModalOpen(true); }}>
            <IconPlus /><span>Add User</span>
          </button>
        )}
      </div>
      <div className="row" style={{ gap: 8 }}>
        <input className="input" placeholder="Department" value={filterDept} onChange={(e) => setFilterDept(e.target.value)} style={{ width: 180 }} />
          <select className="input" value={filterRole} onChange={(e) => setFilterRole(e.target.value)} style={{ width: 180 }}>
          <option value="">Role (any)</option>
          {((isSuperAdmin ? Object.values(roles) : isAdmin ? Object.values(roles).filter(r => r !== roles.SUPER_ADMIN) : Object.values(roles).filter(r => canSeeRole(r) && r !== roles.SUPER_ADMIN && r !== roles.ADMIN))).map(r => <option key={r} value={r}>{r}</option>)}
        </select>
        <input className="input" placeholder="Employee No." value={filterEmp} onChange={(e) => setFilterEmp(e.target.value)} style={{ width: 160 }} />
        {isAdminOrSuper && (
          <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <input type="checkbox" checked={filterAutoDisabled} onChange={(e) => setFilterAutoDisabled(e.target.checked)} />
            <span>Auto-disabled</span>
          </label>
        )}
        <button className="btn" onClick={() => reload()}><IconFilter /><span>Filter</span></button>
        <button className="btn" onClick={() => { setFilterDept(''); setFilterRole(''); setFilterEmp(''); reload({}); }}><IconX /><span>Clear</span></button>
        <button className="btn" type="button" onClick={() => setExportOpen(true)}><IconDownload /><span>Export</span></button>
      </div>
      <ExportColumnsModal
        open={exportOpen}
        columns={USER_EXPORT_COLS}
        selected={exportCols}
        onToggle={toggleExportCol}
        onClose={() => setExportOpen(false)}
        onExportCsv={() => { downloadCSV(); setExportOpen(false); }}
        onExportPdf={() => { exportPdf(); setExportOpen(false); }}
      />
      <Modal
        open={modalOpen}
        title={users.find(u => u.username === form.username) ? 'Edit User' : 'New User'}
        onClose={() => setModalOpen(false)}
        width="min(760px, 100%)"
      >
        <form onSubmit={submit} className="form">
          <label>
            Full Name
            <input className="input" name="fullName" value={form.fullName} onChange={change} required disabled={!isAdminOrSuper} />
          </label>
          <label>
            Username
            <input className="input" name="username" value={form.username} onChange={change} required disabled={!isAdminOrSuper} />
          </label>
          <div className="row" style={{ gap: 12 }}>
            <label style={{ flex: 1 }}>
              Email
              <input className="input" name="email" value={form.email} onChange={change} disabled={!isAdminOrSuper} />
            </label>
            <label style={{ flex: 1 }}>
              Phone
              <input className="input" name="phone" value={form.phone} onChange={change} disabled={!isAdminOrSuper} />
            </label>
          </div>
          <div className="row" style={{ gap: 12 }}>
            <label style={{ flex: 1 }}>
              Department
              <input className="input" name="department" value={form.department} onChange={change} disabled={!isAdminOrSuper} />
            </label>
            <label style={{ flex: 1 }}>
              Position
              <input className="input" name="position" value={form.position} onChange={change} disabled={!isAdminOrSuper} />
            </label>
          </div>
          <div className="row" style={{ gap: 12 }}>
            <label style={{ flex: 1 }}>
              Date Employed
              <input className="input" type="date" name="dateEmployed" value={form.dateEmployed} onChange={change} disabled={!isAdminOrSuper} />
            </label>
            <label style={{ flex: 1 }}>
              Contract End Date
              <input className="input" type="date" name="contractEndDate" value={form.contractEndDate} onChange={change} disabled={!isAdminOrSuper} />
            </label>
          </div>
          {isAdminOrSuper && (
            <label>
              Password {users.find(u => u.username === form.username) ? '(leave blank to keep unchanged)' : ''}
              <input className="input" type="password" name="password" value={form.password} onChange={change} />
            </label>
          )}
          <label>
            Role
            <select className="input" name="role" value={form.role} onChange={change} disabled={!isAdminOrSuper}>
              {assignableRoles.map(r => <option key={r} value={r}>{r}</option>)}
            </select>
          </label>
          {isAdminOrSuper && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input type="checkbox" checked={!!form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />
              <span>Account Enabled</span>
            </label>
          )}
          {isAdminOrSuper && (
            <div>
              <div style={{ color: '#64748b', fontSize: 12, marginBottom: 6 }}>Grades / Permissions</div>
              <div className="row" style={{ gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
                {permGroups.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    className={`btn${permTab === g.id ? ' btn-primary' : ''}`}
                    onClick={() => setPermTab(g.id)}
                  >
                    {g.label}
                  </button>
                ))}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 8 }}>
                {(permGroups.find((g) => g.id === permTab)?.perms || []).map((p) => (
                  <label key={p} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <input type="checkbox" checked={effectiveSet.has(p)} onChange={() => togglePerm(p)} />
                    <span>{permissionLabel(p)}</span>
                  </label>
                ))}
              </div>
            </div>
          )}
          {isAdminOrSuper && <button className="btn btn-primary" type="submit"><IconSave /><span>Save</span></button>}
          {form.username && isAdminOrSuper && (
            <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: 12 }}>
              <div style={{ fontWeight: 600, marginBottom: 8 }}>Change Password</div>
              <div className="row" style={{ gap: 8 }}>
                <input className="input" type="password" placeholder="new password" value={changingPassword} onChange={(e) => setChangingPassword(e.target.value)} style={{ flex: 1 }} />
                <input className="input" type="text" placeholder="Admin Approval Code" value={approvalCode} onChange={(e) => setApprovalCode(e.target.value)} style={{ width: 180 }} />
                <button type="button" className="btn" onClick={async () => {
                  if (!changingPassword) { showWarning('Enter a new password'); return; }
                  if (!approvalCode) { showWarning('Enter your approval code'); return; }
                  if (changingPassword.length < 10 || !/[A-Z]/.test(changingPassword) || !/[a-z]/.test(changingPassword) || !/[0-9]/.test(changingPassword) || !/[^A-Za-z0-9]/.test(changingPassword)) {
                    showWarning('Password must be ≥10 chars with upper, lower, digit, special');
                    return;
                  }
                  try {
                    await resetUserPassword(form.username, changingPassword, approvalCode);
                    setChangingPassword('');
                    setApprovalCode('');
                    showSuccess('Password reset; user must change at next login');
                  } catch (e) {
                    showError(e.message || 'Failed to reset password');
                  }
                }}><IconSave /><span>Update</span></button>
              </div>
              <div className="row" style={{ gap: 8, marginTop: 8 }}>
                <button type="button" className="btn" onClick={async () => {
                  try {
                    const remarks = await prompt('Enter remark for enabling this account', {
                      title: 'Enable User',
                      placeholder: 'Reason for enabling',
                    });
                    if (remarks == null) return;
                    await setUserEnabled(form.username, true, remarks);
                    setForm({ ...form, enabled: true });
                    await reload();
                  } catch { showError('Failed to enable account'); }
                }}><IconCheck /><span>Enable</span></button>
                <button type="button" className="btn" onClick={async () => {
                  try {
                    await setUserEnabled(form.username, false);
                    setForm({ ...form, enabled: false });
                    await reload();
                  } catch { showError('Failed to disable account'); }
                }}><IconX /><span>Disable</span></button>
              </div>
            </div>
          )}
        </form>
      </Modal>
        <div className="card" style={{ padding: 16, flex: 1 }}>
          <h3>All Users</h3>
          <table className="table">
            <thead>
              <tr>
                <th>Username</th>
                <th>Name</th>
                <th>Dept</th>
                <th>Emp No.</th>
                <th>Status</th>
                <th>Role</th>
                {isAdminOrSuper && <th>Actions</th>}
              </tr>
            </thead>
            <tbody>
              {users
                .filter(u => viewerCanSeeRow(u))
                .filter(u => !filterAutoDisabled || isAutoDisabled(u))
                .slice(((page||1)-1)*(pageSize||10), ((page||1)-1)*(pageSize||10) + (pageSize||10))
                .map(u => (
                <tr key={u.username}>
                  <td>{u.username}</td>
                  <td>{u.fullName || '-'}</td>
                  <td>{u.department || '-'}</td>
                  <td>{u.employeeNumber || '-'}</td>
                  <td>
                    {u.enabled ? 'Enabled' : 'Disabled'}
                    {!u.enabled && isAutoDisabled(u) && (
                      <span style={{ marginLeft: 8, padding: '2px 6px', fontSize: 12, borderRadius: 10, background: '#fee2e2', color: '#b91c1c' }}>
                        Contract Ended
                      </span>
                    )}
                  </td>
                  <td>{u.role}</td>
                  {isAdminOrSuper && <td>
                    <button className="btn" onClick={() => editUser(u)}><IconEdit /><span>Edit</span></button>{' '}
                    <button className="btn" onClick={() => remove(u)}><IconTrash /><span>Delete</span></button>{' '}
                    <button className="btn" onClick={async () => {
                      try {
                        let remarks = '';
                        if (!u.enabled) {
                          const input = await prompt('Enter remark for enabling this account', {
                            title: 'Enable User',
                            placeholder: 'Reason for enabling',
                          });
                          if (input == null) return;
                          remarks = input;
                        }
                        await setUserEnabled(u.username, !u.enabled, remarks);
                        await reload();
                        showSuccess(!u.enabled ? 'User enabled' : 'User disabled');
                      } catch {
                        showError('Failed to update status');
                      }
                    }}>{u.enabled ? (<><IconX /><span>Disable</span></>) : (<><IconCheck /><span>Enable</span></>)}</button>
                  </td>}
                </tr>
              ))}
            </tbody>
          </table>
          <Pager total={users.length} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} />
        </div>
    </div>
  );
}
