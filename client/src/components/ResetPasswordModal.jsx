import React, { useState } from 'react';
import toast from 'react-hot-toast';
import axiosInstance from '../utils/axiosInstance';
import { API_PATHS } from '../utils/apiPaths';
import Modal from './layouts/Modal';
import Input from '../customcomponent/Input';

/** Admin sets a new password for a head or member. `person` null = closed. */
const ResetPasswordModal = ({ person, onClose }) => {
  const [password, setPassword] = useState('');
  const [saving, setSaving] = useState(false);

  const close = () => { setPassword(''); onClose(); };

  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const { data } = await axiosInstance.put(API_PATHS.USERS.RESET_PASSWORD(person._id), { password });
      toast.success(data.message || 'Password reset');
      close();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not reset the password. Try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal isOpen={Boolean(person)} onClose={close} title={`Reset password for ${person?.name || ''}`}>
      <form onSubmit={submit} autoComplete="off">
        <p className="text-sm text-mist mb-4">
          They will be signed out everywhere and must log in with the new password. Share it with them.
        </p>
        <Input
          label="New password" type="password" name="new-password" value={password}
          onChange={(e) => setPassword(e.target.value)} required minLength={6} autoComplete="new-password"
          placeholder="At least 6 characters"
        />
        <div className="flex justify-end gap-3 pt-2">
          <button type="button" className="btn" onClick={close}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? 'Resetting' : 'Reset password'}
          </button>
        </div>
      </form>
    </Modal>
  );
};

export default ResetPasswordModal;
