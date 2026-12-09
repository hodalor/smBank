import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { hasPermission, PERMISSIONS } from '../state/ops';
import {
  getCreditRisk,
  getCustomerBreakdown,
  getFieldOfficerLeaderboard,
  getLiquidity,
  listVaultDays,
  saveVaultDay,
} from '../api';
import { showError, showSuccess } from '../components/Toaster';
import KpiValue from '../components/KpiValue';
import Modal from '../components/Modal';
import { IconPlus } from '../components/Icons';

const gh = (n) => Number(n || 0).toLocaleString('en-GH', { style: 'currency', currency: 'GHS' });
const pct = (n) => `${Number(n || 0).toFixed(2)}%`;
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const TAB_FROM_PATH = {
  '/credit/risk': 'credit',
  '/credit/accounting': 'accounting',
  '/treasury/liquidity': 'liquidity',
  '/operations/collections': 'field',
  '/compliance': 'credit',
};

const TITLES = {
  credit: 'Portfolio Risk',
  liquidity: 'Vault & Liquidity',
  accounting: 'Loan Accounting',
  field: 'Field Collections',
};

export default function Compliance({ defaultTab }) {
  const location = useLocation();
  const canView = hasPermission(PERMISSIONS.COMPLIANCE_VIEW) || hasPermission(PERMISSIONS.REPORTS_VIEW) || hasPermission(PERMISSIONS.DASHBOARD_VIEW);
  const initialTab = defaultTab || TAB_FROM_PATH[location.pathname] || 'credit';
  const [tab, setTab] = useState(initialTab);
  const [credit, setCredit] = useState(null);
  const [liquidity, setLiquidity] = useState(null);
  const [customers, setCustomers] = useState(null);
  const [officers, setOfficers] = useState([]);
  const [vaultRows, setVaultRows] = useState([]);
  const [showVaultForm, setShowVaultForm] = useState(false);
  const [vaultForm, setVaultForm] = useState({
    dateKey: today(),
    openingCash: '',
    closingCash: '',
    bankBalance: '',
    tellerName: '',
    notes: '',
    reconcile: true,
  });

  useEffect(() => {
    setTab(defaultTab || TAB_FROM_PATH[location.pathname] || 'credit');
  }, [location.pathname, defaultTab]);

  const load = async () => {
    try {
      const [c, l, cust, fo, vault] = await Promise.all([
        getCreditRisk(),
        getLiquidity(),
        getCustomerBreakdown({}),
        getFieldOfficerLeaderboard(),
        listVaultDays({ limit: 14 }),
      ]);
      setCredit(c || null);
      setLiquidity(l || null);
      setCustomers(cust || null);
      setOfficers((fo && fo.leaderboard) || []);
      setVaultRows(Array.isArray(vault) ? vault : []);
    } catch {
      showError('Failed to load data');
    }
  };

  useEffect(() => {
    if (!canView) return;
    load();
  }, [canView]);

  const pageTitle = useMemo(() => TITLES[tab] || 'Risk & Treasury', [tab]);

  if (!canView) return <div className="card">Not authorized.</div>;

  return (
    <div className="stack">
      <div className="dashboard-header">
        <div>
          <h1>{pageTitle}</h1>
        </div>
        <div className="row">
          {tab === 'liquidity' && (
            <button type="button" className="btn btn-primary" onClick={() => setShowVaultForm(true)}>
              <IconPlus /><span>Record EOD</span>
            </button>
          )}
          <button type="button" className="btn" onClick={load}>Refresh</button>
        </div>
      </div>

      {tab === 'credit' && credit && (
        <>
          <div className="dashboard-kpi-grid">
            <div className="card dashboard-kpi-card" style={{ '--accent': Number(credit.par?.parOver30Pct) >= 5 ? '#fee2e2' : '#dcfce7' }}>
              <div className="dashboard-kpi-label">PAR &gt; 30 Days (%)</div>
              <KpiValue>{pct(credit.par?.parOver30Pct)}</KpiValue>
            </div>
            <div className="card dashboard-kpi-card" style={{ '--accent': '#fef3c7' }}>
              <div className="dashboard-kpi-label">PAR 1–30 Days (%)</div>
              <KpiValue>{pct(credit.par?.par1to30Pct)}</KpiValue>
            </div>
            <div className="card dashboard-kpi-card" style={{ '--accent': '#dbeafe' }}>
              <div className="dashboard-kpi-label">Collection Efficiency</div>
              <KpiValue>{pct(credit.collection?.efficiencyPct)}</KpiValue>
            </div>
            <div className="card dashboard-kpi-card" style={{ '--accent': '#ede9fe' }}>
              <div className="dashboard-kpi-label">Loans Due Today</div>
              <KpiValue>{credit.loansDueToday?.count || 0}</KpiValue>
            </div>
          </div>
          <div className="card">
            <h3>Overdue Watchlist</h3>
            <table className="table">
              <thead>
                <tr>
                  <th>Loan</th>
                  <th>Account</th>
                  <th>Overdue Days</th>
                  <th>Bucket</th>
                  <th>Principal at Risk</th>
                  <th>Outstanding</th>
                  <th>Due Date</th>
                </tr>
              </thead>
              <tbody>
                {(credit.overdueWatchlist || []).slice(0, 50).map((r) => (
                  <tr key={r.loanId}>
                    <td><Link to={`/loans/${r.loanId}`}>{r.loanId}</Link></td>
                    <td>{r.accountNumber}</td>
                    <td>{r.overdueDays}</td>
                    <td>{r.bucket}</td>
                    <td>{gh(r.unpaidPrincipal)}</td>
                    <td>{gh(r.outstanding)}</td>
                    <td>{(r.dueDate || '').slice(0, 10)}</td>
                  </tr>
                ))}
                {!(credit.overdueWatchlist || []).length && <tr><td colSpan="7">No overdue loans.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}

      {tab === 'liquidity' && (
        <>
          {liquidity && (
            <div className="dashboard-kpi-grid">
              <div className="card dashboard-kpi-card" style={{ '--accent': liquidity.meetsMinimum ? '#dcfce7' : '#fee2e2' }}>
                <div className="dashboard-kpi-label">Liquidity Ratio</div>
                <KpiValue>{pct(liquidity.liquidityPct)}</KpiValue>
              </div>
              <div className="card dashboard-kpi-card" style={{ '--accent': '#dbeafe' }}>
                <div className="dashboard-kpi-label">Vault + Bank Liquid</div>
                <KpiValue>{gh(liquidity.liquidAssets)}</KpiValue>
              </div>
              <div className="card dashboard-kpi-card" style={{ '--accent': '#fce7f3' }}>
                <div className="dashboard-kpi-label">Deposit Liability</div>
                <KpiValue>{gh(liquidity.totalCustomerDeposits)}</KpiValue>
              </div>
              <div className="card dashboard-kpi-card" style={{ '--accent': '#fef3c7' }}>
                <div className="dashboard-kpi-label">Vault Cash</div>
                <KpiValue>{gh(liquidity.vaultCash)}</KpiValue>
              </div>
            </div>
          )}
          <div className="card">
            <h3>Vault Days</h3>
            <table className="table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Opening</th>
                  <th>Closing</th>
                  <th>Bank</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {vaultRows.map((v) => (
                  <tr key={v.id || v.dateKey}>
                    <td>{v.dateKey}</td>
                    <td>{gh(v.openingCash)}</td>
                    <td>{gh(v.closingCash)}</td>
                    <td>{gh(v.bankBalance)}</td>
                    <td>{v.status}</td>
                  </tr>
                ))}
                {!vaultRows.length && <tr><td colSpan="5">No vault days recorded yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}

      {tab === 'accounting' && credit && (
        <div className="dashboard-kpi-grid">
          <div className="card dashboard-kpi-card" style={{ '--accent': '#dbeafe' }}>
            <div className="dashboard-kpi-label">Principal Outstanding</div>
            <KpiValue>{gh(credit.accountingSeparation?.principalOutstanding)}</KpiValue>
          </div>
          <div className="card dashboard-kpi-card" style={{ '--accent': '#fef3c7' }}>
            <div className="dashboard-kpi-label">Accrued / Unearned Interest</div>
            <KpiValue>{gh(credit.accountingSeparation?.accruedUnearnedInterest)}</KpiValue>
          </div>
          <div className="card dashboard-kpi-card" style={{ '--accent': '#e0f2fe' }}>
            <div className="dashboard-kpi-label">Processing Fees</div>
            <KpiValue>{gh(credit.accountingSeparation?.processingFeesBooked)}</KpiValue>
          </div>
          <div className="card dashboard-kpi-card" style={{ '--accent': '#dcfce7' }}>
            <div className="dashboard-kpi-label">Interest Income</div>
            <KpiValue>{gh(credit.accountingSeparation?.interestIncomeBooked)}</KpiValue>
          </div>
        </div>
      )}

      {tab === 'field' && (
        <>
          {customers && (
            <div className="dashboard-kpi-grid">
              <div className="card dashboard-kpi-card" style={{ '--accent': '#dbeafe' }}>
                <div className="dashboard-kpi-label">Total Customers</div>
                <KpiValue>{customers.total}</KpiValue>
              </div>
              <div className="card dashboard-kpi-card" style={{ '--accent': '#dcfce7' }}>
                <div className="dashboard-kpi-label">Active Customers</div>
                <KpiValue>{customers.active}</KpiValue>
              </div>
              <div className="card dashboard-kpi-card" style={{ '--accent': '#fce7f3' }}>
                <div className="dashboard-kpi-label">New Customers</div>
                <KpiValue>{customers.new}</KpiValue>
              </div>
              <div className="card dashboard-kpi-card" style={{ '--accent': '#fef3c7' }}>
                <div className="dashboard-kpi-label">Inactive / Other</div>
                <KpiValue>{customers.inactive}</KpiValue>
              </div>
            </div>
          )}
          <div className="card">
            <h3>Officer / Agent Leaderboard</h3>
            <table className="table">
              <thead>
                <tr>
                  <th>Officer / Manager</th>
                  <th>Clients</th>
                  <th>Active</th>
                  <th>Deposits</th>
                  <th>Withdrawals</th>
                  <th>Net Collections</th>
                </tr>
              </thead>
              <tbody>
                {officers.map((o) => (
                  <tr key={o.manager}>
                    <td>{o.manager}</td>
                    <td>{o.clients}</td>
                    <td>{o.activeClients}</td>
                    <td>{gh(o.deposits)}</td>
                    <td>{gh(o.withdrawals)}</td>
                    <td>{gh(o.netCollections)}</td>
                  </tr>
                ))}
                {!officers.length && <tr><td colSpan="6">No manager assignments yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}

      <Modal open={showVaultForm} title="End-of-Day Vault Position" onClose={() => setShowVaultForm(false)} width="min(640px, 100%)">
        <form
          className="form"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await saveVaultDay({
                dateKey: vaultForm.dateKey,
                openingCash: Number(vaultForm.openingCash || 0),
                closingCash: Number(vaultForm.closingCash || vaultForm.openingCash || 0),
                bankBalance: Number(vaultForm.bankBalance || 0),
                tellerName: vaultForm.tellerName,
                notes: vaultForm.notes,
                reconcile: !!vaultForm.reconcile,
              });
              showSuccess('Vault day saved');
              setShowVaultForm(false);
              await load();
            } catch (err) {
              showError(err?.message || 'Vault save failed');
            }
          }}
        >
          <div className="form-grid">
            <label>Date<input className="input" type="date" value={vaultForm.dateKey} onChange={(e) => setVaultForm({ ...vaultForm, dateKey: e.target.value })} /></label>
            <label>Opening Cash (GHS)<input className="input" type="number" step="0.01" value={vaultForm.openingCash} onChange={(e) => setVaultForm({ ...vaultForm, openingCash: e.target.value })} /></label>
            <label>Closing Cash (GHS)<input className="input" type="number" step="0.01" value={vaultForm.closingCash} onChange={(e) => setVaultForm({ ...vaultForm, closingCash: e.target.value })} /></label>
            <label>Liquid Bank Balance (GHS)<input className="input" type="number" step="0.01" value={vaultForm.bankBalance} onChange={(e) => setVaultForm({ ...vaultForm, bankBalance: e.target.value })} /></label>
            <label>Teller<input className="input" value={vaultForm.tellerName} onChange={(e) => setVaultForm({ ...vaultForm, tellerName: e.target.value })} /></label>
            <label style={{ alignSelf: 'end' }}>
              <input type="checkbox" checked={!!vaultForm.reconcile} onChange={(e) => setVaultForm({ ...vaultForm, reconcile: e.target.checked })} /> Mark Reconciled
            </label>
          </div>
          <label>Notes<input className="input" value={vaultForm.notes} onChange={(e) => setVaultForm({ ...vaultForm, notes: e.target.value })} /></label>
          <div className="row" style={{ marginTop: 12 }}>
            <button className="btn btn-primary" type="submit">Save</button>
            <button className="btn" type="button" onClick={() => setShowVaultForm(false)}>Cancel</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
