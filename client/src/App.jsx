import React, { lazy, Suspense, useContext } from 'react';
import { BrowserRouter as Router, Routes, Route, Outlet, Navigate } from 'react-router-dom';
import PrivateRoute, { PageLoader } from './routes/PrivateRoute';
import UserProvider, { UserContext } from './context/userContext';
import { homeFor } from './utils/roles';
import NotificationProvider from './context/notificationContext';
import { Toaster } from 'react-hot-toast';

// One chunk per page: the login screen no longer ships charts and admin screens.
// The 3D network behind every screen. One instance, so it carries on across page changes; loaded after the page.
const Backdrop = lazy(() => import('./three/Backdrop'));
const Login = lazy(() => import('./pages/Auth/Login'));
const SignUp = lazy(() => import('./pages/Auth/SignUp'));
const DashBoard = lazy(() => import('./pages/Admin/Dashboard'));
const ManageTasks = lazy(() => import('./pages/Admin/ManageTasks'));
const CreateTask = lazy(() => import('./pages/Admin/CreateTask'));
const ManageUsers = lazy(() => import('./pages/Admin/ManageUsers'));
const ManageDepartments = lazy(() => import('./pages/Admin/ManageDepartments'));
const ManageResources = lazy(() => import('./pages/Admin/ManageResources'));
const Settings = lazy(() => import('./pages/Admin/Settings'));
const Bookings = lazy(() => import('./pages/Bookings'));
const Expenses = lazy(() => import('./pages/Expenses'));
const UserDashboard = lazy(() => import('./pages/User/UserDashboard'));
const MyTasks = lazy(() => import('./pages/User/MyTasks'));
const ViewTaskDetails = lazy(() => import('./pages/User/ViewTaskDetails'));
const CalendarView = lazy(() => import('./pages/CalendarView'));
const MyWork = lazy(() => import('./pages/MyWork'));
const Board = lazy(() => import('./pages/Board'));
const Reports = lazy(() => import('./pages/Reports'));
const Projects = lazy(() => import('./pages/Projects/Projects'));
const ProjectDetail = lazy(() => import('./pages/Projects/ProjectDetail'));
const Leads = lazy(() => import('./pages/Sales/Leads'));
const LeadDetail = lazy(() => import('./pages/Sales/LeadDetail'));
const SalesDashboard = lazy(() => import('./pages/Sales/SalesDashboard'));
const Processes = lazy(() => import('./pages/Processes/Processes'));
const ProcessDesigner = lazy(() => import('./pages/Processes/ProcessDesigner'));
const ProcessRun = lazy(() => import('./pages/Processes/ProcessRun'));
const Analytics = lazy(() => import('./pages/Analytics'));
const Profile = lazy(() => import('./pages/Profile'));
const TeamPerformance = lazy(() => import('./pages/Admin/TeamPerformance'));
const SecurityLog = lazy(() => import('./pages/Admin/SecurityLog'));
const Showroom = lazy(() => import('./editions/jewellery/Showroom'));
const JewelCustomers = lazy(() => import('./editions/jewellery/Customers'));
const Stock = lazy(() => import('./editions/jewellery/Stock'));
const Billing = lazy(() => import('./editions/jewellery/Billing'));
const Workshop = lazy(() => import('./editions/jewellery/Workshop'));
const Schemes = lazy(() => import('./editions/jewellery/Schemes'));
const Buying = lazy(() => import('./editions/jewellery/Buying'));
const ShopReports = lazy(() => import('./editions/jewellery/Reports'));
const Assistant = lazy(() => import('./editions/jewellery/Assistant'));

/** Decoration only: if it cannot load, the app carries on without it. */
class Quietly extends React.Component {
  state = { broken: false };
  static getDerivedStateFromError() { return { broken: true }; }
  render() { return this.state.broken ? null : this.props.children; }
}

const App = () => {
  return (
    <UserProvider>
      <NotificationProvider>
        <div>
          <Quietly><Suspense fallback={null}><Backdrop /></Suspense></Quietly>
          <Router>
            <Suspense fallback={<PageLoader />}>
              <Routes>
                {/* Public Routes */}
                <Route path="/login" element={<Login />} />
                <Route path="/signup" element={<SignUp />} />

                {/* Admin Routes (Protected) */}
                <Route element={<PrivateRoute allowedRoles={['admin']} />}>
                  <Route path="/admin/dashboard" element={<DashBoard />} />
                  <Route path="/admin/tasks" element={<ManageTasks />} />
                  <Route path="/admin/create-task" element={<CreateTask />} />
                  <Route path="/admin/users" element={<ManageUsers />} />
                  <Route path="/admin/departments" element={<ManageDepartments />} />
                  <Route path="/admin/performance" element={<TeamPerformance />} />
                  <Route path="/admin/security-log" element={<SecurityLog />} />
                  <Route path="/admin/resources" element={<ManageResources />} />
                  <Route path="/admin/settings" element={<Settings />} />
                  <Route path="/processes/design/:id" element={<ProcessDesigner />} />
                  <Route path="/admin/ai-settings" element={<Navigate to="/admin/settings?tab=ai" replace />} />
                </Route>

                {/* Reports: admin = company, head = their department. The API refuses members. */}
                <Route element={<PrivateRoute allowedRoles={['admin', 'head']} />}>
                  <Route path="/reports" element={<Reports />} />
                  <Route path="/processes" element={<Processes />} />
                </Route>

                {/* Head of Department Routes (Protected).
                    Same screens as admin - the API scopes every response to the
                    head's own department. */}
                <Route element={<PrivateRoute allowedRoles={['head']} />}>
                  <Route path="/head/dashboard" element={<DashBoard />} />
                  <Route path="/head/tasks" element={<ManageTasks />} />
                  <Route path="/head/create-task" element={<CreateTask />} />
                  <Route path="/head/users" element={<ManageUsers />} />
                </Route>

                {/* Member Routes (Protected) - "member" is the role the API issues */}
                <Route element={<PrivateRoute allowedRoles={['member']} />}>
                  <Route path="/user/dashboard" element={<UserDashboard />} />
                  <Route path="/user/tasks" element={<MyTasks />} />
                </Route>

                {/* Any signed-in user - the API scopes the data by role.
                    Task details stays open to both: notifications and analytics link here. */}
                <Route element={<PrivateRoute />}>
                  <Route path="/user/task-details/:id" element={<ViewTaskDetails />} />
                  <Route path="/calendar" element={<CalendarView />} />
                  <Route path="/bookings" element={<Bookings />} />
                  <Route path="/expenses" element={<Expenses />} />
                  <Route path="/my-work" element={<MyWork />} />
                  <Route path="/board" element={<Board />} />
                  <Route path="/analytics" element={<Analytics />} />
                  <Route path="/profile" element={<Profile />} />
                  <Route path="/processes/runs/:id" element={<ProcessRun />} />
                </Route>

                {/* Sales and Leads are granted per department (Department.modules).
                    This guard is UX only - requireModule on the API enforces it. */}
                {/* Projects is on unless every one of the user's departments hides it (Department.hidden).
                    Hiding Create Task removes its menu entry and buttons only: the same screen edits existing tasks. */}
                <Route element={<PrivateRoute requiresModule="projects" />}>
                  <Route path="/projects" element={<Projects />} />
                  <Route path="/projects/:id" element={<ProjectDetail />} />
                </Route>
                <Route element={<PrivateRoute requiresModule="sales" />}>
                  <Route path="/sales" element={<SalesDashboard />} />
                </Route>
                <Route element={<PrivateRoute requiresModule="leads" />}>
                  <Route path="/sales/leads" element={<Leads />} />
                  <Route path="/sales/leads/:id" element={<LeadDetail />} />
                </Route>

                {/* The jewellery edition's screens: the server grants the module only on such an installation. */}
                <Route element={<PrivateRoute requiresModule="jewellery" />}>
                  <Route path="/jewellery" element={<Showroom />} />
                  <Route path="/jewellery/billing" element={<Billing />} />
                  <Route path="/jewellery/stock" element={<Stock />} />
                  <Route path="/jewellery/customers" element={<JewelCustomers />} />
                  <Route path="/jewellery/workshop" element={<Workshop />} />
                  <Route path="/jewellery/schemes" element={<Schemes />} />
                  <Route path="/jewellery/buying" element={<Buying />} />
                  <Route path="/jewellery/reports" element={<ShopReports />} />
                  <Route path="/jewellery/assistant" element={<Assistant />} />
                </Route>

                {/* default path */}
                <Route path='/' element={<Root />} />
              </Routes>
            </Suspense>
          </Router>
        </div>
        <Toaster
          position="bottom-right"
          toastOptions={{
            // Toasts are glass panels too, so a confirmation never looks like it
            // came from a different application.
            style: {
              fontSize: '13px',
              background: 'color-mix(in srgb, var(--color-hull) 86%, transparent)',
              color: 'var(--color-beam)',
              border: '1px solid color-mix(in srgb, var(--color-mist) 22%, transparent)',
              backdropFilter: 'blur(20px) saturate(140%)',
              boxShadow: '0 20px 45px -25px rgba(0,0,0,0.95)',
              borderRadius: '12px',
            },
            success: { iconTheme: { primary: '#34d399', secondary: '#070a12' } },
            error: { iconTheme: { primary: '#fb7185', secondary: '#070a12' } },
          }}
        />
      </NotificationProvider>
    </UserProvider>

  );
};

export default App;



const Root = () => {
  const { user, loading } = useContext(UserContext)
  if (loading) return <Outlet />;
  if (!user) {
    return <Navigate to="/login" />
  }

  return <Navigate to={homeFor(user)} />


}
