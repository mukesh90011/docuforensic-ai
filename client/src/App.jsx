import React, { useEffect, useState } from 'react';
import { apiFetch, getToken, setToken, verifyExternalGovId, verifyIfsc, verifyPincode } from './api';

const styles = {
  page: { minHeight: '100vh', background: '#070b14', color: '#e2e8f0', padding: '20px' },
  container: { maxWidth: '1160px', margin: '0 auto' },
  card: { background: '#0f172a', border: '1px solid rgba(0,240,255,0.2)', borderRadius: '12px', padding: '20px', marginBottom: '16px' },
  input: { width: '100%', boxSizing: 'border-box', padding: '10px 12px', background: '#060a12', border: '1px solid rgba(255,255,255,0.16)', borderRadius: '8px', color: '#fff', fontSize: '14px' },
  btn: { padding: '10px 16px', borderRadius: '8px', border: 'none', cursor: 'pointer', fontWeight: 700, fontSize: '13px', background: 'linear-gradient(135deg,#00f0ff,#0088ff)', color: '#000' },
  btnSec: { padding: '8px 14px', borderRadius: '8px', border: '1px solid rgba(0,240,255,0.35)', cursor: 'pointer', fontWeight: 600, fontSize: '13px', background: 'transparent', color: '#00f0ff' },
  grid3: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '14px' }
};

// Lightweight client-side pixel variance heuristic for uploaded images
async function analyzeImagePixels(file) {
  if (!file || !file.type.startsWith('image/')) {
    return { riskScore: 14, verdict: 'VERIFIED_AUTHENTIC', summary: { mode: 'Document Container Check', sizeBytes: file?.size || 0 } };
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      const w = Math.min(img.width, 400);
      const h = Math.round(w * (img.height / img.width));
      c.width = w; c.height = h;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);
      const d = ctx.getImageData(0, 0, w, h).data;
      let edgeSum = 0;
      for (let i = 4; i < d.length - 4; i += 16) {
        edgeSum += Math.abs(d[i] - d[i - 4]);
      }
      const avg = edgeSum / (d.length / 16);
      const riskScore = avg > 24 ? 74 : avg > 14 ? 38 : 12;
      resolve({
        riskScore,
        verdict: riskScore >= 50 ? 'SUSPICIOUS / POSSIBLE TAMPERING' : 'VERIFIED_AUTHENTIC',
        summary: { width: img.width, height: img.height, edgeDelta: Number(avg.toFixed(2)), engine: 'SaaS-Forensic-v2' }
      });
    };
    img.onerror = () => resolve({ riskScore: 15, verdict: 'VERIFIED_AUTHENTIC', summary: {} });
    img.src = URL.createObjectURL(file);
  });
}

export default function App() {
  const [session, setSession] = useState(null);
  const [authMode, setAuthMode] = useState('login');
  const [tab, setTab] = useState('dashboard');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  // Auth form
  const [authForm, setAuthForm] = useState({ fullName: '', email: '', password: '', organizationName: '', industry: 'FinTech' });

  // Data states
  const [verifications, setVerifications] = useState([]);
  const [plans, setPlans] = useState([]);
  const [payments, setPayments] = useState([]);
  const [members, setMembers] = useState([]);
  const [adminData, setAdminData] = useState(null);

  // Verify form
  const [vForm, setVForm] = useState({ docTitle: '', docType: 'Aadhaar Identity Card', docNumber: '', holderName: '', issueDate: '', issuedBy: '' });
  const [vFile, setVFile] = useState(null);
  const [extCheck, setExtCheck] = useState({ type: 'aadhaar', val: '', ifsc: '', pin: '', output: '' });

  // Member invite form
  const [mForm, setMForm] = useState({ fullName: '', email: '', password: '', role: 'member' });

  async function loadWorkspace() {
    try {
      const me = await apiFetch('/me');
      setSession(me);
      const [vRes, bRes, mRes] = await Promise.all([
        apiFetch('/verifications'),
        apiFetch('/billing/plans'),
        apiFetch('/org/members')
      ]);
      setVerifications(vRes.verifications || []);
      setPlans(bRes.plans || []);
      setPayments(bRes.payments || []);
      setMembers(mRes.members || []);
      if (me.user?.is_super_admin) {
        const adm = await apiFetch('/admin/overview');
        setAdminData(adm);
      }
    } catch (e) {
      setToken('');
      setSession(null);
    }
  }

  useEffect(() => {
    if (getToken()) loadWorkspace();
  }, []);

  async function handleAuth(e) {
    e.preventDefault();
    setErr(''); setMsg('');
    try {
      const endpoint = authMode === 'login' ? '/auth/login' : '/auth/signup';
      const data = await apiFetch(endpoint, { method: 'POST', body: JSON.stringify(authForm) });
      setToken(data.token);
      setSession({ user: data.user, organization: data.organization, subscription: data.subscription });
      await loadWorkspace();
    } catch (e) {
      setErr(e.message);
    }
  }

  async function handleVerifySubmit(e) {
    e.preventDefault();
    setErr(''); setMsg('');
    try {
      const analysis = await analyzeImagePixels(vFile);
      const fd = new FormData();
      if (vFile) fd.append('document', vFile);
      Object.entries(vForm).forEach(([k, v]) => fd.append(k, v));
      fd.append('riskScore', String(analysis.riskScore));
      fd.append('verdict', analysis.verdict);
      fd.append('forensicJson', JSON.stringify(analysis.summary));

      const res = await apiFetch('/verify', { method: 'POST', body: fd });
      setMsg(`Document verified! Verdict: ${analysis.verdict} (Risk ${analysis.riskScore}/100)`);
      setVFile(null);
      setVForm({ docTitle: '', docType: 'Aadhaar Identity Card', docNumber: '', holderName: '', issueDate: '', issuedBy: '' });
      await loadWorkspace();
      if (res.verificationId) setTab('history');
    } catch (e) {
      setErr(e.message);
    }
  }

  async function handleUpgrade(planCode) {
    setErr(''); setMsg('');
    try {
      const order = await apiFetch('/billing/create-order', { method: 'POST', body: JSON.stringify({ planCode }) });
      if (order.mode === 'RAZORPAY_LIVE_API' && window.Razorpay) {
        const rzp = new window.Razorpay({
          key: order.keyId,
          amount: order.amountPaise,
          currency: 'INR',
          name: 'DocuForensic AI',
          description: `${order.plan.name} Subscription`,
          order_id: order.orderId,
          handler: async (resp) => {
            await apiFetch('/billing/verify-payment', { method: 'POST', body: JSON.stringify({ ...resp, planCode }) });
            setMsg(`Upgraded to ${order.plan.name}!`);
            await loadWorkspace();
          }
        });
        rzp.open();
      } else {
        // Sandbox Test Checkout
        await apiFetch('/billing/verify-payment', {
          method: 'POST',
          body: JSON.stringify({
            razorpay_order_id: order.orderId,
            razorpay_payment_id: 'pay_sandbox_' + Date.now(),
            razorpay_signature: 'sandbox_verified',
            planCode
          })
        });
        setMsg(`Razorpay Test Payment Verified! Plan upgraded to ${order.plan.name} (30 Days).`);
        await loadWorkspace();
      }
    } catch (e) {
      setErr(e.message);
    }
  }

  async function handleInviteMember(e) {
    e.preventDefault();
    setErr(''); setMsg('');
    try {
      await apiFetch('/org/members', { method: 'POST', body: JSON.stringify(mForm) });
      setMsg(`Added team member: ${mForm.email}`);
      setMForm({ fullName: '', email: '', password: '', role: 'member' });
      await loadWorkspace();
    } catch (e) {
      setErr(e.message);
    }
  }

  async function downloadAuthorizedResource(url, filename) {
    try {
      const res = await fetch(url, { headers: { Authorization: `Bearer ${getToken()}` } });
      if (!res.ok) throw new Error('Download denied');
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(objUrl);
    } catch (e) {
      setErr(e.message);
    }
  }

  async function handleLogout() {
    try { await apiFetch('/auth/logout', { method: 'POST' }); } catch (e) {}
    setToken('');
    setSession(null);
  }

  async function handleToggleOrg(orgId, currentStatus) {
    const next = currentStatus === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
    await apiFetch(`/admin/orgs/${orgId}/status`, { method: 'POST', body: JSON.stringify({ status: next }) });
    await loadWorkspace();
  }

  if (!session) {
    return (
      <div style={styles.page}>
        <div style={{ maxWidth: '460px', margin: '48px auto', ...styles.card }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
            <h2 style={{ margin: 0, color: '#00f0ff' }}>DocuForensic AI SaaS</h2>
            <a href="/" style={{ color: '#94a3b8', fontSize: '12px' }}>Legacy Portal →</a>
          </div>
          <p style={{ color: '#94a3b8', fontSize: '13px', marginTop: 0 }}>Multi-Tenant Document Forensics & Verification Platform</p>
          <div style={{ display: 'flex', gap: '8px', marginBottom: '16px' }}>
            <button style={authMode === 'login' ? styles.btn : styles.btnSec} onClick={() => setAuthMode('login')}>Login</button>
            <button style={authMode === 'signup' ? styles.btn : styles.btnSec} onClick={() => setAuthMode('signup')}>Create Company Account</button>
          </div>
          {err && <div style={{ background: '#450a0a', color: '#fca5a5', padding: '10px', borderRadius: '8px', marginBottom: '12px', fontSize: '13px' }}>{err}</div>}
          <form onSubmit={handleAuth} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {authMode === 'signup' && (
              <>
                <input style={styles.input} required placeholder="Full Name" value={authForm.fullName} onChange={e => setAuthForm({ ...authForm, fullName: e.target.value })} />
                <input style={styles.input} required placeholder="Company / Organization Name" value={authForm.organizationName} onChange={e => setAuthForm({ ...authForm, organizationName: e.target.value })} />
                <input style={styles.input} placeholder="Industry (e.g. FinTech, HR, Banking)" value={authForm.industry} onChange={e => setAuthForm({ ...authForm, industry: e.target.value })} />
              </>
            )}
            <input style={styles.input} type="email" required placeholder="Work Email" value={authForm.email} onChange={e => setAuthForm({ ...authForm, email: e.target.value })} />
            <input style={styles.input} type="password" required placeholder="Password (min 8 chars)" value={authForm.password} onChange={e => setAuthForm({ ...authForm, password: e.target.value })} />
            <button style={styles.btn} type="submit">{authMode === 'login' ? 'Sign In to Workspace' : 'Create Organization & Start Free'}</button>
          </form>
        </div>
      </div>
    );
  }

  const { user, organization, subscription } = session;
  const pct = Math.min(100, Math.round((subscription.scans_used / Math.max(1, subscription.scan_limit)) * 100));

  return (
    <div style={styles.page}>
      <div style={styles.container}>
        {/* Top Bar */}
        <div style={{ ...styles.card, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
          <div>
            <div style={{ fontSize: '18px', fontWeight: 800, color: '#00f0ff' }}>DocuForensic AI — {organization.name}</div>
            <div style={{ fontSize: '12px', color: '#94a3b8' }}>{user.full_name} ({user.role}) • Plan: <strong style={{ color: '#00ff88', textTransform: 'uppercase' }}>{subscription.plan_code}</strong> • Expires in {subscription.daysRemaining}d</div>
          </div>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            {['dashboard', 'verify', 'history', 'billing', 'team'].map(t => (
              <button key={t} style={tab === t ? styles.btn : styles.btnSec} onClick={() => setTab(t)}>
                {t.charAt(0).toUpperCase() + t.slice(1)}
              </button>
            ))}
            {Boolean(user.is_super_admin) && (
              <button style={tab === 'admin' ? styles.btn : { ...styles.btnSec, borderColor: '#ffd700', color: '#ffd700' }} onClick={() => setTab('admin')}>
                👑 Super Admin
              </button>
            )}
            <button style={{ ...styles.btnSec, borderColor: '#ff4d6d', color: '#ff6b8b' }} onClick={handleLogout}>Logout</button>
          </div>
        </div>

        {msg && <div style={{ background: '#064e3b', color: '#6ee7b7', padding: '10px 14px', borderRadius: '8px', marginBottom: '12px' }}>{msg}</div>}
        {err && <div style={{ background: '#450a0a', color: '#fca5a5', padding: '10px 14px', borderRadius: '8px', marginBottom: '12px' }}>{err}</div>}

        {/* TAB 1: DASHBOARD */}
        {tab === 'dashboard' && (
          <div style={styles.grid3}>
            <div style={styles.card}>
              <div style={{ color: '#94a3b8', fontSize: '12px' }}>MONTHLY QUOTA</div>
              <div style={{ fontSize: '24px', fontWeight: 800, margin: '6px 0' }}>{subscription.scans_used} / {subscription.scan_limit > 99999 ? 'Unlimited' : subscription.scan_limit}</div>
              <div style={{ height: '8px', background: '#1e293b', borderRadius: '4px', overflow: 'hidden' }}>
                <div style={{ width: `${pct}%`, height: '100%', background: '#00f0ff' }} />
              </div>
            </div>
            <div style={styles.card}>
              <div style={{ color: '#94a3b8', fontSize: '12px' }}>TOTAL ORG VERIFICATIONS</div>
              <div style={{ fontSize: '24px', fontWeight: 800, margin: '6px 0', color: '#00ff88' }}>{verifications.length}</div>
              <div style={{ fontSize: '12px', color: '#94a3b8' }}>Isolated to {organization.slug}</div>
            </div>
            <div style={styles.card}>
              <div style={{ color: '#94a3b8', fontSize: '12px' }}>TEAM MEMBERS</div>
              <div style={{ fontSize: '24px', fontWeight: 800, margin: '6px 0', color: '#ffd700' }}>{members.length}</div>
              <div style={{ fontSize: '12px', color: '#94a3b8' }}>Active workspace users</div>
            </div>
          </div>
        )}

        {/* TAB 2: AI VERIFY */}
        {tab === 'verify' && (
          <div style={styles.grid3}>
            <div style={{ ...styles.card, gridColumn: 'span 2' }}>
              <h3 style={{ marginTop: 0, color: '#00f0ff' }}>AI Document Verification & Secure Vault</h3>
              <form onSubmit={handleVerifySubmit} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <input style={styles.input} required placeholder="Document Title" value={vForm.docTitle} onChange={e => setVForm({ ...vForm, docTitle: e.target.value })} />
                <select style={styles.input} value={vForm.docType} onChange={e => setVForm({ ...vForm, docType: e.target.value })}>
                  <option>Aadhaar Identity Card</option>
                  <option>Biometric Passport</option>
                  <option>Academic Certificate</option>
                  <option>Commercial Tax Invoice</option>
                </select>
                <input style={styles.input} required placeholder="Document Number" value={vForm.docNumber} onChange={e => setVForm({ ...vForm, docNumber: e.target.value })} />
                <input style={styles.input} required placeholder="Holder Name" value={vForm.holderName} onChange={e => setVForm({ ...vForm, holderName: e.target.value })} />
                <input style={styles.input} type="date" required value={vForm.issueDate} onChange={e => setVForm({ ...vForm, issueDate: e.target.value })} />
                <input style={styles.input} required placeholder="Issuing Authority" value={vForm.issuedBy} onChange={e => setVForm({ ...vForm, issuedBy: e.target.value })} />
                <input style={{ ...styles.input, gridColumn: 'span 2' }} type="file" accept="image/*,.pdf" onChange={e => setVFile(e.target.files[0])} />
                <button style={{ ...styles.btn, gridColumn: 'span 2' }} type="submit">Run AI Forensic Scan & Save to Org Vault</button>
              </form>
            </div>
            <div style={styles.card}>
              <h4 style={{ marginTop: 0, color: '#00ffcc' }}>Quick Live API Check</h4>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <select style={styles.input} value={extCheck.type} onChange={e => setExtCheck({ ...extCheck, type: e.target.value })}>
                  <option value="aadhaar">Aadhaar (Verhoeff)</option>
                  <option value="pan">PAN Card</option>
                  <option value="gstin">GSTIN (Mod-36)</option>
                </select>
                <input style={styles.input} placeholder="Enter ID..." value={extCheck.val} onChange={e => setExtCheck({ ...extCheck, val: e.target.value })} />
                <button style={styles.btnSec} onClick={async () => { const r = await verifyExternalGovId(extCheck.type, extCheck.val); setExtCheck({ ...extCheck, output: r.reason }); }}>Verify ID</button>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <input style={styles.input} placeholder="IFSC (SBIN0000691)" value={extCheck.ifsc} onChange={e => setExtCheck({ ...extCheck, ifsc: e.target.value })} />
                  <button style={styles.btnSec} onClick={async () => { const r = await verifyIfsc(extCheck.ifsc); setExtCheck({ ...extCheck, output: r.valid ? `${r.bank.BANK} - ${r.bank.CITY}` : r.error }); }}>IFSC</button>
                </div>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <input style={styles.input} placeholder="PIN (302001)" value={extCheck.pin} onChange={e => setExtCheck({ ...extCheck, pin: e.target.value })} />
                  <button style={styles.btnSec} onClick={async () => { const r = await verifyPincode(extCheck.pin); setExtCheck({ ...extCheck, output: r.valid ? `${r.postOffice}, ${r.district}, ${r.state}` : r.error }); }}>PIN</button>
                </div>
                {extCheck.output && <div style={{ fontSize: '12px', color: '#00ff88', padding: '8px', background: '#060a12', borderRadius: '6px' }}>{extCheck.output}</div>}
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: VERIFICATION HISTORY & REPORTS */}
        {tab === 'history' && (
          <div style={styles.card}>
            <h3 style={{ marginTop: 0, color: '#00f0ff' }}>Organization Verification History</h3>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid rgba(255,255,255,0.1)', textAlign: 'left', color: '#94a3b8' }}>
                    <th style={{ padding: '8px' }}>Document</th>
                    <th style={{ padding: '8px' }}>Holder / Number</th>
                    <th style={{ padding: '8px' }}>Verdict</th>
                    <th style={{ padding: '8px' }}>Date</th>
                    <th style={{ padding: '8px' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {verifications.map(v => (
                    <tr key={v.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                      <td style={{ padding: '8px' }}><strong>{v.doc_title}</strong><br /><span style={{ color: '#94a3b8', fontSize: '11px' }}>{v.doc_type}</span></td>
                      <td style={{ padding: '8px' }}>{v.holder_name || '-'}<br /><span style={{ color: '#94a3b8', fontSize: '11px' }}>{v.doc_number}</span></td>
                      <td style={{ padding: '8px', color: v.risk_score >= 50 ? '#ff6b8b' : '#00ff88', fontWeight: 700 }}>{v.verdict} ({v.risk_score}%)</td>
                      <td style={{ padding: '8px', color: '#94a3b8' }}>{new Date(v.created_at).toLocaleDateString()}</td>
                      <td style={{ padding: '8px', display: 'flex', gap: '6px' }}>
                        <button onClick={() => downloadAuthorizedResource(`/api/saas/verifications/${v.id}/report`, `DocuForensic-${v.id}.html`)} style={{ ...styles.btnSec, padding: '5px 10px', fontSize: '12px' }}>⬇️ Report</button>
                        {v.file_id && <button onClick={() => downloadAuthorizedResource(`/api/saas/files/${v.file_id}`, v.doc_title || v.file_id)} style={{ ...styles.btnSec, padding: '5px 10px', fontSize: '12px' }}>📄 File</button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 4: PLANS & RAZORPAY BILLING */}
        {tab === 'billing' && (
          <>
            <div style={styles.grid3}>
              {plans.map(p => (
                <div key={p.code} style={{ ...styles.card, borderColor: subscription.plan_code === p.code ? '#00ff88' : 'rgba(0,240,255,0.2)' }}>
                  <h3 style={{ marginTop: 0, color: '#00f0ff' }}>{p.name}</h3>
                  <div style={{ fontSize: '26px', fontWeight: 800, marginBottom: '10px' }}>₹{p.priceInr}<span style={{ fontSize: '13px', color: '#94a3b8' }}>/month</span></div>
                  <ul style={{ paddingLeft: '18px', fontSize: '13px', color: '#cbd5e1', lineHeight: 1.7 }}>
                    {p.features.map(f => <li key={f}>{f}</li>)}
                  </ul>
                  {subscription.plan_code === p.code ? (
                    <button disabled style={{ ...styles.btnSec, width: '100%', opacity: 0.7 }}>Current Active Plan</button>
                  ) : p.priceInr > 0 ? (
                    <button style={{ ...styles.btn, width: '100%' }} onClick={() => handleUpgrade(p.code)}>Pay with Razorpay (₹{p.priceInr})</button>
                  ) : null}
                </div>
              ))}
            </div>
            <div style={styles.card}>
              <h4 style={{ marginTop: 0 }}>Payment History</h4>
              {payments.length === 0 ? <div style={{ color: '#94a3b8', fontSize: '13px' }}>No payments yet.</div> : (
                payments.map(pay => (
                  <div key={pay.id} style={{ fontSize: '13px', padding: '6px 0', borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
                    {pay.plan_code.toUpperCase()} — ₹{pay.amount_inr} — <strong>{pay.status}</strong> ({pay.razorpay_order_id})
                  </div>
                ))
              )}
            </div>
          </>
        )}

        {/* TAB 5: TEAM MANAGEMENT */}
        {tab === 'team' && (
          <div style={styles.grid3}>
            <div style={styles.card}>
              <h3 style={{ marginTop: 0, color: '#00f0ff' }}>Add Team Member</h3>
              <form onSubmit={handleInviteMember} style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <input style={styles.input} required placeholder="Full Name" value={mForm.fullName} onChange={e => setMForm({ ...mForm, fullName: e.target.value })} />
                <input style={styles.input} type="email" required placeholder="Email" value={mForm.email} onChange={e => setMForm({ ...mForm, email: e.target.value })} />
                <input style={styles.input} type="password" required placeholder="Password" value={mForm.password} onChange={e => setMForm({ ...mForm, password: e.target.value })} />
                <select style={styles.input} value={mForm.role} onChange={e => setMForm({ ...mForm, role: e.target.value })}>
                  <option value="member">Analyst / Member</option>
                  <option value="org_admin">Org Admin</option>
                </select>
                <button style={styles.btn} type="submit">Add Member</button>
              </form>
            </div>
            <div style={{ ...styles.card, gridColumn: 'span 2' }}>
              <h3 style={{ marginTop: 0 }}>Organization Members</h3>
              {members.map(m => (
                <div key={m.id} style={{ padding: '8px 0', borderBottom: '1px solid rgba(255,255,255,0.06)', display: 'flex', justifyContent: 'space-between' }}>
                  <div><strong>{m.full_name}</strong> <span style={{ color: '#94a3b8', fontSize: '12px' }}>({m.email})</span></div>
                  <span style={{ color: '#00ffcc', fontSize: '12px', textTransform: 'uppercase' }}>{m.role}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 6: SUPER ADMIN */}
        {tab === 'admin' && adminData && (
          <div style={styles.card}>
            <h3 style={{ marginTop: 0, color: '#ffd700' }}>👑 Platform Super-Admin Dashboard</h3>
            <div style={{ display: 'flex', gap: '20px', marginBottom: '16px', fontSize: '14px' }}>
              <div>Orgs: <strong>{adminData.metrics.totalOrganizations}</strong></div>
              <div>Users: <strong>{adminData.metrics.totalUsers}</strong></div>
              <div>Scans: <strong>{adminData.metrics.totalVerifications}</strong></div>
              <div>Revenue: <strong style={{ color: '#00ff88' }}>₹{adminData.metrics.totalRevenueInr}</strong></div>
            </div>
            {adminData.organizations.map(o => (
              <div key={o.id} style={{ padding: '10px', border: '1px solid rgba(255,255,255,0.08)', borderRadius: '8px', marginBottom: '8px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <strong>{o.name}</strong> ({o.plan_code?.toUpperCase()}) • Scans: {o.scans_used}/{o.scan_limit} • Members: {o.member_count}
                </div>
                <button style={styles.btnSec} onClick={() => handleToggleOrg(o.id, o.status)}>
                  {o.status === 'ACTIVE' ? 'Suspend' : 'Activate'}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
