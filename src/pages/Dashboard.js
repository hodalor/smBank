import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { SavingsLine, LoansBar, LoanStatusDoughnut } from '../components/Charts';
import { hasPermission, PERMISSIONS } from '../state/ops';
import {
  fetchConfig,
  getCreditRisk,
  getCustomerBreakdown,
  getDashboardSummary,
  getFixedDepositSummary,
  getLiquidity,
} from '../api';
import KpiValue from '../components/KpiValue';

const DAY_MS = 24 * 60 * 60 * 1000;

function formatDateInput(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export default function Dashboard() {
  const canView = hasPermission(PERMISSIONS.DASHBOARD_VIEW);
  const canClients = hasPermission(PERMISSIONS.CLIENTS_VIEW);
  const canDeposit = hasPermission(PERMISSIONS.DEPOSIT_CREATE);
  const canWithdraw = hasPermission(PERMISSIONS.WITHDRAW_CREATE);
  const canLoans = hasPermission(PERMISSIONS.LOANS_VIEW);
  const today = useMemo(() => new Date(), []);
  const [period, setPeriod] = useState('30d');
  const [from, setFrom] = useState(formatDateInput(new Date(today.getTime() - 29 * DAY_MS)));
  const [to, setTo] = useState(formatDateInput(today));
  const [acct, setAcct] = useState('');
  const [accountTypeFilter, setAccountTypeFilter] = useState('all');
  const [accountTypes, setAccountTypes] = useState([]);
  const [summary, setSummary] = useState(null);
  const [bogSnap, setBogSnap] = useState({ credit: null, liquidity: null, customers: null, fd: null });
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (period === 'custom') return;
    if (period === 'all') {
      setFrom('');
      setTo('');
      return;
    }
    const days = Number(String(period).replace(/\D/g, '')) || 30;
    const end = new Date();
    const start = new Date(end.getTime() - (days - 1) * DAY_MS);
    setFrom(formatDateInput(start));
    setTo(formatDateInput(end));
  }, [period]);

  useEffect(() => {
    if (!canView) return;
    fetchConfig().then((cfg) => {
      const types = Array.isArray(cfg.accountTypes) ? cfg.accountTypes.filter((a) => a && a.active !== false && String(a.code || '').trim()) : [];
      setAccountTypes(types);
    }).catch(() => {});
  }, [canView]);

  useEffect(() => {
    if (!canView) return;
    let cancelled = false;
    const run = async () => {
      setLoading(true);
      setLoadError('');
      try {
        const data = await getDashboardSummary({
          from: period === 'all' ? '' : from,
          to: period === 'all' ? '' : to,
          accountType: accountTypeFilter,
          accountNumber: acct || undefined,
        });
        if (!cancelled) setSummary(data || null);
      } catch {
        if (!cancelled) {
          setSummary(null);
          setLoadError('Failed to load dashboard summary. Restart the backend if Mongo dropped.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
      try {
        const [credit, liquidity, customers, fd] = await Promise.all([
          getCreditRisk().catch(() => null),
          getLiquidity().catch(() => null),
          getCustomerBreakdown({}).catch(() => null),
          getFixedDepositSummary().catch(() => null),
        ]);
        if (!cancelled) setBogSnap({ credit, liquidity, customers, fd });
      } catch {
        if (!cancelled) setBogSnap({ credit: null, liquidity: null, customers: null, fd: null });
      }
    };
    run();
    return () => { cancelled = true; };
  }, [canView, period, from, to, accountTypeFilter, acct]);

  const currency = (n) => Number(n || 0).toLocaleString('en-GH', { style: 'currency', currency: 'GHS' });
  const metrics = (summary && summary.metrics) || {
    deposits: 0, withdrawals: 0, disbursed: 0, repaid: 0, expectedRevenue: 0,
    outstanding: 0, customers: 0, netCashflow: 0, activeLoans: 0,
  };
  const series = (summary && summary.series) || [];
  const savingsSeries = series.map((r) => ({ date: r.date, deposits: r.deposits, withdrawals: r.withdrawals }));
  const loansBar = series.map((r) => ({ month: r.date, disbursed: r.disbursed, repaid: r.repaid }));
  const statusCounts = (summary && summary.statusCounts) || { 'No Loans': 1 };

  const kpis = [
    { label: 'Deposits', value: currency(metrics.deposits), accent: '#dcfce7' },
    { label: 'Withdrawals', value: currency(metrics.withdrawals), accent: '#fee2e2' },
    { label: 'Loan Disbursed', value: currency(metrics.disbursed), accent: '#dbeafe' },
    { label: 'Loan Repaid', value: currency(metrics.repaid), accent: '#e0f2fe' },
    { label: 'Expected Revenue', value: currency(metrics.expectedRevenue), accent: '#fef3c7' },
    { label: 'Outstanding Loans', value: currency(metrics.outstanding), accent: '#ede9fe' },
    { label: 'Total Customers', value: String(metrics.customers), accent: '#fce7f3' },
    { label: 'Net Cashflow', value: currency(metrics.netCashflow), accent: '#dcfce7' },
  ];

  const bogKpis = [
    bogSnap.credit && {
      label: 'PAR > 30 (%)',
      value: `${Number(bogSnap.credit.par?.parOver30Pct || 0).toFixed(2)}%`,
      accent: Number(bogSnap.credit.par?.parOver30Pct || 0) >= 5 ? '#fee2e2' : '#dcfce7',
    },
    bogSnap.liquidity && {
      label: 'Liquidity Ratio',
      value: `${Number(bogSnap.liquidity.liquidityPct || 0).toFixed(2)}%`,
      accent: bogSnap.liquidity.meetsMinimum ? '#dcfce7' : '#fee2e2',
    },
    bogSnap.fd && {
      label: 'FD Unpaid Liability',
      value: currency(bogSnap.fd.financial?.unclosed?.maturedUnpaidLiability || 0),
      accent: '#fef3c7',
    },
    bogSnap.customers && {
      label: 'Customers (Total / Active / New)',
      value: `${bogSnap.customers.total || 0} / ${bogSnap.customers.active || 0} / ${bogSnap.customers.new || 0}`,
      accent: '#e0f2fe',
    },
  ].filter(Boolean);

  if (!canView) return <div className="card">Not authorized.</div>;

  return (
    <div className="stack">
      <div className="dashboard-header">
        <div>
          <h1>Dashboard{loading ? ' …' : ''}</h1>
        </div>
        <div className="row">
          {canClients && <Link className="btn" to="/clients">Clients</Link>}
          {canLoans && <Link className="btn" to="/loans">Loans</Link>}
          {hasPermission(PERMISSIONS.FIXED_DEPOSITS_VIEW) && <Link className="btn" to="/fixed-deposits">Fixed Deposits</Link>}
          {canDeposit && <Link className="btn" to="/transactions/deposit">Deposit</Link>}
          {canWithdraw && <Link className="btn" to="/transactions/withdraw">Withdrawal</Link>}
        </div>
      </div>

      <div className="card dashboard-filter-card">
        <div className="dashboard-filter-grid">
          <label>
            Account Type
            <select className="input" value={accountTypeFilter} onChange={(e) => setAccountTypeFilter(e.target.value)}>
              <option value="all">All</option>
              {accountTypes.map((a) => (
                <option key={String(a.code).trim()} value={String(a.code).trim()}>
                  {a.name || a.code}
                </option>
              ))}
              {!accountTypes.some((a) => String(a.code).trim() === '10') && <option value="10">Savings Account</option>}
              {!accountTypes.some((a) => String(a.code).trim() === '13') && <option value="13">Susu Account</option>}
              {!accountTypes.some((a) => String(a.code).trim() === '19') && <option value="19">Fixed Deposit</option>}
            </select>
          </label>
          <label>
            Period
            <select className="input" value={period} onChange={(e) => setPeriod(e.target.value)}>
              <option value="7d">Last 7 Days</option>
              <option value="30d">Last 30 Days</option>
              <option value="90d">Last 90 Days</option>
              <option value="custom">Custom Range</option>
              <option value="all">All Time</option>
            </select>
          </label>
          <label>
            From
            <input className="input" type="date" value={from} onChange={(e) => { setPeriod('custom'); setFrom(e.target.value); }} disabled={period === 'all'} />
          </label>
          <label>
            To
            <input className="input" type="date" value={to} onChange={(e) => { setPeriod('custom'); setTo(e.target.value); }} disabled={period === 'all'} />
          </label>
          <label>
            Account
            <input className="input" placeholder="Account number" value={acct} onChange={(e) => setAcct(e.target.value.replace(/\D/g, '').slice(0, 13))} />
          </label>
        </div>
      </div>

      {loadError ? <div className="card" style={{ color: '#b45309' }}>{loadError}</div> : null}

      <div className="dashboard-kpi-grid">
        {kpis.map((item) => (
          <div key={item.label} className="card dashboard-kpi-card" style={{ '--accent': item.accent }}>
            <div className="dashboard-kpi-label">{item.label}</div>
            <KpiValue>{item.value}</KpiValue>
          </div>
        ))}
      </div>

      {!!bogKpis.length && (
        <div className="dashboard-kpi-grid">
          {bogKpis.map((item) => (
            <div key={item.label} className="card dashboard-kpi-card" style={{ '--accent': item.accent }}>
              <div className="dashboard-kpi-label">{item.label}</div>
              <KpiValue>{item.value}</KpiValue>
            </div>
          ))}
        </div>
      )}

      <div className="dashboard-grid">
        <div className="card dashboard-chart-card">
          <div className="dashboard-card-head"><h3>Savings Movement</h3></div>
          <SavingsLine series={savingsSeries} />
        </div>
        <div className="card dashboard-chart-card">
          <div className="dashboard-card-head"><h3>Loans Disbursed vs Repaid</h3></div>
          <LoansBar months={loansBar} />
        </div>
        <div className="card dashboard-chart-card">
          <div className="dashboard-card-head"><h3>Loan Status Mix</h3></div>
          <LoanStatusDoughnut counts={statusCounts} />
        </div>
        <div className="card dashboard-chart-card">
          <div className="dashboard-card-head"><h3>Quick Lookup</h3></div>
          <div className="stack">
            <div className="row">
              <input className="input" placeholder="Account number" value={acct} onChange={(e) => setAcct(e.target.value.replace(/\D/g, '').slice(0, 13))} />
              <Link className="btn" to={acct ? `/clients/${acct}` : '/clients'}>Open Client</Link>
              <Link className="btn" to={acct ? `/statements?account=${acct}` : '/statements'}>Statements</Link>
            </div>
            <div className="dashboard-lookup-grid">
              <div className="dashboard-mini-stat"><span>Active Loans</span><strong>{metrics.activeLoans}</strong></div>
              <div className="dashboard-mini-stat"><span>Deposits</span><strong>{currency(metrics.deposits)}</strong></div>
              <div className="dashboard-mini-stat"><span>Withdrawals</span><strong>{currency(metrics.withdrawals)}</strong></div>
              <div className="dashboard-mini-stat"><span>Outstanding</span><strong>{currency(metrics.outstanding)}</strong></div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
