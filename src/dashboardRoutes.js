/**
 * Lightweight dashboard aggregates — avoids shipping full clients/txn dumps to the browser.
 */

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function accountTypeFromNumber(acct) {
  const s = String(acct || '');
  if (/^\d{13}$/.test(s)) return s.slice(5, 7);
  return '';
}

function inRange(iso, from, to) {
  if (!from && !to) return true;
  const stamp = String(iso || '');
  if (!stamp) return !from && !to;
  if (from && stamp < from) return false;
  if (to && stamp > `${to}T23:59:59.999`) return false;
  return true;
}

function registerDashboardRoutes(app, deps) {
  const {
    isConnected,
    getModels,
    getClientsFile,
    getLoansFile,
    getLoanRepayPostedFile,
    getPostedTxFile,
  } = deps;

  app.get('/dashboard/summary', async (req, res) => {
    try {
      const from = String(req.query.from || '').trim();
      const to = String(req.query.to || '').trim();
      const accountType = String(req.query.accountType || req.query.accountTypeCode || 'all').trim();
      const acctFilter = String(req.query.accountNumber || '').trim();

      let clients = [];
      let loans = [];
      let posted = [];
      let repays = [];

      if (isConnected()) {
        const models = getModels() || {};
        const jobs = [];
        if (models.Client) {
          jobs.push(models.Client.find({}).select({
            accountNumber: 1, createdAt: 1, registrationDate: 1, accountStatus: 1,
            'data.accountTypeCode': 1, accountTypeCode: 1,
          }).lean().then((d) => { clients = d || []; }).catch(() => { clients = []; }));
        }
        if (models.Loan) {
          jobs.push(models.Loan.find({ status: { $ne: 'Rejected' } }).select({
            id: 1, accountNumber: 1, principal: 1, totalDue: 1, totalInterest: 1, totalFees: 1,
            status: 1, approvedAt: 1, createdAt: 1,
          }).lean().then((d) => { loans = d || []; }).catch(() => { loans = []; }));
        }
        if (models.PostedTxn) {
          const filter = { kind: { $in: ['deposit', 'withdraw', 'loan_disbursement'] } };
          if (from || to) {
            filter.approvedAt = {};
            if (from) filter.approvedAt.$gte = from;
            if (to) filter.approvedAt.$lte = `${to}T23:59:59.999`;
          }
          jobs.push(models.PostedTxn.find(filter).select({
            accountNumber: 1, kind: 1, amount: 1, approvedAt: 1, initiatedAt: 1, createdAt: 1,
          }).lean().then((d) => { posted = d || []; }).catch(() => { posted = []; }));
        }
        if (models.LoanRepayPosted) {
          jobs.push(models.LoanRepayPosted.find({}).select({
            loanId: 1, accountNumber: 1, amount: 1, approvedAt: 1, initiatedAt: 1,
          }).lean().then((d) => { repays = d || []; }).catch(() => { repays = []; }));
        }
        await Promise.all(jobs);
      } else {
        clients = getClientsFile() || [];
        loans = (getLoansFile() || []).filter((l) => l.status !== 'Rejected');
        posted = (getPostedTxFile() || []).filter((t) => ['deposit', 'withdraw', 'loan_disbursement'].includes(t.kind));
        repays = getLoanRepayPostedFile() || [];
      }

      const typeOf = (c, acct) => String(
        (c && c.data && c.data.accountTypeCode) ||
        (c && c.accountTypeCode) ||
        accountTypeFromNumber(acct) ||
        ''
      ).trim();

      const clientByAcct = new Map((clients || []).map((c) => [c.accountNumber, c]));
      const matchType = (acct) => {
        if (!accountType || accountType === 'all') return true;
        return typeOf(clientByAcct.get(acct), acct) === accountType;
      };
      const matchAcct = (acct) => !acctFilter || acct === acctFilter;

      const postedScoped = (posted || []).filter((t) => {
        const stamp = t.approvedAt || t.initiatedAt || t.createdAt || '';
        return matchAcct(t.accountNumber) && matchType(t.accountNumber) && inRange(stamp, from, to);
      });
      const clientsScoped = (clients || []).filter((c) => {
        if (!matchAcct(c.accountNumber) || !matchType(c.accountNumber)) return false;
        return inRange(c.createdAt || c.registrationDate || '', from, to);
      });
      const loansScoped = (loans || []).filter((l) => {
        if (!matchAcct(l.accountNumber) || !matchType(l.accountNumber)) return false;
        return inRange(l.approvedAt || l.createdAt || '', from, to);
      });
      const loanIds = new Set(loansScoped.map((l) => String(l.id || '')));
      const repaysScoped = (repays || []).filter((r) => {
        if (!matchAcct(r.accountNumber)) return false;
        if (loanIds.size && !loanIds.has(String(r.loanId || ''))) return false;
        return true;
      });

      const deposits = round2(postedScoped.filter((t) => t.kind === 'deposit').reduce((s, t) => s + Number(t.amount || 0), 0));
      const withdrawals = round2(postedScoped.filter((t) => t.kind === 'withdraw').reduce((s, t) => s + Number(t.amount || 0), 0));
      const disbursed = round2(postedScoped.filter((t) => t.kind === 'loan_disbursement').reduce((s, t) => s + Number(t.amount || 0), 0));
      const repaid = round2(repaysScoped.reduce((s, r) => s + Number(r.amount || 0), 0));
      const expectedRevenue = round2(loansScoped.reduce((s, l) => s + Number(l.totalInterest || 0) + Number(l.totalFees || 0), 0));
      const repaidByLoan = new Map();
      repaysScoped.forEach((r) => {
        const key = String(r.loanId || '');
        repaidByLoan.set(key, (repaidByLoan.get(key) || 0) + Number(r.amount || 0));
      });
      const outstanding = round2(loansScoped.reduce((s, l) => {
        const due = Number(l.totalDue || 0);
        const paid = repaidByLoan.get(String(l.id || '')) || 0;
        return s + Math.max(0, due - paid);
      }, 0));

      // Chart series (daily if range short)
      const seriesMap = new Map();
      postedScoped.forEach((t) => {
        const stamp = String(t.approvedAt || t.initiatedAt || t.createdAt || '').slice(0, 10);
        if (!stamp) return;
        if (!seriesMap.has(stamp)) seriesMap.set(stamp, { date: stamp, deposits: 0, withdrawals: 0, disbursed: 0, repaid: 0 });
        const row = seriesMap.get(stamp);
        if (t.kind === 'deposit') row.deposits += Number(t.amount || 0);
        if (t.kind === 'withdraw') row.withdrawals += Number(t.amount || 0);
        if (t.kind === 'loan_disbursement') row.disbursed += Number(t.amount || 0);
      });
      repaysScoped.forEach((r) => {
        const stamp = String(r.approvedAt || r.initiatedAt || '').slice(0, 10);
        if (!stamp) return;
        if (!seriesMap.has(stamp)) seriesMap.set(stamp, { date: stamp, deposits: 0, withdrawals: 0, disbursed: 0, repaid: 0 });
        seriesMap.get(stamp).repaid += Number(r.amount || 0);
      });
      const series = Array.from(seriesMap.values()).sort((a, b) => String(a.date).localeCompare(String(b.date))).map((r) => ({
        date: r.date,
        deposits: round2(r.deposits),
        withdrawals: round2(r.withdrawals),
        disbursed: round2(r.disbursed),
        repaid: round2(r.repaid),
      }));

      const statusCounts = {};
      loansScoped.forEach((l) => {
        const key = String(l.status || 'Active');
        statusCounts[key] = (statusCounts[key] || 0) + 1;
      });

      res.json({
        filters: { from: from || null, to: to || null, accountType, accountNumber: acctFilter || null },
        metrics: {
          deposits,
          withdrawals,
          disbursed,
          repaid,
          expectedRevenue,
          outstanding,
          customers: clientsScoped.length,
          netCashflow: round2(deposits + repaid - withdrawals - disbursed),
          activeLoans: loansScoped.filter((l) => String(l.status || 'Active') !== 'Rejected').length,
        },
        series,
        statusCounts: Object.keys(statusCounts).length ? statusCounts : { 'No Loans': 1 },
        clientCountTotal: (clients || []).length,
      });
    } catch (e) {
      res.status(500).json({ error: 'dashboard_summary_failed', details: String(e && e.message || e) });
    }
  });
}

module.exports = { registerDashboardRoutes };
