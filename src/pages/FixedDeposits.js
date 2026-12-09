import { useEffect, useMemo, useState } from 'react';
import { hasPermission, PERMISSIONS } from '../state/ops';
import {
  approveFixedDeposit,
  approveFixedDepositPayout,
  createFixedDeposit,
  directoryLookup,
  fetchConfig,
  getFixedDepositSummary,
  listClients,
  listFixedDeposits,
  previewFixedDeposit,
  rejectFixedDeposit,
  rejectFixedDepositPayout,
  requestFixedDepositPayout,
  updateFixedDeposit,
} from '../api';
import { showError, showSuccess, showWarning } from '../components/Toaster';
import { FdStatusDoughnut, FdValueBar } from '../components/Charts';
import KpiValue from '../components/KpiValue';
import Pager from '../components/Pager';
import Modal from '../components/Modal';
import { downloadCsvFile } from '../utils/downloads';
import { IconDownload, IconPlus } from '../components/Icons';

const gh = (n) => Number(n || 0).toLocaleString('en-GH', { style: 'currency', currency: 'GHS' });
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const TABS = [
  { id: 'book', label: 'Register & Tracker' },
  { id: 'portfolio', label: 'Portfolio Summary' },
  { id: 'maturity', label: 'Maturity Calendar' },
  { id: 'approvals', label: 'Approvals & Payouts' },
];

function statusBadge(status) {
  const s = String(status || '');
  const style = {
    display: 'inline-block',
    padding: '2px 10px',
    borderRadius: 999,
    fontWeight: 600,
    fontSize: 12,
    background: '#e2e8f0',
    color: '#334155',
  };
  if (s === 'Active') {
    style.background = '#dcfce7';
    style.color = '#166534';
  } else if (s === 'Matured' || s === 'DueToday') {
    style.background = '#fee2e2';
    style.color = '#991b1b';
  } else if (s === 'Paid / Closed' || s === 'Closed') {
    style.background = '#e2e8f0';
    style.color = '#475569';
  } else if (s === 'Pending') {
    style.background = '#fef3c7';
    style.color = '#92400e';
  }
  return <span style={style}>{s}</span>;
}

export default function FixedDeposits() {
  const canView = hasPermission(PERMISSIONS.FIXED_DEPOSITS_VIEW) || hasPermission(PERMISSIONS.DASHBOARD_VIEW);
  const canCreate = hasPermission(PERMISSIONS.FIXED_DEPOSITS_CREATE) || hasPermission(PERMISSIONS.DEPOSIT_CREATE);
  const canApprove = hasPermission(PERMISSIONS.FIXED_DEPOSITS_APPROVE) || hasPermission(PERMISSIONS.TXN_APPROVALS_VIEW);

  const [tab, setTab] = useState('book');
  const [maturitySub, setMaturitySub] = useState('upcoming'); // upcoming | matured
  const [approvalsSub, setApprovalsSub] = useState('openings'); // openings | payouts
  const [showOpenModal, setShowOpenModal] = useState(false);
  const [summary, setSummary] = useState(null);
  const [rows, setRows] = useState([]);
  const [cfg, setCfg] = useState({ defaultFdRate: 0 });
  const [loading, setLoading] = useState(false);

  const [form, setForm] = useState({
    accountNumber: '',
    principal: '',
    rate: '',
    termMonths: '6',
    startDate: today(),
    dueDate: '',
    remarks: '',
  });
  const [preview, setPreview] = useState(null);
  const [client, setClient] = useState(null);

  const [askCode, setAskCode] = useState(null); // { type, id, payoutId? }
  const [code, setCode] = useState('');
  const [showCode, setShowCode] = useState(false);
  const [payoutFor, setPayoutFor] = useState(null);
  const [payoutAmount, setPayoutAmount] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const load = async () => {
    setLoading(true);
    try {
      const [sum, list] = await Promise.all([
        getFixedDepositSummary(),
        listFixedDeposits({}),
      ]);
      setSummary(sum || null);
      setRows(Array.isArray(list) ? list : []);
    } catch {
      setSummary(null);
      setRows([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!canView) return;
    load();
    fetchConfig().then((c) => {
      setCfg({ defaultFdRate: Number(c.defaultFdRate ?? 0) });
      setForm((f) => ({ ...f, rate: f.rate || String(Number(c.defaultFdRate ?? 0)) }));
    }).catch(() => {});
  }, [canView]);

  useEffect(() => {
    if (!canView || !showOpenModal) return;
    const run = async () => {
      try {
        const p = await previewFixedDeposit({
          principal: Number(form.principal || 0),
          rate: Number(form.rate || 0),
          termMonths: Number(form.termMonths || 0),
          startDate: form.startDate,
          dueDate: form.dueDate || undefined,
        });
        setPreview(p);
      } catch {
        setPreview(null);
      }
    };
    const t = setTimeout(run, 250);
    return () => clearTimeout(t);
  }, [canView, showOpenModal, form.principal, form.rate, form.termMonths, form.startDate, form.dueDate]);

  const lookup = async () => {
    const q = (form.accountNumber || '').trim();
    if (!q) return;
    try {
      if (/^\d{10,13}$/.test(q)) {
        const c = await directoryLookup(q);
        setClient(c);
        setForm((f) => ({ ...f, accountNumber: c.accountNumber || q }));
      } else {
        const list = await listClients({ q });
        if (list && list.length) {
          setForm((f) => ({ ...f, accountNumber: list[0].accountNumber }));
          const c = await directoryLookup(list[0].accountNumber);
          setClient(c);
        } else showWarning('No matching client found');
      }
    } catch (e) {
      setClient(null);
      showError(e && e.status === 404 ? 'Account not found' : 'Lookup failed');
    }
  };

  const submitFd = async (e) => {
    e.preventDefault();
    if (!canCreate) {
      showError('Not authorized to open fixed deposits');
      return;
    }
    try {
      await createFixedDeposit({
        accountNumber: form.accountNumber,
        principal: Number(form.principal),
        rate: Number(form.rate),
        termMonths: Number(form.termMonths),
        startDate: form.startDate,
        dueDate: form.dueDate || (preview && preview.dueDate) || undefined,
        remarks: form.remarks,
      });
      showSuccess('Fixed deposit submitted for approval');
      setForm({
        accountNumber: '',
        principal: '',
        rate: String(Number(cfg.defaultFdRate ?? 0)),
        termMonths: '6',
        startDate: today(),
        dueDate: '',
        remarks: '',
      });
      setClient(null);
      setPreview(null);
      setShowOpenModal(false);
      setTab('approvals');
      await load();
    } catch (err) {
      showError(err?.message || 'Failed to create fixed deposit');
    }
  };

  const doApprove = async () => {
    if (!askCode) return;
    try {
      if (askCode.type === 'open') {
        await approveFixedDeposit(askCode.id, { approvalCode: code });
        showSuccess('Fixed deposit approved and activated');
      } else if (askCode.type === 'payout') {
        await approveFixedDepositPayout(askCode.id, askCode.payoutId, { approvalCode: code });
        showSuccess('Payout approved — liability reduced');
      }
      setAskCode(null);
      setCode('');
      await load();
    } catch (err) {
      showError(err?.message || 'Approval failed');
    }
  };

  const pendingOpen = useMemo(() => rows.filter((r) => r.status === 'Pending'), [rows]);
  const pendingPayouts = useMemo(() => {
    const out = [];
    rows.forEach((r) => {
      (r.payouts || []).forEach((p) => {
        if (p.status === 'Pending') out.push({ fd: r, payout: p });
      });
    });
    return out;
  }, [rows]);

  const maturityItems = useMemo(() => {
    const items = (summary && summary.maturityAlerts && summary.maturityAlerts.items) || [];
    return items;
  }, [summary]);

  const statusCounts = useMemo(() => {
    const c = summary && summary.counts ? summary.counts : {};
    return {
      'Active (Running)': c.active || 0,
      'Due Today': c.dueToday || 0,
      Matured: c.matured || 0,
      Closed: c.closed || 0,
    };
  }, [summary]);

  const barValues = useMemo(() => {
    const u = (summary && summary.financial && summary.financial.unclosed) || {};
    return [
      { label: 'Total Principal (GHS)', value: u.totalPrincipal || 0 },
      { label: 'Expected Interest (GHS)', value: u.expectedInterest || 0 },
      { label: 'Total Maturity Value (GHS)', value: u.totalMaturityValue || 0 },
      { label: 'Matured Unpaid Liability', value: u.maturedUnpaidLiability || 0 },
    ];
  }, [summary]);

  const registerAll = useMemo(
    () => rows.filter((r) => r.status !== 'Rejected'),
    [rows]
  );
  const bookRows = useMemo(() => {
    const start = (page - 1) * pageSize;
    return registerAll.slice(start, start + pageSize);
  }, [registerAll, page, pageSize]);

  const exportRegister = () => {
    downloadCsvFile(
      'fixed_deposit_register_maturity_tracker.csv',
      [
        'Account ID',
        'Customer Name',
        'Date Opened',
        'Principal (GHS)',
        'Annual Rate (%)',
        'Term (Months)',
        'Maturity Date',
        'Interest Amount (GHS)',
        'Total Maturity Amount (GHS)',
        'Days to Maturity',
        'Account Status',
        'Paid/Closed Date',
        'Notes',
      ],
      registerAll.map((r) => ({
        'Account ID': r.id,
        'Customer Name': r.customerName || '',
        'Date Opened': r.dateOpened || r.startDate || '',
        'Principal (GHS)': Number(r.principal || 0).toFixed(2),
        'Annual Rate (%)': Number(r.rate || 0).toFixed(2),
        'Term (Months)': r.termMonths,
        'Maturity Date': r.maturityDate || r.dueDate || '',
        'Interest Amount (GHS)': Number(r.interestAmount != null ? r.interestAmount : r.expectedInterest || 0).toFixed(2),
        'Total Maturity Amount (GHS)': Number(r.totalMaturityAmount != null ? r.totalMaturityAmount : r.maturityValue || 0).toFixed(2),
        'Days to Maturity': r.daysToMaturity,
        'Account Status': r.registerStatus || r.opsStatus || r.status,
        'Paid/Closed Date': r.paidClosedDate || '',
        Notes: r.notes || r.remarks || '',
      }))
    );
  };

  if (!canView) return <div className="card">Not authorized.</div>;

  const counts = (summary && summary.counts) || {};
  const finU = (summary && summary.financial && summary.financial.unclosed) || {};
  const finA = (summary && summary.financial && summary.financial.allTime) || {};

  return (
    <div className="stack">
      <div className="dashboard-header">
        <div>
          <h1>Fixed Deposits</h1>
        </div>
        <div className="row">
          {canCreate && (
            <button className="btn btn-primary" type="button" onClick={() => setShowOpenModal(true)}>
              <IconPlus /><span>Open FD</span>
            </button>
          )}
          <button className="btn" type="button" onClick={load} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh'}</button>
        </div>
      </div>

      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`btn${tab === t.id ? ' btn-primary' : ''}`}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'portfolio' && (
        <>
          <div className="dashboard-kpi-grid">
            <div className="card dashboard-kpi-card" style={{ '--accent': '#dbeafe' }}>
              <div className="dashboard-kpi-label">Maturity Alerts (7 days)</div>
              <KpiValue>{(summary && summary.maturityAlerts && summary.maturityAlerts.in7Days) || 0}</KpiValue>
            </div>
            <div className="card dashboard-kpi-card" style={{ '--accent': '#fef3c7' }}>
              <div className="dashboard-kpi-label">Maturity Alerts (14 days)</div>
              <KpiValue>{(summary && summary.maturityAlerts && summary.maturityAlerts.in14Days) || 0}</KpiValue>
            </div>
            <div className="card dashboard-kpi-card" style={{ '--accent': '#fee2e2' }}>
              <div className="dashboard-kpi-label">Maturity Alerts (30 days)</div>
              <KpiValue>{(summary && summary.maturityAlerts && summary.maturityAlerts.in30Days) || 0}</KpiValue>
            </div>
            <div className="card dashboard-kpi-card" style={{ '--accent': '#dcfce7' }}>
              <div className="dashboard-kpi-label">Pending Approvals</div>
              <KpiValue>{counts.pending || 0}</KpiValue>
            </div>
          </div>

          <div className="dashboard-grid" style={{ gridTemplateColumns: '1.1fr 1.2fr' }}>
            <div className="card">
              <h3>Portfolio Account Counts</h3>
              <table className="table">
                <thead>
                  <tr>
                    <th>Status Bucket</th>
                    <th>Count</th>
                    <th>Share</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>Active Accounts (Running + Due Today)</td>
                    <td>{(counts.active || 0) + (counts.dueToday || 0)}</td>
                    <td>{counts.total ? `${Math.round((((counts.active || 0) + (counts.dueToday || 0)) / counts.total) * 100)}%` : '—'}</td>
                  </tr>
                  <tr>
                    <td style={{ paddingLeft: 16 }}>Running (Not Yet Due)</td>
                    <td>{counts.active || 0}</td>
                    <td />
                  </tr>
                  <tr>
                    <td style={{ paddingLeft: 16 }}>Due Today</td>
                    <td>{counts.dueToday || 0}</td>
                    <td />
                  </tr>
                  <tr>
                    <td>Matured Accounts (Awaiting Payout)</td>
                    <td>{counts.matured || 0}</td>
                    <td>{counts.total ? `${Math.round(((counts.matured || 0) / counts.total) * 100)}%` : '—'}</td>
                  </tr>
                  <tr>
                    <td>Closed Accounts (Paid Out)</td>
                    <td>{counts.closed || 0}</td>
                    <td>{counts.total ? `${Math.round(((counts.closed || 0) / counts.total) * 100)}%` : '—'}</td>
                  </tr>
                  <tr>
                    <td><strong>Total Accounts</strong></td>
                    <td><strong>{counts.total || 0}</strong></td>
                    <td />
                  </tr>
                </tbody>
              </table>
            </div>
            <div className="card">
              <h3>Financial Summary (GHS)</h3>
              <table className="table">
                <thead>
                  <tr>
                    <th>Metric</th>
                    <th>Unclosed Portfolio (GHS)</th>
                    <th>All-Time Cumulative (GHS)</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>Total Principal</td>
                    <td>{gh(finU.totalPrincipal)}</td>
                    <td>{gh(finA.totalPrincipal)}</td>
                  </tr>
                  <tr>
                    <td>Expected Interest</td>
                    <td>{gh(finU.expectedInterest)}</td>
                    <td>{gh(finA.expectedInterest)}</td>
                  </tr>
                  <tr>
                    <td>Total Maturity Value</td>
                    <td>{gh(finU.totalMaturityValue)}</td>
                    <td>{gh(finA.totalMaturityValue)}</td>
                  </tr>
                  <tr>
                    <td>Matured Unpaid Liability</td>
                    <td>{gh(finU.maturedUnpaidLiability)}</td>
                    <td>—</td>
                  </tr>
                  <tr>
                    <td>Closed / Paid Out Total</td>
                    <td>{gh(0)}</td>
                    <td>{gh(finA.closedPaidOutTotal)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <div className="dashboard-grid">
            <div className="card">
              <h3>Account Status Distribution</h3>
              <FdStatusDoughnut counts={statusCounts} />
            </div>
            <div className="card">
              <h3>Active &amp; Unclosed Portfolio Value</h3>
              <FdValueBar values={barValues} />
            </div>
          </div>
        </>
      )}

      {tab === 'book' && (
        <div className="card" style={{ overflowX: 'auto' }}>
          <div className="dashboard-header" style={{ marginBottom: 12 }}>
            <div>
              <h3 style={{ margin: 0 }}>Fixed Deposit Register &amp; Maturity Tracker</h3>
            </div>
            <button type="button" className="btn" onClick={exportRegister}><IconDownload /><span>Export CSV</span></button>
          </div>
          <table className="table">
            <thead>
              <tr>
                <th>Account ID</th>
                <th>Customer Name</th>
                <th>Date Opened</th>
                <th>Principal (GHS)</th>
                <th>Annual Rate (%)</th>
                <th>Term (Months)</th>
                <th>Maturity Date</th>
                <th>Interest Amount (GHS)</th>
                <th>Total Maturity Amount (GHS)</th>
                <th>Days to Maturity</th>
                <th>Account Status</th>
                <th>Paid/Closed Date</th>
                <th>Notes</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {bookRows.map((r) => {
                const days = r.daysToMaturity;
                const daysStyle = days != null && days < 0
                  ? { color: '#b91c1c', fontWeight: 700 }
                  : days != null && days <= 30
                    ? { color: '#b45309', fontWeight: 600 }
                    : undefined;
                return (
                  <tr key={r.id}>
                    <td>{r.id}</td>
                    <td>{r.customerName || '—'}</td>
                    <td>{r.dateOpened || r.startDate || '—'}</td>
                    <td>{Number(r.principal || 0).toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    <td>{Number(r.rate || 0).toFixed(2)}</td>
                    <td>{r.termMonths}</td>
                    <td>{r.maturityDate || r.dueDate || '—'}</td>
                    <td>{Number(r.interestAmount != null ? r.interestAmount : r.expectedInterest || 0).toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    <td>{Number(r.totalMaturityAmount != null ? r.totalMaturityAmount : r.maturityValue || 0).toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    <td style={daysStyle}>{days == null ? '—' : days}</td>
                    <td>{statusBadge(r.registerStatus || r.opsStatus || r.status)}</td>
                    <td>{r.paidClosedDate || '—'}</td>
                    <td style={{ maxWidth: 180, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={r.notes || r.remarks || ''}>
                      {r.notes || r.remarks || '—'}
                    </td>
                    <td>
                      <div className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                        {(r.opsStatus === 'Active' || r.opsStatus === 'DueToday' || r.opsStatus === 'Matured') && canCreate && (
                          <button type="button" className="btn" onClick={() => { setPayoutFor(r); setPayoutAmount(String(r.liability || '')); }}>
                            Payout
                          </button>
                        )}
                        {canCreate && (
                          <button
                            type="button"
                            className="btn"
                            onClick={async () => {
                              const notes = window.prompt('Update notes', r.notes || r.remarks || '');
                              if (notes == null) return;
                              try {
                                await updateFixedDeposit(r.id, { notes });
                                showSuccess('Notes updated');
                                await load();
                              } catch {
                                showError('Update failed');
                              }
                            }}
                          >
                            Notes
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {!bookRows.length && <tr><td colSpan="14">No fixed deposits in the register yet. Open an FD to start tracking.</td></tr>}
            </tbody>
          </table>
          <Pager page={page} pageSize={pageSize} total={registerAll.length} onPageChange={setPage} onPageSizeChange={setPageSize} />
        </div>
      )}

      {tab === 'maturity' && (
        <div className="card">
          <div className="row" style={{ gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
            <button type="button" className={`btn${maturitySub === 'upcoming' ? ' btn-primary' : ''}`} onClick={() => setMaturitySub('upcoming')}>Upcoming (7 / 14 / 30 days)</button>
            <button type="button" className={`btn${maturitySub === 'matured' ? ' btn-primary' : ''}`} onClick={() => setMaturitySub('matured')}>Matured Unpaid</button>
          </div>
          {maturitySub === 'upcoming' && (
            <table className="table">
              <thead>
                <tr>
                  <th>FD ID</th>
                  <th>Account</th>
                  <th>Customer</th>
                  <th>Due Date</th>
                  <th>Days Left</th>
                  <th>Maturity Value</th>
                  <th>Liability</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {maturityItems.map((r) => (
                  <tr key={r.id}>
                    <td>{r.id}</td>
                    <td>{r.accountNumber}</td>
                    <td>{r.customerName || '—'}</td>
                    <td>{r.dueDate}</td>
                    <td>{r.daysToMaturity}</td>
                    <td>{gh(r.maturityValue)}</td>
                    <td>{gh(r.liability)}</td>
                    <td>{r.opsStatus}</td>
                  </tr>
                ))}
                {!maturityItems.length && <tr><td colSpan="8">No maturities within 30 days.</td></tr>}
              </tbody>
            </table>
          )}
          {maturitySub === 'matured' && (
            <table className="table">
              <thead>
                <tr>
                  <th>FD ID</th>
                  <th>Account</th>
                  <th>Due Date</th>
                  <th>Liability</th>
                  <th>Paid</th>
                </tr>
              </thead>
              <tbody>
                {rows.filter((r) => r.opsStatus === 'Matured').map((r) => (
                  <tr key={r.id}>
                    <td>{r.id}</td>
                    <td>{r.accountNumber}</td>
                    <td>{r.dueDate}</td>
                    <td>{gh(r.liability)}</td>
                    <td>{gh(r.amountPaid)}</td>
                  </tr>
                ))}
                {!rows.some((r) => r.opsStatus === 'Matured') && <tr><td colSpan="5">No matured unpaid deposits.</td></tr>}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'approvals' && (
        <div className="card">
          <div className="row" style={{ gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
            <button type="button" className={`btn${approvalsSub === 'openings' ? ' btn-primary' : ''}`} onClick={() => setApprovalsSub('openings')}>FD Openings</button>
            <button type="button" className={`btn${approvalsSub === 'payouts' ? ' btn-primary' : ''}`} onClick={() => setApprovalsSub('payouts')}>Payouts</button>
          </div>
          {approvalsSub === 'openings' && (
            <table className="table">
              <thead>
                <tr>
                  <th>FD ID</th>
                  <th>Account</th>
                  <th>Principal</th>
                  <th>Rate %</th>
                  <th>Due Date</th>
                  <th>Interest</th>
                  <th>Maturity</th>
                  <th>Initiator</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {pendingOpen.map((r) => (
                  <tr key={r.id}>
                    <td>{r.id}</td>
                    <td>{r.accountNumber}</td>
                    <td>{gh(r.principal)}</td>
                    <td>{r.rate}</td>
                    <td>{r.dueDate}</td>
                    <td>{gh(r.expectedInterest)}</td>
                    <td>{gh(r.maturityValue)}</td>
                    <td>{r.initiatorName}</td>
                    <td>
                      {canApprove && (
                        <>
                          <button type="button" className="btn btn-primary" onClick={() => { setAskCode({ type: 'open', id: r.id }); setCode(''); setShowCode(false); }}>Approve</button>{' '}
                          <button type="button" className="btn" onClick={async () => {
                            try { await rejectFixedDeposit(r.id, {}); showSuccess('Rejected'); await load(); }
                            catch { showError('Reject failed'); }
                          }}>Reject</button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
                {!pendingOpen.length && <tr><td colSpan="9">No pending openings.</td></tr>}
              </tbody>
            </table>
          )}
          {approvalsSub === 'payouts' && (
            <table className="table">
              <thead>
                <tr>
                  <th>Payout ID</th>
                  <th>FD ID</th>
                  <th>Account</th>
                  <th>Amount</th>
                  <th>Initiator</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {pendingPayouts.map(({ fd, payout }) => (
                  <tr key={payout.id}>
                    <td>{payout.id}</td>
                    <td>{fd.id}</td>
                    <td>{fd.accountNumber}</td>
                    <td>{gh(payout.amount)}</td>
                    <td>{payout.initiatorName}</td>
                    <td>
                      {canApprove && (
                        <>
                          <button type="button" className="btn btn-primary" onClick={() => { setAskCode({ type: 'payout', id: fd.id, payoutId: payout.id }); setCode(''); setShowCode(false); }}>Approve</button>{' '}
                          <button type="button" className="btn" onClick={async () => {
                            try { await rejectFixedDepositPayout(fd.id, payout.id, {}); showSuccess('Payout rejected'); await load(); }
                            catch { showError('Reject failed'); }
                          }}>Reject</button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
                {!pendingPayouts.length && <tr><td colSpan="6">No pending payouts.</td></tr>}
              </tbody>
            </table>
          )}
        </div>
      )}

      <Modal open={showOpenModal} title="Open Fixed Deposit" onClose={() => setShowOpenModal(false)} width="min(760px, 100%)">
        <form className="form" onSubmit={submitFd}>
          <div className="form-grid">
            <label>
              Customer Account Number
              <div className="row">
                <input className="input" value={form.accountNumber} onChange={(e) => setForm({ ...form, accountNumber: e.target.value.replace(/\D/g, '').slice(0, 13) })} required />
                <button type="button" className="btn" onClick={lookup}>Lookup</button>
              </div>
            </label>
            <label>
              Date Opened
              <input className="input" type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value, dueDate: '' })} required />
            </label>
            <label>
              Principal (GHS)
              <input className="input" type="number" min="1" step="0.01" value={form.principal} onChange={(e) => setForm({ ...form, principal: e.target.value })} required />
            </label>
            <label>
              Annual Rate (%)
              <input className="input" type="number" min="0" step="0.01" value={form.rate} onChange={(e) => setForm({ ...form, rate: e.target.value })} required />
            </label>
            <label>
              Term (Months)
              <input className="input" type="number" min="1" step="1" value={form.termMonths} onChange={(e) => setForm({ ...form, termMonths: e.target.value, dueDate: '' })} required />
            </label>
            <label>
              Maturity Date
              <input className="input" type="date" value={form.dueDate || (preview && preview.dueDate) || ''} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} />
            </label>
            <label style={{ gridColumn: '1 / -1' }}>
              Notes
              <input className="input" value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} />
            </label>
          </div>
          {client && (
            <div style={{ marginTop: 8 }}>
              Customer: <strong>{client.fullName || client.companyName || client.name || '—'}</strong>
            </div>
          )}
          {preview && (
            <div className="dashboard-lookup-grid" style={{ marginTop: 12 }}>
              <div className="dashboard-mini-stat"><span>Interest</span><strong>{gh(preview.expectedInterest)}</strong></div>
              <div className="dashboard-mini-stat"><span>Maturity Amount</span><strong>{gh(preview.maturityValue)}</strong></div>
              <div className="dashboard-mini-stat"><span>Maturity Date</span><strong>{preview.dueDate}</strong></div>
              <div className="dashboard-mini-stat"><span>Liability</span><strong>{gh(preview.liability)}</strong></div>
            </div>
          )}
          <div className="row" style={{ marginTop: 12 }}>
            <button className="btn btn-primary" type="submit">Submit</button>
            <button className="btn" type="button" onClick={() => setShowOpenModal(false)}>Cancel</button>
          </div>
        </form>
      </Modal>

      <Modal open={!!askCode} onClose={() => setAskCode(null)} title="Enter Approval Code">
        <div className="stack">
          <label>
            Approval Code
            <div className="row">
              <input className="input" type={showCode ? 'text' : 'password'} value={code} onChange={(e) => setCode(e.target.value)} />
              <button type="button" className="btn" onClick={() => setShowCode((s) => !s)}>{showCode ? 'Hide' : 'Show'}</button>
            </div>
          </label>
          <div className="row">
            <button type="button" className="btn btn-primary" onClick={doApprove}>Confirm</button>
            <button type="button" className="btn" onClick={() => setAskCode(null)}>Cancel</button>
          </div>
        </div>
      </Modal>

      <Modal open={!!payoutFor} onClose={() => setPayoutFor(null)} title="Request FD Payout">
        {payoutFor && (
          <div className="stack">
            <div>FD {payoutFor.id} — Liability {gh(payoutFor.liability)}</div>
            <label>
              Payout Amount (GHS)
              <input className="input" type="number" min="0.01" step="0.01" value={payoutAmount} onChange={(e) => setPayoutAmount(e.target.value)} />
            </label>
            <div className="row">
              <button
                type="button"
                className="btn btn-primary"
                onClick={async () => {
                  try {
                    await requestFixedDepositPayout(payoutFor.id, { amount: Number(payoutAmount) });
                    showSuccess('Payout submitted for approval');
                    setPayoutFor(null);
                    setTab('approvals');
                    await load();
                  } catch (err) {
                    showError(err?.message || 'Payout request failed');
                  }
                }}
              >
                Submit Payout
              </button>
              <button type="button" className="btn" onClick={() => setPayoutFor(null)}>Cancel</button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
