import { useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { directoryLookup, listClients, listLoanRepayPosted, listPostedTransactions } from '../api';
import { displayUserName, hasPermission, PERMISSIONS } from '../state/ops';
import { showError, showWarning } from '../components/Toaster';
import Pager from '../components/Pager';
import Modal from '../components/Modal';
import { IconSearch, IconDownload, IconX, IconFile, IconFilter } from '../components/Icons';
import { openBrandedPrintWindow } from '../utils/printLayouts';
import { downloadCsvFile } from '../utils/downloads';

function toCurrency(n) {
  const num = Number(n || 0);
  try { return num.toLocaleString('en-GH', { style: 'currency', currency: 'GHS' }); } catch { return `GHS ${num.toFixed(2)}`; }
}

export default function LoanStatements() {
  const [accountNumber, setAccountNumber] = useState('');
  const [txnId, setTxnId] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [typeFilter, setTypeFilter] = useState('All');
  const [client, setClient] = useState(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const location = useLocation();
  useEffect(() => {
    try {
      const sp = new URLSearchParams(location.search);
      const acct = sp.get('accountNumber') || '';
      if (acct) setAccountNumber(acct);
    } catch {}
  }, [location.search]);

  const [disburseTx, setDisburseTx] = useState([]);
  const [postedRep, setPostedRep] = useState([]);
  useEffect(() => {
    const run = async () => {
      try {
        const q = {};
        if (accountNumber) q.accountNumber = accountNumber;
        if (startDate) q.from = startDate;
        if (endDate) q.to = endDate;
        const [tx, rp] = await Promise.all([
          listPostedTransactions({ ...q, type: 'loan_disbursement', ...(txnId ? { id: txnId.trim() } : {}) }),
          listLoanRepayPosted(accountNumber ? { accountNumber, ...(txnId ? { id: txnId.trim() } : {}) } : (txnId ? { id: txnId.trim() } : {})),
        ]);
        setDisburseTx(tx);
        setPostedRep(rp);
      } catch {
        setDisburseTx([]);
        setPostedRep([]);
      }
    };
    run();
  }, [accountNumber, startDate, endDate, txnId]);

  const disbursements = useMemo(() => {
    return disburseTx.map((p) => ({
      id: p.id,
      account: p.accountNumber,
      type: 'Loan Disbursement',
      amount: p.amount,
      date: p.approvedAt,
      initiator: displayUserName(p.initiatorName) || '',
      approver: displayUserName(p.approverName) || '',
      notes: p.meta?.loanId || '',
    }));
  }, [disburseTx]);

  const repayments = useMemo(() => {
    return postedRep.map((p) => ({
      id: p.id,
      account: p.accountNumber,
      loanId: p.loanId,
      amount: p.amount,
      date: p.approvedAt || p.initiatedAt,
      initiator: displayUserName(p.initiatorName) || '',
      approver: displayUserName(p.approverName) || '',
      type: p.mode === 'writeoff' ? 'Loan Write-Off' : 'Loan Repayment',
      notes: '',
    }));
  }, [postedRep]);

  const rows = useMemo(() => {
    const combined = [
      ...disbursements,
      ...repayments.map((r) => ({
        id: r.id, account: r.account, type: r.type, amount: r.amount, date: r.date, initiator: r.initiator, approver: r.approver, notes: r.loanId,
      })),
    ];
    return combined.filter((t) => {
      if (txnId && !String(t.id || '').includes(txnId.trim())) return false;
      if (accountNumber && t.account !== accountNumber) return false;
      if (typeFilter !== 'All' && t.type !== typeFilter) return false;
      if (startDate && t.date < startDate) return false;
      if (endDate && t.date > endDate) return false;
      return true;
    });
  }, [disbursements, repayments, accountNumber, startDate, endDate, typeFilter, txnId]);

  const loanBalance = useMemo(() => {
    const sum = (arr, pred) => (arr || []).filter(pred).reduce((s, x) => s + Number(x.amount || 0), 0);
    const disb = sum(disbursements, () => true);
    const rep = sum(repayments, (r) => r.type === 'Loan Repayment');
    const wo = sum(repayments, (r) => r.type === 'Loan Write-Off');
    return disb - rep - wo;
  }, [disbursements, repayments]);

  const lookup = () => {
    const q = accountNumber.trim();
    if (!q) return;
    if (/^\d{10}$/.test(q)) {
      directoryLookup(q).then((c) => { setClient(c); }).catch((e) => {
        setClient(null);
        if (e && e.status === 404) showError('Account not found');
        else showError('Lookup failed');
      });
      return;
    }
    listClients({ q }).then((list) => {
      if (list && list.length) {
        setAccountNumber(list[0].accountNumber);
        directoryLookup(list[0].accountNumber).then((c) => setClient(c)).catch((e) => {
          setClient(null);
          if (e && e.status === 404) showError('Account not found');
          else showError('Lookup failed');
        });
      } else showWarning('No matching client found');
    }).catch(() => { showError('Lookup failed'); });
  };

  const clearAll = () => {
    setAccountNumber('');
    setTxnId('');
    setStartDate('');
    setEndDate('');
    setTypeFilter('All');
    setClient(null);
  };

  const downloadCSV = (filename, tableRows, header) => {
    downloadCsvFile(filename, header, tableRows);
  };

  const printTables = () => {
    openBrandedPrintWindow({
      title: `Loan Statement ${accountNumber || ''}`.trim(),
      subtitle: 'Loan statement',
      badges: [accountNumber ? `Account ${accountNumber}` : '', startDate ? `From ${startDate}` : '', endDate ? `To ${endDate}` : ''].filter(Boolean),
      summaryCards: [
        { label: 'Customer', value: client?.name || '—' },
        { label: 'Outstanding Loan Balance', value: toCurrency(loanBalance) },
        { label: 'Rows', value: String(rows.length) },
      ],
      sections: client ? [{
        title: 'Customer Details',
        rows: [
          ['Name', client.name || '—'],
          ['National ID', client.nationalId || '—'],
          ['Date of Birth', client.dob || '—'],
          ['Phone', client.phone || '—'],
        ],
      }] : [],
      tables: [{
        title: 'Loan Statement Entries',
        columns: [
          { key: 'id', label: 'ID' },
          { key: 'type', label: 'Type' },
          { key: 'amount', label: 'Amount' },
          { key: 'date', label: 'Date' },
          { key: 'initiator', label: 'Initiator' },
          { key: 'approver', label: 'Approver' },
          { key: 'notes', label: 'Notes' },
        ],
        rows: rows.map((r) => ({ ...r, amount: toCurrency(r.amount) })),
        emptyText: 'No loan statement entries found.',
      }],
    });
  };

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const start = (page - 1) * pageSize;
  const pageRows = rows.slice(start, start + pageSize);
  const filterCount = [txnId, startDate, endDate, typeFilter !== 'All' ? typeFilter : ''].filter(Boolean).length;

  if (!hasPermission(PERMISSIONS.LOANS_REPAYMENTS_VIEW)) return <div className="card">Not authorized.</div>;
  return (
    <div className="stack">
      <div className="page-head">
        <h1>Loan Statements</h1>
        <div className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
          <button className="btn" type="button" onClick={() => setFiltersOpen(true)}>
            <IconFilter /><span>Filters{filterCount ? ` (${filterCount})` : ''}</span>
          </button>
          <button className="btn" type="button" onClick={clearAll}><IconX /><span>Clear</span></button>
        </div>
      </div>

      <div className="card">
        <div className="filter-bar">
          <label style={{ flex: '1 1 280px' }}>
            Account
            <div className="filter-inline">
              <input
                className="input"
                placeholder="Account / Name / ID"
                value={accountNumber}
                onChange={(e) => setAccountNumber(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') lookup(); }}
              />
              <button className="btn btn-primary" type="button" onClick={lookup}><IconSearch /><span>Lookup</span></button>
            </div>
          </label>
          <label className="tight">
            Type
            <select className="input" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
              <option>All</option>
              <option>Loan Disbursement</option>
              <option>Loan Repayment</option>
              <option>Loan Write-Off</option>
            </select>
          </label>
        </div>
        {client && (
          <div className="row" style={{ gap: 24, marginTop: 12, flexWrap: 'wrap' }}>
            <div><div style={{ color: '#64748b', fontSize: 12 }}>Name</div><div>{client.name}</div></div>
            <div><div style={{ color: '#64748b', fontSize: 12 }}>National ID</div><div>{client.nationalId}</div></div>
            <div><div style={{ color: '#64748b', fontSize: 12 }}>DOB</div><div>{client.dob}</div></div>
            <div><div style={{ color: '#64748b', fontSize: 12 }}>Phone</div><div>{client.phone}</div></div>
          </div>
        )}
      </div>

      <Modal open={filtersOpen} title="Loan Statement Filters" onClose={() => setFiltersOpen(false)} width="min(520px, 100%)">
        <div className="form">
          <label>
            Transaction ID
            <input className="input" placeholder="e.g. TX-/D-/W- id" value={txnId} onChange={(e) => setTxnId(e.target.value)} />
          </label>
          <div className="form-grid">
            <label>
              Start Date
              <input className="input" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            </label>
            <label>
              End Date
              <input className="input" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
            </label>
          </div>
          <label>
            Type
            <select className="input" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
              <option>All</option>
              <option>Loan Disbursement</option>
              <option>Loan Repayment</option>
              <option>Loan Write-Off</option>
            </select>
          </label>
          <div className="row" style={{ marginTop: 8 }}>
            <button className="btn btn-primary" type="button" onClick={() => setFiltersOpen(false)}><IconDownload /><span>Apply</span></button>
            <button className="btn" type="button" onClick={() => { setTxnId(''); setStartDate(''); setEndDate(''); setTypeFilter('All'); }}>Reset filters</button>
          </div>
        </div>
      </Modal>

      <div className="card client-sheet">
        <div className="client-sheet-brand">
          <div className="client-sheet-branding">
            <img src="/logo512.png" alt="smBank" className="client-sheet-logo" />
            <div>
              <div className="client-sheet-brand-title">Loan Statement Preview</div>
              <div className="client-sheet-brand-subtitle">{accountNumber ? `Account ${accountNumber}` : 'Select an account to preview'}</div>
            </div>
          </div>
          <div className="client-sheet-muted">{startDate || endDate ? `${startDate || 'Start'} to ${endDate || 'Today'}` : 'All available dates'}</div>
        </div>
        <div className="client-sheet-body">
          <div className="client-sheet-summary">
            <div className="client-sheet-stat"><div className="client-sheet-stat-label">Customer</div><div className="client-sheet-stat-value">{client?.name || '—'}</div></div>
            <div className="client-sheet-stat"><div className="client-sheet-stat-label">Outstanding Loan Balance</div><div className="client-sheet-stat-value">{toCurrency(loanBalance)}</div></div>
            <div className="client-sheet-stat"><div className="client-sheet-stat-label">Rows</div><div className="client-sheet-stat-value">{rows.length}</div></div>
            <div className="client-sheet-stat"><div className="client-sheet-stat-label">Type Filter</div><div className="client-sheet-stat-value">{typeFilter}</div></div>
          </div>
          <div className="row">
            <button className="btn" onClick={() => downloadCSV(`loan_statements_${accountNumber || 'all'}.csv`, rows, ['id', 'account', 'type', 'amount', 'date', 'initiator', 'approver', 'notes'])}><IconDownload /><span>Download CSV</span></button>
            <button className="btn btn-primary" onClick={printTables}><IconFile /><span>Download PDF</span></button>
          </div>
        </div>
      </div>

      <div id="loan-printable" className="stack">
        <div className="card">
          <h3>Loan Statements</h3>
          <table className="table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Type</th>
                <th>Amount</th>
                <th>Date</th>
                <th>Initiator</th>
                <th>Approver</th>
                <th>Notes</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map((r) => (
                <tr key={r.id}>
                  <td>{r.id}</td>
                  <td>{r.type}</td>
                  <td>{toCurrency(r.amount)}</td>
                  <td>{r.date}</td>
                  <td>{r.initiator ?? ''}</td>
                  <td>{r.approver ?? ''}</td>
                  <td>{r.notes}</td>
                </tr>
              ))}
              {!rows.length && <tr><td colSpan="7">No loan statement entries found.</td></tr>}
            </tbody>
          </table>
          <Pager total={rows.length} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} />
        </div>
      </div>
    </div>
  );
}
