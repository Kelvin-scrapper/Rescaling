import React from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './lib/auth';
import { PageProvider } from './lib/pageContext';
import Login from './pages/Login';
import Overview from './pages/Overview';
import Shifts from './pages/Shifts';
import Performance from './pages/Performance';
import Operators from './pages/Operators';
import OperatorDetail from './pages/OperatorDetail';
import Users from './pages/Users';
import Devices from './pages/Devices';
import Cameras from './pages/Cameras';
import Logs from './pages/Logs';

// Admin-only pages: others are sent back to the overview.
function AdminOnly({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  return user?.role === 'Admin' ? <>{children}</> : <Navigate to="/" replace />;
}
import Layout from './components/Layout';

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, isInitializing } = useAuth();
  const location = useLocation();

  if (isInitializing) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-page">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-line border-t-accent" />
      </div>
    );
  }
  if (!user) {
    // Remember where they were headed so signing in returns them there.
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }
  return <PageProvider>{children}</PageProvider>;
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route
            path="/"
            element={
              <ProtectedRoute>
                <Layout />
              </ProtectedRoute>
            }
          >
            <Route index element={<Overview />} />
            <Route path="operators" element={<Operators />} />
            <Route path="operators/:id" element={<OperatorDetail />} />
            <Route path="cameras" element={<Cameras />} />
            <Route path="devices" element={<Devices />} />
            <Route path="devices/:serial" element={<Devices />} />
            <Route path="shifts" element={<Shifts />} />
            <Route path="performance" element={<Performance />} />
            <Route path="users" element={<AdminOnly><Users /></AdminOnly>} />
            <Route path="users/logs" element={<AdminOnly><Logs /></AdminOnly>} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}
