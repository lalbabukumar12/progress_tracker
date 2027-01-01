import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { API_BASE_URL } from '../config/api';

export default function Admin() {
  const [users, setUsers] = useState([]);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const token = localStorage.getItem('token');

  async function request(path, options = {}) {
    const response = await fetch(API_BASE_URL + '/api/admin' + path, {
      ...options,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (token || '') },
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || 'Request failed');
    return data;
  }

  async function load() {
    setBusy(true);
    try {
      const data = await request('/users?page=' + page);
      setUsers(data.users);
      setPages(data.pages);
      setError('');
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  useEffect(() => { load(); }, [page, token]);

  async function change(id, body) {
    setBusy(true);
    try {
      await request('/users/' + id, { method: 'PATCH', body: JSON.stringify(body) });
      toast.success('User updated');
      await load();
    } catch (err) { toast.error(err.message); }
    finally { setBusy(false); }
  }

  async function remove(user) {
    if (!window.confirm('Permanently delete ' + user.username + ' and their profile data?')) return;
    setBusy(true);
    try {
      await request('/users/' + user._id, { method: 'DELETE' });
      toast.success('User deleted');
      if (users.length === 1 && page > 1) setPage(page - 1);
      else await load();
    } catch (err) { toast.error(err.message); }
    finally { setBusy(false); }
  }

  return (
    <section className="max-w-5xl mx-auto p-6 space-y-5 text-[#2B2438]">
      <h1 className="text-2xl font-bold">Admin · User management</h1>
      {error && <p role="alert">{error} {!token && <Link className="underline" to="/login">Log in</Link>}</p>}
      {!error && users.map(user => (
        <article key={user._id} className="bg-white border border-[#E0D4F7] rounded-xl p-4 space-y-3">
          <div><strong>{user.username}</strong> · {user.email} · {user.isAdmin ? 'Admin' : user.disabled ? 'Disabled' : 'Active'}</div>
          {!user.isAdmin && <>
            <form className="flex flex-wrap gap-2 items-center" onSubmit={e => {
              e.preventDefault();
              const value = new FormData(e.currentTarget).get('dob');
              change(user._id, { dob: value || null });
            }}>
              <label>Date of birth <input className="border rounded p-1" type="date" name="dob" defaultValue={user.dob ? user.dob.slice(0, 10) : ''} key={user.dob || 'empty'} /></label>
              <button disabled={busy} className="bg-[#7C4DFF] text-white px-3 py-1 rounded">Save DOB</button>
            </form>
            <div className="flex gap-3">
              <button disabled={busy} className="border rounded px-3 py-1" onClick={() => change(user._id, { disabled: !user.disabled })}>{user.disabled ? 'Enable' : 'Disable'}</button>
              <button disabled={busy} className="border border-red-500 text-red-700 rounded px-3 py-1" onClick={() => remove(user)}>Delete</button>
            </div>
          </>}
        </article>
      ))}
      {!error && <div className="flex gap-3 items-center">
        <button disabled={busy || page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
        <span>Page {page} of {pages}</span>
        <button disabled={busy || page >= pages} onClick={() => setPage(page + 1)}>Next</button>
      </div>}
    </section>
  );
}
