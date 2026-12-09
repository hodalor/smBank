/**
 * Fixed Deposit product routes — BoG maturity, interest, liability, payouts.
 * Additive module: does not alter savings deposit/withdraw balance math.
 */

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function dateOnly(value) {
  if (!value) return '';
  const s = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function addMonths(yyyyMmDd, months) {
  const base = dateOnly(yyyyMmDd);
  if (!base) return '';
  const [y, m, d] = base.split('-').map(Number);
  const dt = new Date(y, m - 1, d || 1);
  dt.setMonth(dt.getMonth() + Number(months || 0));
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

function daysBetween(a, b) {
  const da = new Date(`${dateOnly(a)}T00:00:00`);
  const db = new Date(`${dateOnly(b)}T00:00:00`);
  if (Number.isNaN(da.getTime()) || Number.isNaN(db.getTime())) return null;
  return Math.round((db.getTime() - da.getTime()) / (24 * 3600 * 1000));
}

/** Ghana MFI simple interest: principal × (rate%/100) × (months/12) */
function computeFdInterest(principal, ratePct, termMonths) {
  const p = Number(principal) || 0;
  const r = Number(ratePct) || 0;
  const m = Number(termMonths) || 0;
  return round2(p * (r / 100) * (m / 12));
}

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Derive operational status from stored status + due date.
 * Matches Excel "FIXED DEPOSIT REGISTER & MATURITY TRACKER":
 *   - Maturity Date = Date Opened + Term (months)
 *   - Interest = Principal × (Annual Rate/100) × (Term/12)
 *   - Total Maturity Amount = Principal + Interest
 *   - Days to Maturity = Maturity Date − today (negative once matured)
 *   - Account Status = Active | Matured | Paid / Closed
 */
function enrichFd(fd, asOf = todayKey()) {
  const row = { ...(fd || {}) };
  const paid = round2(row.amountPaid || 0);
  const interest = round2(
    row.expectedInterest != null && row.expectedInterest !== ''
      ? row.expectedInterest
      : computeFdInterest(row.principal, row.rate, row.termMonths)
  );
  const maturity = round2(
    row.maturityValue != null && row.maturityValue !== ''
      ? row.maturityValue
      : (Number(row.principal) || 0) + interest
  );
  // Ensure maturity date is always Date Opened + Term when missing
  if (!dateOnly(row.dueDate) && dateOnly(row.startDate) && row.termMonths) {
    row.dueDate = addMonths(row.startDate, row.termMonths);
  }
  const liability = String(row.status) === 'Closed' || String(row.status) === 'Rejected'
    ? 0
    : round2(Math.max(0, maturity - paid));
  row.expectedInterest = interest;
  row.interestAmount = interest; // Excel column alias
  row.maturityValue = maturity;
  row.totalMaturityAmount = maturity; // Excel column alias
  row.dateOpened = dateOnly(row.startDate) || '';
  row.maturityDate = dateOnly(row.dueDate) || '';
  row.paidClosedDate = dateOnly(row.closedAt) || '';
  row.notes = row.remarks || '';
  row.amountPaid = paid;
  row.liability = liability;
  // Excel: positive countdown, negative once past maturity
  row.daysToMaturity = daysBetween(asOf, row.dueDate);

  const stored = String(row.status || 'Pending');
  if (stored === 'Closed') {
    row.opsStatus = 'Closed';
    row.registerStatus = 'Paid / Closed';
    return row;
  }
  if (stored === 'Pending' || stored === 'Rejected') {
    row.opsStatus = stored;
    row.registerStatus = stored;
    return row;
  }
  const due = dateOnly(row.dueDate);
  if (!due) {
    row.opsStatus = stored === 'Matured' ? 'Matured' : 'Active';
    row.registerStatus = row.opsStatus;
    return row;
  }
  if (due < asOf || (row.daysToMaturity != null && row.daysToMaturity < 0)) {
    row.opsStatus = 'Matured';
    row.registerStatus = 'Matured';
  } else if (due === asOf) {
    row.opsStatus = 'DueToday';
    row.registerStatus = 'Matured'; // Excel treats due/overdue as Matured
  } else {
    row.opsStatus = 'Active';
    row.registerStatus = 'Active';
  }
  return row;
}

function buildPortfolioSummary(list) {
  const asOf = todayKey();
  const rows = (list || []).map((fd) => enrichFd(fd, asOf));
  const unclosed = rows.filter((r) => r.opsStatus === 'Active' || r.opsStatus === 'DueToday' || r.opsStatus === 'Matured');
  const allBooked = rows.filter((r) => r.status !== 'Pending' && r.status !== 'Rejected');

  const countActive = rows.filter((r) => r.opsStatus === 'Active').length;
  const countDueToday = rows.filter((r) => r.opsStatus === 'DueToday').length;
  const countMatured = rows.filter((r) => r.opsStatus === 'Matured').length;
  const countClosed = rows.filter((r) => r.opsStatus === 'Closed').length;
  const totalAccounts = countActive + countDueToday + countMatured + countClosed;

  const sumField = (arr, key) => round2(arr.reduce((s, x) => s + Number(x[key] || 0), 0));

  const unclosedPrincipal = sumField(unclosed, 'principal');
  const unclosedInterest = sumField(unclosed, 'expectedInterest');
  const unclosedMaturity = sumField(unclosed, 'maturityValue');
  const maturedLiability = sumField(rows.filter((r) => r.opsStatus === 'Matured'), 'liability');
  const closedPaid = sumField(rows.filter((r) => r.opsStatus === 'Closed'), 'amountPaid');

  const allPrincipal = sumField(allBooked, 'principal');
  const allInterest = sumField(allBooked, 'expectedInterest');
  const allMaturity = sumField(allBooked, 'maturityValue');

  const maturityAlerts = {
    in7: rows.filter((r) => (r.opsStatus === 'Active' || r.opsStatus === 'DueToday') && r.daysToMaturity != null && r.daysToMaturity >= 0 && r.daysToMaturity <= 7),
    in14: rows.filter((r) => (r.opsStatus === 'Active' || r.opsStatus === 'DueToday') && r.daysToMaturity != null && r.daysToMaturity > 7 && r.daysToMaturity <= 14),
    in30: rows.filter((r) => (r.opsStatus === 'Active' || r.opsStatus === 'DueToday') && r.daysToMaturity != null && r.daysToMaturity > 14 && r.daysToMaturity <= 30),
  };

  return {
    asOf,
    counts: {
      active: countActive,
      dueToday: countDueToday,
      activeIncludingDue: countActive + countDueToday,
      matured: countMatured,
      closed: countClosed,
      total: totalAccounts,
      pending: rows.filter((r) => r.opsStatus === 'Pending').length,
    },
    financial: {
      unclosed: {
        totalPrincipal: unclosedPrincipal,
        expectedInterest: unclosedInterest,
        totalMaturityValue: unclosedMaturity,
        maturedUnpaidLiability: maturedLiability,
        closedPaidOutTotal: 0,
      },
      allTime: {
        totalPrincipal: allPrincipal,
        expectedInterest: allInterest,
        totalMaturityValue: allMaturity,
        closedPaidOutTotal: closedPaid,
      },
    },
    maturityAlerts: {
      in7Days: maturityAlerts.in7.length,
      in14Days: maturityAlerts.in14.length,
      in30Days: maturityAlerts.in30.length,
      items: [...maturityAlerts.in7, ...maturityAlerts.in14, ...maturityAlerts.in30]
        .sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate))),
    },
    rows,
  };
}

function registerFdRoutes(app, deps) {
  const {
    isConnected,
    getModels,
    readJSON,
    writeJSON,
    newId,
    logActivity,
    verifyApprovalCode,
    canApproveTxn,
    deriveCodesFromAccountNumber,
  } = deps;

  const FD_FILE = 'fixed_deposits.json';
  let fixedDeposits = readJSON(FD_FILE, []);

  function persistFile() {
    writeJSON(FD_FILE, fixedDeposits);
  }

  async function loadAll() {
    if (isConnected()) {
      const { FixedDeposit } = getModels();
      return FixedDeposit.find({}).sort({ createdAt: -1, _id: -1 }).lean();
    }
    return fixedDeposits.slice();
  }

  /** Excel-style sequential IDs: FD-001, FD-002, … */
  async function nextRegisterId() {
    const list = await loadAll();
    let max = 0;
    (list || []).forEach((fd) => {
      const m = String(fd.id || '').match(/^FD-(\d+)$/i);
      if (m) max = Math.max(max, Number(m[1]));
    });
    return `FD-${String(max + 1).padStart(3, '0')}`;
  }

  async function findById(id) {
    if (isConnected()) {
      const { FixedDeposit } = getModels();
      return FixedDeposit.findOne({ id }).lean();
    }
    return fixedDeposits.find((x) => x.id === id) || null;
  }

  async function saveNew(doc) {
    if (isConnected()) {
      const { FixedDeposit } = getModels();
      await FixedDeposit.create(doc);
    } else {
      fixedDeposits.unshift(doc);
      persistFile();
    }
  }

  async function updateById(id, patch) {
    if (isConnected()) {
      const { FixedDeposit } = getModels();
      return FixedDeposit.findOneAndUpdate({ id }, { $set: patch }, { new: true }).lean();
    }
    const idx = fixedDeposits.findIndex((x) => x.id === id);
    if (idx < 0) return null;
    fixedDeposits[idx] = { ...fixedDeposits[idx], ...patch };
    persistFile();
    return fixedDeposits[idx];
  }

  async function replaceById(id, full) {
    if (isConnected()) {
      const { FixedDeposit } = getModels();
      const { id: _omit, _id, __v, ...rest } = full;
      return FixedDeposit.findOneAndUpdate({ id }, { $set: rest }, { new: true }).lean();
    }
    const idx = fixedDeposits.findIndex((x) => x.id === id);
    if (idx < 0) return null;
    fixedDeposits[idx] = full;
    persistFile();
    return fixedDeposits[idx];
  }

  // Preview calculator (no auth side-effects)
  app.post('/fixed-deposits/preview', (req, res) => {
    const body = req.body || {};
    const principal = Number(body.principal || 0);
    const rate = Number(body.rate || 0);
    const termMonths = Number(body.termMonths || 0);
    const startDate = dateOnly(body.startDate) || todayKey();
    const dueDate = dateOnly(body.dueDate) || addMonths(startDate, termMonths);
    const expectedInterest = computeFdInterest(principal, rate, termMonths);
    const maturityValue = round2(principal + expectedInterest);
    res.json({
      principal: round2(principal),
      rate,
      termMonths,
      startDate,
      dueDate,
      expectedInterest,
      maturityValue,
      liability: maturityValue,
      rateLabel: `${rate}% p.a.`,
    });
  });

  app.get('/fixed-deposits/summary', async (_req, res) => {
    try {
      const list = await loadAll();
      res.json(buildPortfolioSummary(list));
    } catch (e) {
      res.status(500).json({ error: 'fd_summary_failed', details: String(e && e.message || e) });
    }
  });

  app.get('/fixed-deposits', async (req, res) => {
    try {
      const { accountNumber, status } = req.query || {};
      let list = await loadAll();
      const asOf = todayKey();
      list = list.map((fd) => enrichFd(fd, asOf));
      if (accountNumber) list = list.filter((x) => x.accountNumber === accountNumber);
      if (status) {
        const s = String(status);
        list = list.filter((x) => x.status === s || x.opsStatus === s);
      }
      res.json(list);
    } catch (e) {
      res.status(500).json({ error: 'fd_list_failed' });
    }
  });

  app.get('/fixed-deposits/:id', async (req, res) => {
    try {
      const fd = await findById(req.params.id);
      if (!fd) return res.status(404).json({ error: 'not found' });
      res.json(enrichFd(fd));
    } catch {
      res.status(500).json({ error: 'fd_get_failed' });
    }
  });

  app.post('/fixed-deposits', async (req, res) => {
    try {
      const body = req.body || {};
      const accountNumber = String(body.accountNumber || '').trim();
      if (!/^\d{10,13}$/.test(accountNumber)) {
        return res.status(400).json({ error: 'invalid_account' });
      }
      let client = null;
      if (isConnected()) {
        const { Client } = getModels();
        client = await Client.findOne({ accountNumber }).lean();
      } else {
        const clients = deps.getClients ? deps.getClients() : [];
        client = (clients || []).find((c) => c.accountNumber === accountNumber) || null;
      }
      if (!client) return res.status(400).json({ error: 'client_not_found' });

      const principal = Number(body.principal || 0);
      const rate = Number(body.rate || 0);
      const termMonths = Number(body.termMonths || 0);
      if (!(principal > 0) || !(rate >= 0) || !(termMonths > 0)) {
        return res.status(400).json({ error: 'invalid_fd_terms' });
      }
      const startDate = dateOnly(body.startDate) || todayKey();
      const dueDate = dateOnly(body.dueDate) || addMonths(startDate, termMonths);
      if (!dueDate || dueDate < startDate) {
        return res.status(400).json({ error: 'invalid_due_date' });
      }
      const expectedInterest = computeFdInterest(principal, rate, termMonths);
      const maturityValue = round2(principal + expectedInterest);
      const customerName = String(body.customerName || '').trim()
        || client.fullName || client.companyName || client.name || '';
      const codes = deriveCodesFromAccountNumber(accountNumber);
      let registerId = String(body.id || body.accountId || '').trim();
      if (!registerId) registerId = await nextRegisterId();
      else if (!/^FD-\d+$/i.test(registerId) && !body.id) {
        // allow custom but prefer FD-### when blank
        registerId = await nextRegisterId();
      }
      const doc = {
        id: registerId,
        accountNumber,
        customerName,
        principal: round2(principal),
        rate,
        termMonths,
        startDate,
        dueDate,
        expectedInterest,
        maturityValue,
        amountPaid: 0,
        liability: maturityValue,
        status: 'Pending',
        remarks: String(body.remarks || body.notes || '').trim(),
        initiatorName: (req.user && req.user.username) || 'api',
        createdAt: new Date().toISOString(),
        accountTypeCode: codes.accountTypeCode || '',
        payouts: [],
      };
      await saveNew(doc);
      const io = req.app.get('io');
      if (io) io.emit('fixed-deposits:pending:new', doc);
      await logActivity(req, 'fd.create', 'fixed_deposit', doc.id, {
        accountNumber,
        principal: doc.principal,
        rate: doc.rate,
        dueDate: doc.dueDate,
      });
      res.status(201).json(enrichFd(doc));
    } catch (e) {
      res.status(500).json({ error: 'fd_create_failed', details: String(e && e.message || e) });
    }
  });

  app.post('/fixed-deposits/:id/approve', async (req, res) => {
    try {
      const id = req.params.id;
      if (!req.user || !req.user.username) return res.status(401).json({ error: 'unauthorized' });
      if (!canApproveTxn(req.user.role)) return res.status(403).json({ error: 'forbidden' });
      const code = req.body && req.body.approvalCode;
      if (!code) return res.status(400).json({ error: 'approval_code_required' });
      if (!verifyApprovalCode(req.user.username, code)) {
        await logActivity(req, 'approval.code.invalid', 'fixed_deposit', id, {});
        return res.status(401).json({ error: 'approval_code_invalid' });
      }
      const existing = await findById(id);
      if (!existing) return res.status(404).json({ error: 'not found' });
      if (existing.status !== 'Pending') return res.status(400).json({ error: 'not_pending' });

      const approvedAt = new Date().toISOString();
      const asOf = todayKey();
      const due = dateOnly(existing.dueDate);
      let status = 'Active';
      if (due && due < asOf) status = 'Matured';
      else if (due && due === asOf) status = 'Active';

      const updated = await updateById(id, {
        status,
        approvedAt,
        approverName: req.user.username,
        liability: round2(existing.maturityValue || 0),
      });

      // Book placement as memo txn (excluded from savings calcBalanceFrom)
      if (isConnected()) {
        const { PostedTxn } = getModels();
        await PostedTxn.create({
          id: newId('fd_placement'),
          kind: 'fd_placement',
          status: 'Approved',
          initiatorName: existing.initiatorName || 'api',
          initiatedAt: existing.createdAt || approvedAt,
          accountNumber: existing.accountNumber,
          amount: existing.principal,
          approverName: req.user.username,
          approvedAt,
          meta: { fixedDepositId: id, rate: existing.rate, dueDate: existing.dueDate },
        });
      }

      await logActivity(req, 'fd.approve', 'fixed_deposit', id, { status });
      const io = req.app.get('io');
      if (io) io.emit('fixed-deposits:approved', updated);
      res.json(enrichFd(updated));
    } catch (e) {
      res.status(500).json({ error: 'fd_approve_failed', details: String(e && e.message || e) });
    }
  });

  // Update notes / paid-closed date (register columns L & M)
  app.patch('/fixed-deposits/:id', async (req, res) => {
    try {
      const id = req.params.id;
      const existing = await findById(id);
      if (!existing) return res.status(404).json({ error: 'not found' });
      const body = req.body || {};
      const patch = {};
      if (body.remarks != null || body.notes != null) {
        patch.remarks = String(body.remarks != null ? body.remarks : body.notes || '').trim();
      }
      if (body.customerName != null) patch.customerName = String(body.customerName || '').trim();
      if (body.closedAt != null || body.paidClosedDate != null) {
        patch.closedAt = dateOnly(body.closedAt || body.paidClosedDate) || '';
      }
      const updated = await updateById(id, patch);
      await logActivity(req, 'fd.update', 'fixed_deposit', id, patch);
      res.json(enrichFd(updated));
    } catch {
      res.status(500).json({ error: 'fd_update_failed' });
    }
  });

  app.post('/fixed-deposits/:id/reject', async (req, res) => {
    try {
      const id = req.params.id;
      if (!req.user || !req.user.username) return res.status(401).json({ error: 'unauthorized' });
      if (!canApproveTxn(req.user.role)) return res.status(403).json({ error: 'forbidden' });
      const existing = await findById(id);
      if (!existing) return res.status(404).json({ error: 'not found' });
      if (existing.status !== 'Pending') return res.status(400).json({ error: 'not_pending' });
      const updated = await updateById(id, {
        status: 'Rejected',
        liability: 0,
        remarks: [existing.remarks, String((req.body && req.body.remarks) || '').trim()].filter(Boolean).join(' | '),
        approverName: req.user.username,
        approvedAt: new Date().toISOString(),
      });
      await logActivity(req, 'fd.reject', 'fixed_deposit', id, {});
      res.json(enrichFd(updated));
    } catch {
      res.status(500).json({ error: 'fd_reject_failed' });
    }
  });

  // Request payout (partial or full) — maker
  app.post('/fixed-deposits/:id/payout', async (req, res) => {
    try {
      const id = req.params.id;
      const existing = await findById(id);
      if (!existing) return res.status(404).json({ error: 'not found' });
      if (existing.status === 'Pending' || existing.status === 'Rejected' || existing.status === 'Closed') {
        return res.status(400).json({ error: 'not_payable' });
      }
      const enriched = enrichFd(existing);
      const amount = Number((req.body && req.body.amount) || enriched.liability || 0);
      if (!(amount > 0)) return res.status(400).json({ error: 'invalid_amount' });
      if (amount > enriched.liability + 0.001) {
        return res.status(400).json({ error: 'amount_exceeds_liability', liability: enriched.liability });
      }
      const payout = {
        id: newId('FDP'),
        amount: round2(amount),
        status: 'Pending',
        initiatorName: (req.user && req.user.username) || 'api',
        initiatedAt: new Date().toISOString(),
        remarks: String((req.body && req.body.remarks) || '').trim(),
      };
      const payouts = [...(existing.payouts || []), payout];
      const updated = await replaceById(id, { ...existing, payouts });
      await logActivity(req, 'fd.payout.request', 'fixed_deposit', id, { amount: payout.amount, payoutId: payout.id });
      const io = req.app.get('io');
      if (io) io.emit('fixed-deposits:payout:pending', { id, payout });
      res.status(201).json({ fixedDeposit: enrichFd(updated), payout });
    } catch (e) {
      res.status(500).json({ error: 'fd_payout_failed', details: String(e && e.message || e) });
    }
  });

  // Approve payout — checker
  app.post('/fixed-deposits/:id/payout/:payoutId/approve', async (req, res) => {
    try {
      const { id, payoutId } = req.params;
      if (!req.user || !req.user.username) return res.status(401).json({ error: 'unauthorized' });
      if (!canApproveTxn(req.user.role)) return res.status(403).json({ error: 'forbidden' });
      const code = req.body && req.body.approvalCode;
      if (!code) return res.status(400).json({ error: 'approval_code_required' });
      if (!verifyApprovalCode(req.user.username, code)) {
        await logActivity(req, 'approval.code.invalid', 'fixed_deposit_payout', payoutId, {});
        return res.status(401).json({ error: 'approval_code_invalid' });
      }
      const existing = await findById(id);
      if (!existing) return res.status(404).json({ error: 'not found' });
      const payouts = [...(existing.payouts || [])];
      const idx = payouts.findIndex((p) => p.id === payoutId);
      if (idx < 0) return res.status(404).json({ error: 'payout_not_found' });
      if (payouts[idx].status !== 'Pending') return res.status(400).json({ error: 'not_pending' });

      const approvedAt = new Date().toISOString();
      payouts[idx] = {
        ...payouts[idx],
        status: 'Approved',
        approvedAt,
        approverName: req.user.username,
      };
      const amountPaid = round2((Number(existing.amountPaid) || 0) + Number(payouts[idx].amount || 0));
      const maturity = round2(existing.maturityValue || 0);
      const liability = round2(Math.max(0, maturity - amountPaid));
      const status = liability <= 0.009 ? 'Closed' : (existing.status === 'Pending' ? 'Active' : existing.status);
      const patch = {
        ...existing,
        payouts,
        amountPaid,
        liability,
        status: status === 'Closed' ? 'Closed' : (dateOnly(existing.dueDate) < todayKey() ? 'Matured' : 'Active'),
      };
      if (patch.status === 'Closed') {
        patch.closedAt = dateOnly(approvedAt) || todayKey();
        patch.closedBy = req.user.username;
        patch.liability = 0;
      }
      const updated = await replaceById(id, patch);

      if (isConnected()) {
        const { PostedTxn } = getModels();
        await PostedTxn.create({
          id: newId('fd_payout'),
          kind: 'fd_payout',
          status: 'Approved',
          initiatorName: payouts[idx].initiatorName || 'api',
          initiatedAt: payouts[idx].initiatedAt || approvedAt,
          accountNumber: existing.accountNumber,
          amount: payouts[idx].amount,
          approverName: req.user.username,
          approvedAt,
          meta: { fixedDepositId: id, payoutId },
        });
      }

      await logActivity(req, 'fd.payout.approve', 'fixed_deposit', id, { payoutId, amount: payouts[idx].amount });
      res.json(enrichFd(updated));
    } catch (e) {
      res.status(500).json({ error: 'fd_payout_approve_failed', details: String(e && e.message || e) });
    }
  });

  app.post('/fixed-deposits/:id/payout/:payoutId/reject', async (req, res) => {
    try {
      const { id, payoutId } = req.params;
      if (!req.user || !req.user.username) return res.status(401).json({ error: 'unauthorized' });
      if (!canApproveTxn(req.user.role)) return res.status(403).json({ error: 'forbidden' });
      const existing = await findById(id);
      if (!existing) return res.status(404).json({ error: 'not found' });
      const payouts = [...(existing.payouts || [])];
      const idx = payouts.findIndex((p) => p.id === payoutId);
      if (idx < 0) return res.status(404).json({ error: 'payout_not_found' });
      if (payouts[idx].status !== 'Pending') return res.status(400).json({ error: 'not_pending' });
      payouts[idx] = { ...payouts[idx], status: 'Rejected', approverName: req.user.username, approvedAt: new Date().toISOString() };
      const updated = await replaceById(id, { ...existing, payouts });
      await logActivity(req, 'fd.payout.reject', 'fixed_deposit', id, { payoutId });
      res.json(enrichFd(updated));
    } catch {
      res.status(500).json({ error: 'fd_payout_reject_failed' });
    }
  });

  // Expose file-store refresh helper for dual-path environments
  return {
    getFixedDeposits: () => fixedDeposits,
    setFixedDeposits: (list) => { fixedDeposits = list; },
    enrichFd,
    buildPortfolioSummary,
    computeFdInterest,
  };
}

module.exports = {
  registerFdRoutes,
  enrichFd,
  buildPortfolioSummary,
  computeFdInterest,
  addMonths,
  dateOnly,
  round2,
};
