import React, { useState } from 'react'
import DashboardLayout from '../../components/layouts/DashboardLayout'
import axiosInstance from '../../utils/axiosInstance';
import { API_PATHS } from '../../utils/apiPaths';
import { useEffect } from 'react';
import toast from 'react-hot-toast';
import { LuFileSpreadsheet, LuUpload, LuDownload, LuUserPlus, LuMessageCircle, LuX } from 'react-icons/lu';
import { useSearchParams } from 'react-router-dom';
import UserCard from '../../components/Cards/UserCard';
import { useContext } from 'react';
import { UserContext } from '../../context/userContext';
import Modal from '../../components/layouts/Modal';
import AddUserModal from '../../components/AddUserModal';
import SendWhatsAppModal from '../../components/SendWhatsAppModal';
import ResetPasswordModal from '../../components/ResetPasswordModal';
import DeleteAlert from '../../customcomponent/DeleteAlert';

const ManageUsers = () => {
  const { user, updatedUser } = useContext(UserContext);
  // ?department=<id>&label=<name> from a department's member count: just that department's people.
  const [searchParams, setSearchParams] = useSearchParams();
  const department = searchParams.get('department') || '';
  const [allUsers, setAllUsers] = useState([]);
  // Admin only: who has linked their own WhatsApp (null while unknown or when the server has no gateway).
  const [wa, setWa] = useState(null);
  // Admin only: who has connected their own mailbox, { [userId]: 'connected' | 'broken' } (null while unknown).
  const [mail, setMail] = useState(null);
  const [openSend, setOpenSend] = useState(false);
  const [openAdd, setOpenAdd] = useState(false);
  const [resetFor, setResetFor] = useState(null);
  const [openImport, setOpenImport] = useState(false);
  const [csvFile, setCsvFile] = useState(null);
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState(null);
  const [pendingDeactivate, setPendingDeactivate] = useState(null);
  const [showInactive, setShowInactive] = useState(false);

  const getAllUsers = async () => {
    try {
      const response = await axiosInstance.get(API_PATHS.USERS.GET_ALL_USERS, { params: { includeInactive: true } });
      setAllUsers(response.data || [])

    } catch (error) {
      console.error("Error fetching users:", error)

    }
  }

  // download task report
  const handleDownloadReport = async () => {
    try {
      const response = await axiosInstance.get(API_PATHS.REPORTS.EXPORT_USERS, {
        responseType: 'blob',
      });

      // create a URL for the blob
      const url = window.URL.createObjectURL(new Blob([response.data]));
      const link = document.createElement("a");

      link.href = url;
      link.setAttribute('download', 'users_report.xlsx');
      document.body.appendChild(link);
      link.click();

      // clean up
      link.parentNode.removeChild(link);
      window.URL.revokeObjectURL(url);
    } catch (error) {
      console.error("Error downloading task details:", error);
      toast.error("Could not build the report. Try again in a moment.");
    }
  };

  const setActive = async (member, active) => {
    try {
      const { data } = await axiosInstance.put(API_PATHS.USERS.SET_ACTIVE(member._id), { active });
      toast.success(data.message);
      setPendingDeactivate(null);
      getAllUsers();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not change this account. Try again.');
    }
  };

  // Superadmin only. Making someone an admin also takes them out of their departments, so both ways ask first.
  const changeRole = async (member, role) => {
    const warning = role === 'admin' ? `Make ${member.name} an admin? They will see and manage everything and leave their departments.`
      : member.role === 'admin' ? `Remove ${member.name} as an admin?` : null;
    if (warning && !window.confirm(warning)) return;
    try {
      const { data } = await axiosInstance.put(API_PATHS.USERS.SET_ROLE(member._id), { role });
      toast.success(data.message);
      getAllUsers();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not change this role. Try again.');
    }
  };

  // Reactivating is harmless, so only deactivating asks first.
  const toggleActive = (member) => member.active === false ? setActive(member, true) : setPendingDeactivate(member);

  const inactiveCount = allUsers.filter((u) => u.active === false).length;
  const inDepartment = (u) => !department || (u.memberships || []).some((m) => String(m.department?._id || m.department) === department);
  const shownUsers = (showInactive ? allUsers : allUsers.filter((u) => u.active !== false)).filter(inDepartment);

  const closeImport = () => {
    setOpenImport(false);
    setCsvFile(null);
    setResult(null);
  };

  const handleImport = async () => {
    if (!csvFile) return toast.error("Choose a CSV file first.");

    const formData = new FormData();
    formData.append("file", csvFile);

    setImporting(true);
    setResult(null);
    try {
      const response = await axiosInstance.post(API_PATHS.USERS.IMPORT_MEMBERS, formData, {
        headers: { "Content-Type": "multipart/form-data" },
        // Hashing every row takes far longer than the 10s default on the instance.
        timeout: 120000,
      });

      setResult(response.data);
      toast.success(response.data.message);
      getAllUsers();
    } catch (error) {
      const data = error.response?.data;
      if (data?.errors) setResult(data);
      toast.error(data?.message || "The import did not run. Check the file and try again.");
    } finally {
      setImporting(false);
    }
  };


  useEffect(() => {
    getAllUsers();

    return () => { }
  }, [])

  useEffect(() => {
    if (user?.role !== 'admin') return;
    axiosInstance.get(API_PATHS.WHATSAPP.ACCOUNTS)
      .then(({ data }) => setWa({
        enabled: data.enabled,
        users: data.users,
        linked: Object.fromEntries(data.users.filter((u) => u.linkedAs).map((u) => [u._id, u.linkedAs])),
      }))
      .catch(() => setWa(null));
    axiosInstance.get(API_PATHS.EMAIL.ACCOUNTS)
      .then(({ data }) => setMail(Object.fromEntries(data.users.map((u) => [u._id, u.mailbox]))))
      .catch(() => setMail(null));
  }, [user?.role])




  return (
    <DashboardLayout activeMenu={user?.role === 'head' ? 'My Department' : 'Team Members'}>
      <div className='py-6'>
        <div className='flex flex-wrap items-center justify-between gap-4'>
          <h2 className='font-display text-2xl text-beam'>
            {user?.role === 'head' ? 'My department' : 'Team members'}
          </h2>

          {/* Both the users export and the member import are org-wide, admin-only endpoints. */}
          {user?.role === 'admin' && (
            <div className='flex flex-wrap items-center gap-2'>
              <button className='btn btn-sm btn-primary' onClick={() => setOpenAdd(true)}>
                <LuUserPlus /> Add user
              </button>

              <button className='btn btn-sm' onClick={() => setOpenImport(true)}>
                <LuUpload /> Import CSV
              </button>

              <button className='btn btn-sm' onClick={handleDownloadReport}>
                <LuFileSpreadsheet /> Download report
              </button>

              {wa?.enabled && (
                <button className='btn btn-sm' onClick={() => setOpenSend(true)}>
                  <LuMessageCircle /> Send WhatsApp
                </button>
              )}
            </div>
          )}
        </div>

        {department && (
          <p className='chip chip-signal mt-4'>
            Showing members of {searchParams.get('label') || 'one department'}
            <button type='button' className='ml-2 cursor-pointer' aria-label='Show everyone' onClick={() => setSearchParams({})}><LuX /></button>
          </p>
        )}

        {inactiveCount > 0 && (
          <label className='inline-flex items-center gap-2 mt-4 text-sm text-mist cursor-pointer'>
            <input type='checkbox' checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
            Show deactivated ({inactiveCount})
          </label>
        )}

        {shownUsers.length > 0 ? (
          <div className='grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 mt-5'>
            {shownUsers.map((member) => (
              <UserCard key={member._id} userInfo={member} whatsapp={wa?.enabled ? wa.linked[member._id] || null : undefined} email={mail ? mail[member._id] || null : undefined} onToggleActive={user?.role === 'admin' ? toggleActive : undefined}
                onResetPassword={user?.role === 'admin' ? setResetFor : undefined}
                onRoleChange={user?.superadmin ? changeRole : undefined}
                onPhotoChange={user?.role === 'admin' ? (profileImageUrl) => {
                  setAllUsers((list) => list.map((u) => (u._id === member._id ? { ...u, profileImageUrl } : u)));
                  if (member._id === user._id) updatedUser({ ...user, profileImageUrl });
                } : undefined} />
            ))}
          </div>
        ) : (
          <div className='panel p-12 mt-5 text-center'>
            <p className='text-beam'>No one here yet.</p>
            <p className='text-sm text-mist mt-1'>
              {user?.role === 'admin'
                ? 'Add people one at a time, or import a CSV to add your team in one go.'
                : 'Members assigned to your department will appear here.'}
            </p>
          </div>
        )}
      </div>

      <Modal isOpen={!!pendingDeactivate} onClose={() => setPendingDeactivate(null)} title={`Deactivate ${pendingDeactivate?.name ?? ''}?`}>
        <DeleteAlert
          label='Deactivate'
          content="They are signed out everywhere, cannot sign in, get no alerts and no longer appear when assigning work. Their tasks, leads and history stay as they are, and you can reactivate them at any time."
          onDelete={() => setActive(pendingDeactivate, false)}
        />
      </Modal>

      <AddUserModal isOpen={openAdd} onClose={() => setOpenAdd(false)} onCreated={getAllUsers} />
      <ResetPasswordModal person={resetFor} onClose={() => setResetFor(null)} />
      {wa?.enabled && <SendWhatsAppModal isOpen={openSend} onClose={() => setOpenSend(false)} people={wa.users} />}

      <Modal isOpen={openImport} onClose={closeImport} title="Import members from a CSV">
        <div className='space-y-5'>
          <p className='text-sm text-mist leading-relaxed'>
            The file needs the columns <b className='text-beam'>name</b>,{' '}
            <b className='text-beam'>email</b> and <b className='text-beam'>password</b> (at least
            6 characters), plus an optional <b className='text-beam'>department</b> holding an
            existing department name. Everyone is added as a member, emails that already exist are
            skipped, and up to 200 rows go through at a time.
          </p>

          <a
            href='/sample-members.csv'
            download
            className='inline-flex items-center gap-2 text-sm text-ice hover:text-signal underline underline-offset-4 transition-colors'
          >
            <LuDownload /> Download a sample CSV
          </a>

          <input
            type='file'
            accept='.csv,text/csv'
            onChange={(e) => { setCsvFile(e.target.files?.[0] || null); setResult(null); }}
            className='field cursor-pointer file:mr-3 file:rounded-md file:border-0 file:bg-white/10 file:px-3 file:py-1.5 file:text-sm file:text-beam file:cursor-pointer'
          />

          {result && (
            <div className='panel-sunken rounded-lg p-3.5 text-sm'>
              <div className='flex flex-wrap gap-2'>
                <span className='chip chip-done'>{result.created || 0} created</span>
                <span className='chip chip-mist'>{result.skipped || 0} already existed</span>
                <span className='chip chip-alert'>
                  {result.failed ?? result.errors?.length ?? 0} failed
                </span>
              </div>

              {result.errors?.length > 0 && (
                <ul className='mt-3 max-h-40 overflow-y-auto space-y-1 text-xs text-alert'>
                  {result.errors.map((err, i) => (
                    <li key={i}>{err.line ? `Line ${err.line}: ` : ''}{err.message}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className='flex justify-end gap-3 pt-2'>
            <button className='btn' onClick={closeImport}>Close</button>
            <button className='btn btn-primary' onClick={handleImport} disabled={importing}>
              {importing ? 'Importing' : 'Import members'}
            </button>
          </div>
        </div>
      </Modal>
    </DashboardLayout>
  )
}

export default ManageUsers
