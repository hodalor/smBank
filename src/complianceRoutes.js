/**
 * BoG-oriented compliance / risk / liquidity endpoints.
 * Read-mostly analytics over existing loans, deposits, clients + optional vault days.
 */

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function round4(n) {
  return Math.round((Number(n) || 0) * 10000) / 10000;
}

function dateOnly(value) {
  if (!value) return '';
  const s = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function addMonthsIso(iso, months) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  d.setMonth(d.getMonth() + Number(months || 0));
  return d.toISOString();
}

function daysOverdue(dueIso, asOf = new Date()) {
  if (!dueIso) return 0;
  const dd = new Date(dueIso);
  if (Number.isNaN(dd.getTime())) return 0;
  const ms = asOf.getTime() - dd.getTime();
  return Math.max(0, Math.floor(ms / (24 * 3600 * 1000)));
}

function accountTypeFromNumber(acct) {
  const s = String(acct || '');
  if (/^\d{13}$/.test(s)) return s.slice(5, 7);
  return '';
}

function registerComplianceRoutes(app, deps) {
  const {
    isConnected,
    getModels,
    readJSON,
    writeJSON,
    newId,
    logActivity,
    deriveCodesFromAccountNumber,
    getConfigSnapshot,
    getClientsFile,
    getLoansFile,
    getLoanRepayPostedFile,
    getPostedTxFile,
    calcBalanceFrom,
  } = deps;

  const VAULT_FILE = 'vault_days.json';
  let vaultDays = readJSON(VAULT_FILE, []);

  async function loadLoans() {
    try {
      if (isConnected()) {
        const models = getModels();
        if (!models || !models.Loan) return (getLoansFile() || []).filter((l) => l.status !== 'Rejected');
        return await models.Loan.find({ status: { $ne: 'Rejected' } }).select({
          id: 1, accountNumber: 1, principal: 1, totalDue: 1, totalInterest: 1, totalFees: 1,
          termMonths: 1, status: 1, approvedAt: 1, startDate: 1, createdAt: 1,
        }).lean();
      }
    } catch (e) {
      console.error('loadLoans failed:', e && e.message ? e.message : e);
    }
    return (getLoansFile() || []).filter((l) => l.status !== 'Rejected');
  }

  async function loadRepays() {
    try {
      if (isConnected()) {
        const models = getModels();
        if (!models || !models.LoanRepayPosted) return getLoanRepayPostedFile() || [];
        return await models.LoanRepayPosted.find({}).select({ loanId: 1, accountNumber: 1, amount: 1 }).lean();
      }
    } catch (e) {
      console.error('loadRepays failed:', e && e.message ? e.message : e);
    }
    return getLoanRepayPostedFile() || [];
  }

  async function loadClients() {
    try {
      if (isConnected()) {
        const models = getModels();
        if (!models || !models.Client) return getClientsFile() || [];
        return await models.Client.find({}).select({
          accountNumber: 1, accountStatus: 1, manager: 1, createdAt: 1, registrationDate: 1,
          'data.accountTypeCode': 1, accountTypeCode: 1,
        }).lean();
      }
    } catch (e) {
      console.error('loadClients failed:', e && e.message ? e.message : e);
    }
    return getClientsFile() || [];
  }

  async function loadPosted() {
    try {
      if (isConnected()) {
        const models = getModels();
        if (!models || !models.PostedTxn) return getPostedTxFile() || [];
        return await models.PostedTxn.find({ kind: { $in: ['deposit', 'withdraw'] } })
          .select({ accountNumber: 1, kind: 1, amount: 1 })
          .lean();
      }
    } catch (e) {
      console.error('loadPosted failed:', e && e.message ? e.message : e);
    }
    return getPostedTxFile() || [];
  }

  /** Fast deposit/withdraw totals by account — avoids loading full txn documents when possible */
  async function loadBalancesByAccount() {
    try {
      if (isConnected()) {
        const models = getModels();
        if (models && models.PostedTxn) {
          const rows = await models.PostedTxn.aggregate([
            { $match: { kind: { $in: ['deposit', 'withdraw'] } } },
            {
              $group: {
                _id: '$accountNumber',
                deposits: { $sum: { $cond: [{ $eq: ['$kind', 'deposit'] }, '$amount', 0] } },
                withdrawals: { $sum: { $cond: [{ $eq: ['$kind', 'withdraw'] }, '$amount', 0] } },
              },
            },
          ]);
          const map = new Map();
          (rows || []).forEach((r) => {
            map.set(r._id, Number(r.deposits || 0) - Number(r.withdrawals || 0));
          });
          return map;
        }
      }
    } catch (e) {
      console.error('loadBalancesByAccount failed:', e && e.message ? e.message : e);
    }
    const posted = await loadPosted();
    const map = new Map();
    (posted || []).forEach((t) => {
      const acct = t.accountNumber;
      if (!acct) return;
      const prev = map.get(acct) || 0;
      if (t.kind === 'deposit') map.set(acct, prev + Number(t.amount || 0));
      else if (t.kind === 'withdraw') map.set(acct, prev - Number(t.amount || 0));
    });
    return map;
  }

  function loanDueDate(loan) {
    const start = loan.approvedAt || loan.startDate || loan.createdAt;
    return addMonthsIso(start, loan.termMonths || 0);
  }

  /**
   * PAR > 30 = (Unpaid principal of loans >30d late ÷ Total principal portfolio) × 100
   * Also returns PAR 1–30, collection efficiency, due today, overdue watchlist.
   */
  app.get('/compliance/credit-risk', async (_req, res) => {
    try {
      const [loans, repays] = await Promise.all([loadLoans(), loadRepays()]);
      const repaidByLoan = new Map();
      (repays || []).forEach((r) => {
        const key = String(r.loanId || '');
        repaidByLoan.set(key, (repaidByLoan.get(key) || 0) + Number(r.amount || 0));
      });

      const active = (loans || []).filter((l) => String(l.status || '') === 'Active' || String(l.status || '') === 'Pending');
      // Portfolio for PAR uses Active (disbursed) loans
      const book = (loans || []).filter((l) => String(l.status || '') === 'Active');
      const totalPrincipalPortfolio = round2(book.reduce((s, l) => s + Number(l.principal || 0), 0));

      const now = new Date();
      const asOfKey = todayKey();
      const watchlist = [];
      let unpaidParOver30 = 0;
      let unpaidPar1to30 = 0;
      let dueTodayCount = 0;
      let dueTodayPrincipal = 0;

      book.forEach((l) => {
        const due = loanDueDate(l);
        const overdue = daysOverdue(due, now);
        const totalDue = Number(l.totalDue || 0);
        const repaid = repaidByLoan.get(String(l.id || '')) || 0;
        const outstanding = Math.max(0, totalDue - repaid);
        // Allocate outstanding back to principal proportionally for PAR principal estimate
        const principalShare = totalDue > 0
          ? Math.min(Number(l.principal || 0), round2(outstanding * (Number(l.principal || 0) / totalDue)))
          : Number(l.principal || 0);
        const unpaidPrincipal = outstanding <= 0 ? 0 : principalShare;

        const dueKey = dateOnly(due);
        if (dueKey === asOfKey && outstanding > 0) {
          dueTodayCount += 1;
          dueTodayPrincipal += unpaidPrincipal;
        }

        if (outstanding > 0 && overdue >= 1) {
          if (overdue > 30) unpaidParOver30 += unpaidPrincipal;
          else unpaidPar1to30 += unpaidPrincipal;
          watchlist.push({
            loanId: l.id,
            accountNumber: l.accountNumber,
            principal: round2(l.principal || 0),
            totalDue: round2(totalDue),
            outstanding: round2(outstanding),
            unpaidPrincipal: round2(unpaidPrincipal),
            dueDate: due,
            overdueDays: overdue,
            bucket: overdue > 30 ? 'PAR>30' : 'PAR1-30',
            interestComponent: round2(Number(l.totalInterest || 0)),
            feesComponent: round2(Number(l.totalFees || 0)),
            principalOutstanding: round2(unpaidPrincipal),
            accruedUnearnedInterest: round2(Math.max(0, outstanding - unpaidPrincipal)),
          });
        }
      });

      watchlist.sort((a, b) => b.overdueDays - a.overdueDays);

      const parOver30 = totalPrincipalPortfolio > 0
        ? round4((unpaidParOver30 / totalPrincipalPortfolio) * 100)
        : 0;
      const par1to30 = totalPrincipalPortfolio > 0
        ? round4((unpaidPar1to30 / totalPrincipalPortfolio) * 100)
        : 0;

      // Collection efficiency / repayment rate = repayments ÷ (disbursed principal in book scope) — practical ops metric
      const totalDisbursed = round2(book.reduce((s, l) => s + Number(l.principal || 0), 0));
      const totalRepaid = round2((repays || []).reduce((s, r) => s + Number(r.amount || 0), 0));
      const collectionEfficiency = totalDisbursed > 0
        ? round4((totalRepaid / totalDisbursed) * 100)
        : 0;

      // Accounting separation totals
      const principalOutstandingTotal = round2(book.reduce((s, l) => {
        const totalDue = Number(l.totalDue || 0);
        const repaid = repaidByLoan.get(String(l.id || '')) || 0;
        const outstanding = Math.max(0, totalDue - repaid);
        if (totalDue <= 0) return s;
        return s + Math.min(Number(l.principal || 0), outstanding * (Number(l.principal || 0) / totalDue));
      }, 0));
      const accruedInterestTotal = round2(book.reduce((s, l) => {
        const totalDue = Number(l.totalDue || 0);
        const repaid = repaidByLoan.get(String(l.id || '')) || 0;
        const outstanding = Math.max(0, totalDue - repaid);
        if (totalDue <= 0) return s;
        const prinShare = Math.min(Number(l.principal || 0), outstanding * (Number(l.principal || 0) / totalDue));
        return s + Math.max(0, outstanding - prinShare);
      }, 0));
      const processingFeesBooked = round2(book.reduce((s, l) => s + Number(l.totalFees || 0), 0));
      const interestIncomeBooked = round2(book.reduce((s, l) => s + Number(l.totalInterest || 0), 0));

      res.json({
        asOf: asOfKey,
        formula: {
          parOver30: '(Unpaid Principal of Loans > 30d Late ÷ Total Principal Portfolio) × 100',
          liquidity: '(Cash in Vault + Liquid Bank Balances) ÷ Total Customer Deposits',
        },
        portfolio: {
          activeLoanCount: book.length,
          pendingLoanCount: active.length - book.length,
          totalPrincipalPortfolio,
        },
        par: {
          parOver30Pct: parOver30,
          par1to30Pct: par1to30,
          unpaidPrincipalOver30: round2(unpaidParOver30),
          unpaidPrincipal1to30: round2(unpaidPar1to30),
          bogTargetNote: 'BoG target for PAR > 30 is typically < 5%',
        },
        collection: {
          efficiencyPct: collectionEfficiency,
          totalDisbursed,
          totalRepaid,
        },
        loansDueToday: {
          count: dueTodayCount,
          unpaidPrincipal: round2(dueTodayPrincipal),
        },
        overdueWatchlist: watchlist.slice(0, 200),
        accountingSeparation: {
          principalOutstanding: round2(principalOutstandingTotal),
          accruedUnearnedInterest: round2(accruedInterestTotal),
          processingFeesBooked,
          interestIncomeBooked,
        },
      });
    } catch (e) {
      res.status(500).json({ error: 'credit_risk_failed', details: String(e && e.message || e) });
    }
  });

  app.get('/compliance/liquidity', async (_req, res) => {
    try {
      const cfg = (typeof getConfigSnapshot === 'function' ? getConfigSnapshot() : {}) || {};
      const [clients, balances] = await Promise.all([loadClients(), loadBalancesByAccount()]);

      let totalDepositsLiability = 0;
      let savingsLiability = 0;
      let susuLiability = 0;
      let otherLiability = 0;
      const typeTotals = {};

      (clients || []).forEach((c) => {
        const acct = c.accountNumber;
        const bal = Math.max(0, balances.get(acct) || 0);
        totalDepositsLiability += bal;
        const code = String(
          (c.data && c.data.accountTypeCode) ||
          c.accountTypeCode ||
          accountTypeFromNumber(acct) ||
          ''
        ).trim();
        typeTotals[code || 'unknown'] = round2((typeTotals[code || 'unknown'] || 0) + bal);
        if (code === '10') savingsLiability += bal;
        else if (code === '13') susuLiability += bal;
        else otherLiability += bal;
      });

      totalDepositsLiability = round2(totalDepositsLiability);
      savingsLiability = round2(savingsLiability);
      susuLiability = round2(susuLiability);
      otherLiability = round2(otherLiability);

      let vaultCash = Number(cfg.vaultCashBalance || 0);
      let bankBal = Number(cfg.liquidBankBalance || 0);
      const today = todayKey();
      const todayVault = (isConnected()
        ? null
        : vaultDays.find((v) => v.dateKey === today)) || null;

      if (isConnected()) {
        try {
          const models = getModels();
          if (models && models.VaultDay) {
            const doc = await models.VaultDay.findOne({ dateKey: today }).lean();
            if (doc) {
              vaultCash = Number(doc.closingCash != null ? doc.closingCash : doc.openingCash) || vaultCash;
              bankBal = Number(doc.bankBalance != null ? doc.bankBalance : bankBal) || bankBal;
            }
          }
        } catch {}
      } else if (todayVault) {
        vaultCash = Number(todayVault.closingCash != null ? todayVault.closingCash : todayVault.openingCash) || vaultCash;
        bankBal = Number(todayVault.bankBalance != null ? todayVault.bankBalance : bankBal) || bankBal;
      }

      const liquidAssets = round2(vaultCash + bankBal);
      const liquidityRatio = totalDepositsLiability > 0
        ? round4(liquidAssets / totalDepositsLiability)
        : 0;
      const liquidityPct = round4(liquidityRatio * 100);
      const minimum = Number(cfg.liquidityMinimumRatio || 0.15);

      res.json({
        asOf: today,
        formula: '(Cash in Vault + Liquid Bank Balances) ÷ Total Customer Deposits',
        vaultCash: round2(vaultCash),
        liquidBankBalance: round2(bankBal),
        liquidAssets,
        totalCustomerDeposits: totalDepositsLiability,
        savingsLiability,
        susuLiability,
        otherDepositLiability: otherLiability,
        depositsByAccountType: typeTotals,
        liquidityRatio,
        liquidityPct,
        minimumRatio: minimum,
        minimumPct: round4(minimum * 100),
        meetsMinimum: liquidityRatio >= minimum,
      });
    } catch (e) {
      res.status(500).json({ error: 'liquidity_failed', details: String(e && e.message || e) });
    }
  });

  app.get('/compliance/customers', async (req, res) => {
    try {
      const from = dateOnly(req.query.from);
      const to = dateOnly(req.query.to) || todayKey();
      const clients = await loadClients();
      const total = clients.length;
      const active = clients.filter((c) => String(c.accountStatus || 'Active') === 'Active').length;
      const inactive = clients.filter((c) => {
        const s = String(c.accountStatus || 'Active');
        return s !== 'Active';
      }).length;
      const isNew = (c) => {
        const stamp = dateOnly(c.createdAt || c.registrationDate || c.dateRegistered || '');
        if (!stamp) return false;
        if (from && stamp < from) return false;
        if (to && stamp > to) return false;
        return true;
      };
      const newCount = clients.filter(isNew).length;
      const byType = {};
      clients.forEach((c) => {
        const code = String(
          (c.data && c.data.accountTypeCode) ||
          c.accountTypeCode ||
          accountTypeFromNumber(c.accountNumber) ||
          'unknown'
        ).trim();
        if (!byType[code]) byType[code] = { total: 0, active: 0, new: 0 };
        byType[code].total += 1;
        if (String(c.accountStatus || 'Active') === 'Active') byType[code].active += 1;
        if (isNew(c)) byType[code].new += 1;
      });
      res.json({
        total,
        active,
        inactive,
        new: newCount,
        period: { from: from || null, to },
        byAccountType: byType,
      });
    } catch (e) {
      res.status(500).json({ error: 'customers_failed' });
    }
  });

  app.get('/compliance/field-officers', async (_req, res) => {
    try {
      const [clients, posted] = await Promise.all([loadClients(), loadPosted()]);
      const byManager = {};
      (clients || []).forEach((c) => {
        const mgr = String(c.manager || '').trim() || '(Unassigned)';
        if (!byManager[mgr]) {
          byManager[mgr] = {
            manager: mgr,
            clients: 0,
            activeClients: 0,
            deposits: 0,
            withdrawals: 0,
            netCollections: 0,
          };
        }
        byManager[mgr].clients += 1;
        if (String(c.accountStatus || 'Active') === 'Active') byManager[mgr].activeClients += 1;
      });
      const mgrOf = new Map((clients || []).map((c) => [c.accountNumber, String(c.manager || '').trim() || '(Unassigned)']));
      (posted || []).forEach((t) => {
        const mgr = mgrOf.get(t.accountNumber) || '(Unassigned)';
        if (!byManager[mgr]) {
          byManager[mgr] = {
            manager: mgr,
            clients: 0,
            activeClients: 0,
            deposits: 0,
            withdrawals: 0,
            netCollections: 0,
          };
        }
        const amt = Number(t.amount || 0);
        if (t.kind === 'deposit') byManager[mgr].deposits += amt;
        if (t.kind === 'withdraw') byManager[mgr].withdrawals += amt;
      });
      const leaderboard = Object.values(byManager).map((row) => ({
        ...row,
        deposits: round2(row.deposits),
        withdrawals: round2(row.withdrawals),
        netCollections: round2(row.deposits - row.withdrawals),
      })).sort((a, b) => b.netCollections - a.netCollections);
      res.json({ leaderboard });
    } catch (e) {
      res.status(500).json({ error: 'field_officers_failed', details: String(e && e.message || e) });
    }
  });

  // Vault / EOD reconciliation
  app.get('/compliance/vault', async (req, res) => {
    try {
      const limit = Math.min(Number(req.query.limit) || 30, 90);
      if (isConnected()) {
        const { VaultDay } = getModels();
        const docs = await VaultDay.find({}).sort({ dateKey: -1 }).limit(limit).lean();
        return res.json(docs);
      }
      res.json(vaultDays.slice().sort((a, b) => String(b.dateKey).localeCompare(String(a.dateKey))).slice(0, limit));
    } catch {
      res.status(500).json({ error: 'vault_list_failed' });
    }
  });

  app.post('/compliance/vault', async (req, res) => {
    try {
      if (!req.user || !req.user.username) return res.status(401).json({ error: 'unauthorized' });
      const body = req.body || {};
      const dateKey = dateOnly(body.dateKey) || todayKey();
      const doc = {
        id: body.id || newId('VAULT'),
        dateKey,
        openingCash: round2(body.openingCash || 0),
        closingCash: round2(body.closingCash != null ? body.closingCash : (body.openingCash || 0)),
        bankBalance: round2(body.bankBalance || 0),
        tellerName: String(body.tellerName || req.user.username),
        notes: String(body.notes || '').trim(),
        status: body.reconcile ? 'Reconciled' : 'Open',
        createdBy: req.user.username,
        createdAt: new Date().toISOString(),
        reconciledBy: body.reconcile ? req.user.username : '',
        reconciledAt: body.reconcile ? new Date().toISOString() : '',
      };

      if (isConnected()) {
        const { VaultDay, Config } = getModels();
        const existing = await VaultDay.findOne({ dateKey }).lean();
        let saved;
        if (existing) {
          saved = await VaultDay.findOneAndUpdate({ dateKey }, { $set: {
            openingCash: doc.openingCash,
            closingCash: doc.closingCash,
            bankBalance: doc.bankBalance,
            tellerName: doc.tellerName,
            notes: doc.notes,
            status: doc.status,
            reconciledBy: doc.reconciledBy,
            reconciledAt: doc.reconciledAt,
          } }, { new: true }).lean();
        } else {
          saved = await VaultDay.create(doc);
          saved = saved.toObject ? saved.toObject() : saved;
        }
        // Mirror into config liquid balances for quick liquidity reads
        try {
          await Config.updateOne({}, {
            $set: {
              vaultCashBalance: doc.closingCash,
              liquidBankBalance: doc.bankBalance,
            },
          }, { upsert: true });
        } catch {}
        await logActivity(req, 'vault.save', 'vault_day', dateKey, { closingCash: doc.closingCash });
        return res.status(201).json(saved);
      }

      const idx = vaultDays.findIndex((v) => v.dateKey === dateKey);
      if (idx >= 0) vaultDays[idx] = { ...vaultDays[idx], ...doc, id: vaultDays[idx].id };
      else vaultDays.unshift(doc);
      writeJSON(VAULT_FILE, vaultDays);
      // Update in-memory config snapshot if available
      if (typeof deps.patchConfig === 'function') {
        deps.patchConfig({ vaultCashBalance: doc.closingCash, liquidBankBalance: doc.bankBalance });
      }
      await logActivity(req, 'vault.save', 'vault_day', dateKey, { closingCash: doc.closingCash });
      res.status(201).json(idx >= 0 ? vaultDays[idx] : doc);
    } catch (e) {
      res.status(500).json({ error: 'vault_save_failed', details: String(e && e.message || e) });
    }
  });

  // Combined BoG ops snapshot
  app.get('/compliance/overview', async (req, res) => {
    try {
      // Compose by calling internal logic via sequential fetches would recurse; inline light summary
      const credit = await new Promise((resolve) => {
        const fakeRes = { json: resolve, status: () => fakeRes };
        // Directly re-run would be heavy; instead return links — caller uses specific endpoints.
        resolve(null);
      });
      void credit;
      void deriveCodesFromAccountNumber;
      void calcBalanceFrom;
      res.json({
        endpoints: {
          creditRisk: '/compliance/credit-risk',
          liquidity: '/compliance/liquidity',
          customers: '/compliance/customers',
          fieldOfficers: '/compliance/field-officers',
          vault: '/compliance/vault',
          fixedDeposits: '/fixed-deposits/summary',
        },
        asOf: todayKey(),
      });
    } catch {
      res.status(500).json({ error: 'overview_failed' });
    }
  });
}

module.exports = { registerComplianceRoutes };
