import './App.css';
import { useEffect, useState } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import Layout from './components/Layout';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import ClientsList from './pages/ClientsList';
import ClientProfile from './pages/ClientProfile';
import Deposit from './pages/Deposit';
import Withdraw from './pages/Withdraw';
import Loans from './pages/Loans';
import Reports from './pages/Reports';
import Statements from './pages/Statements';
import LoanApprovals from './pages/LoanApprovals';
import LoanRecords from './pages/LoanRecords';
import LoanRepayments from './pages/LoanRepayments';
import LoanRepay from './pages/LoanRepay';
import TxnApprovals from './pages/TxnApprovals';
import TxnRecords from './pages/TxnRecords';
import LoanRepayApprovals from './pages/LoanRepayApprovals';
import Users from './pages/Users';
import SuperBin from './pages/SuperBin';
import Config from './pages/Config';
import Activity from './pages/Activity';
import ServerLogs from './pages/ServerLogs';
import MediaUpload from './pages/MediaUpload';
import MyAccount from './pages/MyAccount';
import LoanStatements from './pages/LoanStatements';
import LoanDetails from './pages/LoanDetails';
import Assets from './pages/Assets';
import Promotions from './pages/Promotions';
import Notifications from './pages/Notifications';
import Docs from './pages/Docs';
import SummarySheet from './pages/SummarySheet';
import Expenses from './pages/Expenses';
import FixedDeposits from './pages/FixedDeposits';
import Compliance from './pages/Compliance';
import { getMe } from './api';
import { getCurrentUserName, getUserByUsername, saveUser, setCurrentUserName } from './state/ops';

export default function App() {
  const RequireAuth = ({ children }) => {
    const loc = useLocation();
    const [, setSessionRefresh] = useState(0);
    let token = '';
    try { if (typeof window !== 'undefined' && window.localStorage) token = window.localStorage.getItem('smbank_token') || ''; } catch {}
    const user = getCurrentUserName();
    useEffect(() => {
      let cancelled = false;
      if (!token || !user) return undefined;
      (async () => {
        try {
          const me = await getMe();
          if (cancelled || !me || !me.username) return;
          const existing = getUserByUsername(me.username);
          saveUser({
            ...(existing || {}),
            ...me,
            username: me.username,
            permsAdd: Array.isArray(me.permsAdd) ? me.permsAdd : [],
            permsRemove: Array.isArray(me.permsRemove) ? me.permsRemove : [],
          });
          setSessionRefresh(v => v + 1);
        } catch (e) {
          if (cancelled) return;
          if (e && e.status === 401) {
            setCurrentUserName('');
            try {
              if (typeof window !== 'undefined' && window.localStorage) {
                window.localStorage.removeItem('smbank_token');
              }
            } catch {}
            setSessionRefresh(v => v + 1);
          }
        }
      })();
      return () => { cancelled = true; };
    }, [token, user]);
    if (!token || !user) return <Navigate to="/login" replace state={{ from: loc }} />;
    return children;
  };
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/" element={<RequireAuth><Layout /></RequireAuth>}>
        <Route index element={<Navigate to="dashboard" replace />} />
        <Route path="dashboard" element={<Dashboard />} />
        <Route path="my-account" element={<MyAccount />} />
        <Route path="clients" element={<ClientsList />} />
        <Route path="clients/new" element={<ClientProfile />} />
        <Route path="clients/:accountNumber" element={<ClientProfile />} />
        <Route path="transactions/deposit" element={<Deposit />} />
        <Route path="transactions/withdraw" element={<Withdraw />} />
        <Route path="transactions/approvals" element={<TxnApprovals />} />
        <Route path="transactions/records" element={<TxnRecords />} />
        <Route path="statements" element={<Statements />} />
        <Route path="loans" element={<Loans />} />
        <Route path="loans/approvals" element={<LoanApprovals />} />
        <Route path="loans/records" element={<LoanRecords />} />
        <Route path="loans/:id" element={<LoanDetails />} />
        <Route path="loans/repayments" element={<LoanRepayments />} />
        <Route path="loans/repay" element={<LoanRepay />} />
        <Route path="loans/repay/approvals" element={<LoanRepayApprovals />} />
        <Route path="loans/statements" element={<LoanStatements />} />
        <Route path="summary" element={<SummarySheet />} />
        <Route path="expenses" element={<Expenses />} />
        <Route path="fixed-deposits" element={<FixedDeposits />} />
        <Route path="compliance" element={<Navigate to="/credit/risk" replace />} />
        <Route path="credit/risk" element={<Compliance defaultTab="credit" />} />
        <Route path="credit/accounting" element={<Compliance defaultTab="accounting" />} />
        <Route path="treasury/liquidity" element={<Compliance defaultTab="liquidity" />} />
        <Route path="operations/collections" element={<Compliance defaultTab="field" />} />
        <Route path="reports" element={<Reports />} />
        <Route path="users" element={<Users />} />
        <Route path="activity" element={<Activity />} />
        <Route path="media" element={<MediaUpload />} />
        <Route path="promotions" element={<Promotions />} />
        <Route path="notifications" element={<Notifications />} />
        <Route path="server-logs" element={<ServerLogs />} />
        <Route path="super-bin" element={<SuperBin />} />
        <Route path="config" element={<Config />} />
        <Route path="assets" element={<Assets />} />
        <Route path="docs" element={<Docs />} />
      </Route>
    </Routes>
  );
}
