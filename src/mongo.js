const mongoose = require('mongoose');

// Fail fast when disconnected instead of buffering forever (UI hangs)
try { mongoose.set('bufferCommands', false); } catch {}
try { mongoose.set('bufferTimeoutMS', 0); } catch {}

let connected = false;
let Models = null;
let listenersBound = false;
let connecting = null;
let lastUri = '';

// Prevent Atlas blips from crashing the Node process (PoolClearedOnNetworkError)
if (!process.__smbankMongoGuards) {
  process.__smbankMongoGuards = true;
  process.on('uncaughtException', (err) => {
    const name = String(err && err.name || '');
    const msg = String(err && err.message || '');
    if (name.includes('Mongo') || msg.includes('PoolCleared') || msg.includes('MongoNetwork') || msg.includes('server monitor')) {
      console.error('Mongo transient error (process kept alive):', name || msg);
      connected = false;
      return;
    }
    console.error('uncaughtException:', err);
    process.exit(1);
  });
  process.on('unhandledRejection', (err) => {
    const name = String(err && err.name || '');
    const msg = String(err && err.message || '');
    if (name.includes('Mongo') || msg.includes('PoolCleared') || msg.includes('MongoNetwork') || msg.includes('server monitor')) {
      console.error('Mongo unhandled rejection (ignored):', name || msg);
      connected = false;
      return;
    }
    console.error('unhandledRejection:', err);
  });
}

async function connect(uri) {
  if (!uri) return null;
  lastUri = uri;
  if (!listenersBound) {
    listenersBound = true;
    mongoose.connection.on('connected', () => { connected = true; console.log('mongodb connected'); });
    mongoose.connection.on('disconnected', () => {
      connected = false;
      console.log('mongodb disconnected — will retry');
    });
    mongoose.connection.on('error', (err) => {
      connected = false;
      console.error('mongodb error:', err && err.message ? err.message : err);
    });
    mongoose.connection.on('reconnected', () => { connected = true; console.log('mongodb reconnected'); });
  }
  if (mongoose.connection.readyState === 1 && Models) {
    connected = true;
    return Models;
  }
  if (connecting) {
    await connecting;
    if (Models) return Models;
  }
  connecting = (async () => {
    if (mongoose.connection.readyState !== 1) {
      await mongoose.connect(uri, {
        dbName: 'smbank',
        serverSelectionTimeoutMS: 8000,
        connectTimeoutMS: 8000,
        socketTimeoutMS: 20000,
        maxPoolSize: 10,
        minPoolSize: 0,
        heartbeatFrequencyMS: 10000,
        retryWrites: true,
        retryReads: true,
        bufferCommands: false,
      });
    }
    connected = true;
  })();
  try {
    await connecting;
  } finally {
    connecting = null;
  }

  // Models already registered after first successful connect
  if (Models) {
    connected = true;
    return Models;
  }

  const { Schema, model } = mongoose;
  const Mixed = Schema.Types.Mixed;

  const UserSchema = new Schema({
    username: { type: String, unique: true, index: true },
    passwordHash: String,
    passwordUpdatedAt: { type: Date },
    passwordMustChange: { type: Boolean, default: false },
    passwordHistory: [String],
    role: String,
    enabled: { type: Boolean, default: true },
    // HR fields
    fullName: String,
    email: String,
    phone: String,
    department: String,
    position: String,
    dateEmployed: String,
    contractEndDate: String,
    accountCreatedAt: { type: String },
    employeeNumber: { type: String, unique: true, index: true },
    // Permission overrides
    permsAdd: [String],
    permsRemove: [String],
  }, { timestamps: true });

  const ConfigSchema = new Schema({
    appName: String,
    footerText: String,
    primary: String,
    primaryContrast: String,
    darkMode: Boolean,
    defaultLoanRate: { type: Number, default: 0 },
    serviceFeeRate: { type: Number, default: 0 },
    adminFeeRate: { type: Number, default: 0 },
    commitmentFeeRate: { type: Number, default: 0 },
    withdrawalFeeRate: { type: Number, default: 0 },
    loanOverdueGraceDays: { type: Number, default: 0 },
    loanOverdueDailyPenaltyRate: { type: Number, default: 0 },
    bankCode: { type: String, default: '07' }, // 2 digits
    branches: [{
      code: String, // 3 digits
      name: String,
      active: { type: Boolean, default: true },
    }],
    accountTypes: [{
      code: String, // 2 digits
      name: String,
      supportsIndividual: { type: Boolean, default: true },
      active: { type: Boolean, default: true },
    }],
    companyPhone: { type: String, default: '' },
    companyEmail: { type: String, default: '' },
    smsSenderIds: [String],
    defaultSmsSenderId: { type: String, default: '' },
    emailFromAddresses: [String],
    defaultEmailFrom: { type: String, default: '' },
    lastCustomerSerial: { type: Number, default: 0 }, // global running serial
    expenseGrades: {
      view: [String],
      create: [String],
      approve: [String],
      pay: [String],
    },
    monthlyAccountFees: {
      enabled: { type: Boolean, default: false },
      deductionDay: { type: Number, default: 30 },
      eligibleStatuses: [String],
      allowNegativeBalance: { type: Boolean, default: false },
      smsAlert: { type: Boolean, default: true },
      emailAlert: { type: Boolean, default: false },
      smsTemplate: { type: String, default: 'Dear customer, {appName} deducted {currency}{amount} monthly account fee from account {accountNumber}. New balance: {currency}{balance}. Date: {date}.' },
      emailSubject: { type: String, default: '{appName} Monthly Account Fee Notice' },
      emailTemplate: { type: String, default: 'Hello,\n\nThis is to confirm that {appName} deducted {currency}{amount} as monthly account fee from account {accountNumber} on {date}.\n\nNew balance: {currency}{balance}\nFee destination account: {creditAccount}\n\nThank you.' },
      lastRunDateKey: { type: String, default: '' },
      rules: [{
        accountTypeCode: String,
        enabled: { type: Boolean, default: false },
        amount: { type: Number, default: 0 },
        creditAccountNumber: String,
      }],
    },
    // BoG / MFI controls (additive — safe defaults)
    defaultFdRate: { type: Number, default: 0 },
    withdrawalThresholdAlert: { type: Number, default: 5000 },
    makerCheckerThreshold: { type: Number, default: 10000 },
    liquidityMinimumRatio: { type: Number, default: 0.15 },
    vaultCashBalance: { type: Number, default: 0 },
    liquidBankBalance: { type: Number, default: 0 },
  }, { timestamps: true });

  const SuperBinSchema = new Schema({
    by: String,
    deletedAt: Date,
    kind: String,
    payload: Mixed,
  }, { timestamps: true });

  const ClientSchema = new Schema({
    id: String,
    accountNumber: { type: String, unique: true, index: true },
    fullName: String,
    companyName: String,
    nationalId: String,
    dob: String,
    registrationDate: String,
    phone: String,
    companyPhone: String,
    data: Mixed,
    createdAt: String,
    accountStatus: { type: String, default: 'Active' }, // Active | Inactive | Dormant | NDS
    statusHistory: [{
      status: String,
      by: String,
      at: String,
      remarks: String,
      via: String, // user | system
    }],
    // Account manager assignment
    manager: { type: String, default: '' }, // username
    managerHistory: [{
      action: String, // assign | unassign | reassign
      manager: String,
      by: String,
      at: String,
      remarks: String,
    }],
    lastTxnAt: String,
  }, { timestamps: true });

  const TxnSchema = new Schema({
    id: { type: String, index: true },
    kind: String, // deposit | withdraw
    status: String,
    initiatorName: String,
    initiatedAt: String,
    accountNumber: String,
    amount: Number,
    meta: Mixed,
    approvedAt: String,
    approverName: String,
  }, { timestamps: true });

  const LoanSchema = new Schema({
    id: { type: String, index: true },
    accountNumber: String,
    principal: Number,
    rate: Number,
    termMonths: Number,
    totalInterest: { type: Number, default: 0 },
    serviceFee: { type: Number, default: 0 },
    adminFee: { type: Number, default: 0 },
    commitmentFee: { type: Number, default: 0 },
    totalFees: { type: Number, default: 0 },
    totalDue: { type: Number, default: 0 },
    guarantors: Mixed,
    collateral: Mixed,
    attachments: Mixed,
    createdAt: String,
    startDate: String,
    status: String, // Pending | Active
    approvedAt: String,
    approverName: String,
    initiatorName: String,
  }, { timestamps: true });

  const LoanRepaySchema = new Schema({
    id: { type: String, index: true },
    loanId: String,
    accountNumber: String,
    mode: String, // full | partial | writeoff
    amount: Number,
    status: String, // Pending | Approved
    initiatorName: String,
    initiatedAt: String,
    approvedAt: String,
    approverName: String,
  }, { timestamps: true });

  const ExpenseSchema = new Schema({
    id: { type: String, index: true },
    date: String,
    description: String,
    voucherNo: String,
    amount: Number,
    remarks: String,
    status: String, // Pending | Approved | Paid | Rejected
    createdBy: String,
    createdAt: String,
    approvedBy: String,
    approvedAt: String,
    paidBy: String,
    paidAt: String,
    rejectedBy: String,
    rejectedAt: String,
    rejectRemarks: String,
  }, { timestamps: true });

  const AssetSchema = new Schema({
    id: { type: String, index: true },
    name: String,
    category: String,
    serialNumber: { type: String, index: true },
    purchaseDate: String,
    condition: String, // New | Refurbished | Used
    status: String, // Available | In Use | Damaged | Repair | Retired
    assignedTo: String, // username of staff using the asset
    notes: String,
    history: [{
      action: String, // create | update | status | assign | reassign | unassign
      by: String,
      at: String,
      remarks: String,
      fromStatus: String,
      toStatus: String,
      fromAssignee: String,
      toAssignee: String,
    }],
  }, { timestamps: true });

  // TTL on `ts` is managed in logRetention.js (30–90 day auto-expiry)
  const ActivitySchema = new Schema({
    ts: { type: Date },
    actor: String,
    role: String,
    action: String,
    entityType: String,
    entityId: String,
    details: Mixed,
    ip: String,
    ua: String,
    method: String,
    path: String,
  }, { timestamps: true });
  
  const ServerLogSchema = new Schema({
    ts: { type: Date },
    level: String, // info | error
    method: String,
    path: String,
    status: Number,
    durationMs: Number,
    actor: String,
    role: String,
    ip: String,
    ua: String,
    params: Mixed,
    query: Mixed,
    body: Mixed,
    errorMessage: String,
    errorStack: String,
  }, { timestamps: true });
  const NotificationSchema = new Schema({
    id: { type: String, index: true },
    ts: { type: Date, index: true },
    channel: String, // sms | email
    type: String, // welcome | promotion | test | resend
    sender: String,
    receiver: String,
    subject: String,
    message: String,
    status: String, // sent | failed | skipped
    error: String,
    campaignId: String,
    entityType: String, // client | notify
    entityId: String, // accountNumber | clientId | campaign id
    originalId: String,
  }, { timestamps: true });

  // Fixed Deposit product ledger (BoG maturity / liability tracking)
  const FixedDepositSchema = new Schema({
    id: { type: String, index: true },
    accountNumber: { type: String, index: true },
    customerName: String,
    principal: Number,
    rate: Number, // % per annum
    termMonths: Number,
    startDate: String, // YYYY-MM-DD
    dueDate: String, // YYYY-MM-DD
    expectedInterest: { type: Number, default: 0 },
    maturityValue: { type: Number, default: 0 },
    amountPaid: { type: Number, default: 0 },
    liability: { type: Number, default: 0 }, // maturityValue - amountPaid while unclosed
    status: String, // Pending | Active | Matured | Closed | Rejected
    remarks: String,
    initiatorName: String,
    createdAt: String,
    approvedAt: String,
    approverName: String,
    closedAt: String,
    closedBy: String,
    payouts: [{
      id: String,
      amount: Number,
      status: String, // Pending | Approved | Rejected
      initiatorName: String,
      initiatedAt: String,
      approvedAt: String,
      approverName: String,
      remarks: String,
    }],
  }, { timestamps: true });

  // End-of-day teller / vault reconciliation (BoG liquidity)
  const VaultDaySchema = new Schema({
    id: { type: String, index: true },
    dateKey: { type: String, unique: true, index: true }, // YYYY-MM-DD
    openingCash: { type: Number, default: 0 },
    closingCash: { type: Number, default: 0 },
    bankBalance: { type: Number, default: 0 },
    tellerName: String,
    notes: String,
    status: String, // Open | Reconciled
    createdBy: String,
    createdAt: String,
    reconciledBy: String,
    reconciledAt: String,
  }, { timestamps: true });

  Models = {
    User: model('User', UserSchema),
    Config: model('Config', ConfigSchema),
    SuperBin: model('SuperBin', SuperBinSchema),
    Client: model('Client', ClientSchema),
    PendingTxn: model('PendingTxn', TxnSchema),
    PostedTxn: model('PostedTxn', TxnSchema),
    Loan: model('Loan', LoanSchema),
    LoanRepayPending: model('LoanRepayPending', LoanRepaySchema),
    LoanRepayPosted: model('LoanRepayPosted', LoanRepaySchema),
    ActivityLog: model('ActivityLog', ActivitySchema),
    ServerLog: model('ServerLog', ServerLogSchema),
    Asset: model('Asset', AssetSchema),
    Expense: model('Expense', ExpenseSchema),
    Notification: model('Notification', NotificationSchema),
    FixedDeposit: model('FixedDeposit', FixedDepositSchema),
    VaultDay: model('VaultDay', VaultDaySchema),
  };
  try {
    await Models.User.init(); // ensure indexes (unique on employeeNumber, username)
  } catch {}
  return Models;
}

function isConnected() {
  return connected && mongoose.connection.readyState === 1 && !!Models;
}

function getModels() {
  return Models;
}

async function ensureConnected(uri = lastUri || process.env.MONGODB_URI) {
  if (isConnected()) return Models;
  if (!uri) return null;
  try {
    return await connect(uri);
  } catch (e) {
    console.error('mongodb ensureConnected failed:', e && e.message ? e.message : e);
    return null;
  }
}

/** Background reconnect loop — keeps Atlas sessions alive after network blips */
function startReconnectLoop(uri = lastUri || process.env.MONGODB_URI, intervalMs = 20000) {
  if (!uri) return;
  lastUri = uri;
  setInterval(() => {
    if (isConnected() || connecting) return;
    ensureConnected(uri).catch(() => {});
  }, intervalMs);
}

module.exports = { connect, isConnected, getModels, ensureConnected, startReconnectLoop };
