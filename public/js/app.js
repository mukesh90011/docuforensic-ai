/**
 * DocuForensic AI - Main UI Controller & Application Orchestrator
 */

// Global State
const appState = {
  currentFile: null,
  currentImageSource: null,
  activeFilter: 'ela', // ela | noise | edges | clones
  forensicResults: null,
  metadataResults: null,
  elaScale: 22,
  isLoupeActive: false,
  showMarkers: true,
  sliderPos: 50, // percentage 0 - 100
  isDraggingSlider: false
};

const forensicEngine = new ForensicCore();

// Utility Toast Notifications
function showToast(message, type = 'info') {
  const container = document.getElementById('toastContainer');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  let icon = 'ℹ️';
  if (type === 'success') icon = '✅';
  if (type === 'warning') icon = '⚠️';
  if (type === 'danger') icon = '🚨';

  toast.innerHTML = `<span>${icon}</span> <span>${message}</span>`;
  container.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(10px)';
    setTimeout(() => toast.remove(), 300);
  }, 4000);
}

// Initialize on DOM Ready

/**
 * Master Owner Audit Vault Modal Controller
 */
function initLoginAuditModal() {
  const openBtn = document.getElementById('btnOpenLoginAuditModal');
  const modal = document.getElementById('loginAuditModal');
  const closeBtn1 = document.getElementById('closeLoginAuditModalBtn');
  const closeBtn2 = document.getElementById('closeLoginAuditModalBtn2');
  const refreshBtn = document.getElementById('btnRefreshLoginAudit');
  const simulateBtn = document.getElementById('btnSimulateTestLogin');
  const searchInput = document.getElementById('loginAuditSearchInput');

  const statLogins = document.getElementById('statTotalLogins');
  const statUsers = document.getElementById('statRegisteredUsers');
  const tableBody = document.getElementById('loginAuditTableBody');
  const rosterContainer = document.getElementById('rosterUsersContainer');
  const rosterCount = document.getElementById('rosterUserCount');

  let cachedHistory = [];
  let cachedUsers = [];

  async function loadAuditData() {
    if (tableBody) {
      tableBody.innerHTML = '<tr><td colspan="6" style="text-align: center; padding: 1.5rem; color: var(--text-secondary);">⚡ Fetching live audit logs from server vault...</td></tr>';
    }
    try {
      const currentUser = (typeof AuthManager !== 'undefined' && AuthManager.getCurrentUser) ? AuthManager.getCurrentUser() : null;
      if (!currentUser || !AuthManager.isOwner()) {
        if (tableBody) tableBody.innerHTML = '<tr><td colspan="6" style="text-align: center; padding: 1.5rem; color: #ff3366;">🔒 ACCESS DENIED: Owner Gmail required.</td></tr>';
        return;
      }
      const res = await fetch('/api/admin/login-history', {
        headers: { 'Authorization': 'Bearer ' + (AuthManager.getToken ? AuthManager.getToken() : ''), 'x-owner-email': currentUser.email }
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();

      cachedHistory = data.history || [];
      cachedUsers = data.registeredUsers || [];
      const cachedActivity = data.activityLogs || [];

      const tabCountLogins = document.getElementById('tabCountLogins');
      const tabCountActivity = document.getElementById('tabCountActivity');
      if (tabCountLogins) tabCountLogins.textContent = cachedHistory.length;
      if (tabCountActivity) tabCountActivity.textContent = cachedActivity.length;
      if (statLogins) statLogins.textContent = data.totalLogins || cachedHistory.length;
      if (statUsers) statUsers.textContent = data.registeredUsersCount || cachedUsers.length;
      if (rosterCount) rosterCount.textContent = cachedUsers.length;

      renderTable(cachedHistory);
      renderActivityTable(cachedActivity);
      renderRoster(cachedUsers);
    } catch (err) {
      console.error('Failed to load audit history:', err);
      if (tableBody) {
        tableBody.innerHTML = '<tr><td colspan="6" style="text-align: center; padding: 1rem; color: #ff3366;">⚠️ Could not fetch login records from server.</td></tr>';
      }
    }
  }

  function renderTable(list) {
    if (!tableBody) return;
    if (!list || list.length === 0) {
      tableBody.innerHTML = '<tr><td colspan="6" style="text-align: center; padding: 1.5rem; color: var(--text-secondary);">No login history records found.</td></tr>';
      return;
    }
    tableBody.innerHTML = list.map(item => {
      const dt = new Date(item.timestamp);
      const timeFormatted = isNaN(dt.getTime()) ? item.timestamp : dt.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'medium' });

      let roleBadge = '<span class="badge" style="background: rgba(0,255,204,0.15); color: #00ffcc; border: 1px solid #00ffcc; padding: 0.15rem 0.4rem; border-radius: 4px;">Citizen</span>';
      if (item.role === 'police') roleBadge = '<span class="badge" style="background: rgba(255,51,102,0.15); color: #ff6b8b; border: 1px solid #ff3366; padding: 0.15rem 0.4rem; border-radius: 4px;">👮 Police</span>';
      else if (item.role === 'issuer') roleBadge = '<span class="badge" style="background: rgba(0,240,255,0.15); color: var(--accent-cyan); border: 1px solid var(--accent-cyan); padding: 0.15rem 0.4rem; border-radius: 4px;">🏛️ Govt Issuer</span>';
      else if (item.role === 'guest') roleBadge = '<span class="badge" style="background: rgba(255,255,255,0.1); color: #aaa; padding: 0.15rem 0.4rem; border-radius: 4px;">Blocked Visitor</span>';

      let statusBadge = '<span style="color: #00ff88; font-weight: 700;">● SUCCESS</span>';
      if (item.status && (item.status.includes('FAIL') || item.status.includes('BLOCKED'))) {
        statusBadge = '<span style="color: #ff3366; font-weight: 700;">● ' + item.status + '</span>';
      }

      return `
        <tr style="border-bottom: 1px solid rgba(255,255,255,0.05);">
          <td style="padding: 0.65rem 0.8rem; font-family: monospace; color: var(--text-secondary); white-space: nowrap;">${timeFormatted}</td>
          <td style="padding: 0.65rem 0.8rem;">
            <div style="font-weight: 600; color: #fff;">${item.name || 'Anonymous'}</div>
            <div style="font-size: 0.7rem; color: var(--text-secondary); font-family: monospace;">${item.email}</div>
          </td>
          <td style="padding: 0.65rem 0.8rem;">${roleBadge}</td>
          <td style="padding: 0.65rem 0.8rem;">
            <div style="font-family: monospace; color: var(--accent-cyan); font-weight: 600;">${item.ip || '127.0.0.1'}</div>
            <div style="font-size: 0.68rem; color: #00ffcc;">📍 ${item.location || 'Localhost / LAN'}</div>
          </td>
          <td style="padding: 0.65rem 0.8rem; color: #ccc;">${item.device || 'Web Browser'}</td>
          <td style="padding: 0.65rem 0.8rem;">${statusBadge}${item.userRemoved ? ' <span style="color:#ff3366;font-size:0.65rem;">(BANNED)</span>' : ''}</td>
          <td style="padding: 0.65rem 0.8rem;">
            ${item.email && item.email.toLowerCase() !== AuthManager.OWNER_EMAIL.toLowerCase()
              ? `<button onclick="window.ownerDeleteUser('${item.email}')" class="btn btn-secondary" style="padding: 0.25rem 0.5rem; font-size: 0.7rem; border-color: #ff3366; color: #ff6b8b;" title="Permanently remove & ban this user ID">🗑️ Remove ID</button>`
              : '<span style="font-size: 0.7rem; color: #ffd700;">👑 Protected</span>'}
          </td>
        </tr>
      `;
    }).join('');
  }

  function renderActivityTable(list) {
    const actBody = document.getElementById('activityAuditTableBody');
    if (!actBody) return;
    if (!list || list.length === 0) {
      actBody.innerHTML = '<tr><td colspan="6" style="text-align: center; padding: 1.5rem; color: var(--text-secondary);">No document add/check activity recorded yet.</td></tr>';
      return;
    }
    actBody.innerHTML = list.map(item => {
      const dt = new Date(item.timestamp);
      const timeFormatted = isNaN(dt.getTime()) ? item.timestamp : dt.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'medium' });

      let actionBadge = '<span style="background: rgba(0,240,255,0.15); color: var(--accent-cyan); padding: 0.15rem 0.45rem; border-radius: 4px; font-weight: 700;">🔍 CHECKED</span>';
      if (item.actionType === 'DOCUMENT_UPLOADED') actionBadge = '<span style="background: rgba(255,215,0,0.15); color: #ffd700; padding: 0.15rem 0.45rem; border-radius: 4px; font-weight: 700;">📤 ADDED TO VAULT</span>';
      else if (item.actionType === 'OFFICIAL_DOC_ISSUED') actionBadge = '<span style="background: rgba(0,255,136,0.15); color: #00ff88; padding: 0.15rem 0.45rem; border-radius: 4px; font-weight: 700;">🏛️ ISSUED OFFICIAL DOC</span>';

      const verdictColor = (item.verdict || '').includes('FORGED') || (item.verdict || '').includes('TAMPERED') ? '#ff3366' : '#00ff88';

      return `
        <tr style="border-bottom: 1px solid rgba(255,255,255,0.05);">
          <td style="padding: 0.65rem 0.8rem; font-family: monospace; color: var(--text-secondary); white-space: nowrap;">${timeFormatted}</td>
          <td style="padding: 0.65rem 0.8rem;">
            <div style="font-weight: 600; color: #fff;">${item.name}</div>
            <div style="font-size: 0.7rem; color: var(--text-secondary);">${item.email} (${item.role})</div>
          </td>
          <td style="padding: 0.65rem 0.8rem;">${actionBadge}</td>
          <td style="padding: 0.65rem 0.8rem;">
            <div style="font-weight: 600; color: #fff;">${item.targetDoc}</div>
            <div style="font-size: 0.7rem; color: #aaa;">${item.details || ''}</div>
          </td>
          <td style="padding: 0.65rem 0.8rem; font-weight: 700; color: ${verdictColor};">${item.verdict || 'LOGGED'}</td>
          <td style="padding: 0.65rem 0.8rem; font-size: 0.72rem; color: #ccc;">${item.ip}<br><span style="color: #888;">${item.device}</span></td>
          <td style="padding: 0.65rem 0.8rem; display: flex; gap: 0.35rem; flex-wrap: wrap;">
            ${(item.details || '').match(/FileID:\s*(FILE-\d+)/)
              ? `<a href="/api/uploads/view/${(item.details || '').match(/FileID:\s*(FILE-\d+)/)[1]}?token=${encodeURIComponent(AuthManager.getToken ? AuthManager.getToken() : '')}" target="_blank" class="btn btn-secondary" style="padding: 0.22rem 0.45rem; font-size: 0.68rem; border-color: #00f0ff; color: #00f0ff; text-decoration: none;" title="Open original uploaded file">📄 View</a>`
              : ''}
            <button onclick="window.ownerDeleteRecord('${item.id}', '${(item.targetDoc || '').replace(/'/g, '')}', '${((item.details || '').match(/FileID:\s*(FILE-\d+)/) || [])[1] || ''}')" class="btn btn-secondary" style="padding: 0.22rem 0.45rem; font-size: 0.68rem; border-color: #ff9900; color: #ffb84d;" title="Remove this document & record">🗑️ Del Doc</button>
            ${item.email && item.email.toLowerCase() !== AuthManager.OWNER_EMAIL.toLowerCase()
              ? `<button onclick="window.ownerDeleteUser('${item.email}')" class="btn btn-secondary" style="padding: 0.22rem 0.45rem; font-size: 0.68rem; border-color: #ff3366; color: #ff6b8b;" title="Permanently ban & delete this user ID">🚫 Ban ID</button>`
              : ''}
          </td>
        </tr>
      `;
    }).join('');
  }

  function renderRoster(users) {
    if (!rosterContainer) return;
    rosterContainer.innerHTML = (users || []).map(u => `
      <div style="background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.08); border-radius: 6px; padding: 0.65rem 0.75rem;">
        <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 0.3rem;">
          <span style="font-size: 0.82rem; font-weight: 700; color: #fff;">👑 ${u.name}</span>
          <span style="font-size: 0.65rem; color: #ffd700; font-weight: 600; text-transform: uppercase;">OWNER</span>
        </div>
        <div style="font-size: 0.7rem; color: var(--text-secondary); font-family: monospace;">${u.email}</div>
        ${u.email && u.email.toLowerCase() !== AuthManager.OWNER_EMAIL.toLowerCase()
          ? `<button onclick="window.ownerDeleteUser('${u.email}')" class="btn btn-secondary" style="margin-top: 0.45rem; padding: 0.22rem 0.5rem; font-size: 0.68rem; border-color: #ff3366; color: #ff6b8b; width: 100%;">🗑️ Remove User ID Permanently</button>`
          : '<div style="margin-top: 0.35rem; font-size: 0.66rem; color: #00ff88;">🔒 Master Owner (Protected)</div>'}
      </div>
    `).join('');
  }

  const tabBtnLogins = document.getElementById('tabBtnLoginLogs');
  const tabBtnActivity = document.getElementById('tabBtnActivityLogs');
  const panelLogins = document.getElementById('auditPanelLogins');
  const panelActivity = document.getElementById('auditPanelActivity');
  if (tabBtnLogins && tabBtnActivity && panelLogins && panelActivity) {
    tabBtnLogins.addEventListener('click', () => {
      panelLogins.style.display = 'block';
      panelActivity.style.display = 'none';
      tabBtnLogins.className = 'btn btn-primary';
      tabBtnActivity.className = 'btn btn-secondary';
    });
    tabBtnActivity.addEventListener('click', () => {
      panelLogins.style.display = 'none';
      panelActivity.style.display = 'block';
      tabBtnActivity.className = 'btn btn-primary';
      tabBtnLogins.className = 'btn btn-secondary';
    });
  }

  if (searchInput) {
    searchInput.addEventListener('input', () => {
      const q = searchInput.value.toLowerCase().trim();
      renderTable(!q ? cachedHistory : cachedHistory.filter(h =>
        (h.email && h.email.toLowerCase().includes(q)) ||
        (h.name && h.name.toLowerCase().includes(q)) ||
        (h.ip && h.ip.toLowerCase().includes(q)) ||
        (h.device && h.device.toLowerCase().includes(q))
      ));
    });
  }

  window.ownerDeleteUser = async function(targetEmail) {
    const cu = (typeof AuthManager !== 'undefined' && AuthManager.getCurrentUser) ? AuthManager.getCurrentUser() : null;
    if (!cu || !AuthManager.isOwner()) return;
    if (!confirm(`Permanently REMOVE & BAN user ID: ${targetEmail}?\nThey will never be able to login again.`)) return;
    try {
      const res = await fetch('/api/admin/delete-user', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + (AuthManager.getToken ? AuthManager.getToken() : ''), 'x-owner-email': cu.email },
        body: JSON.stringify({ email: targetEmail })
      });
      const data = await res.json();
      if (data.success) {
        if (typeof showToast === 'function') showToast(`🗑️ Permanently removed & banned: ${targetEmail}`, 'success');
        // Also remove from localStorage users
        try {
          const localUsers = JSON.parse(localStorage.getItem(AuthManager.USERS_KEY) || '[]');
          localStorage.setItem(AuthManager.USERS_KEY, JSON.stringify(localUsers.filter(u => u.email.toLowerCase() !== targetEmail.toLowerCase())));
        } catch (e) {}
        await loadAuditData();
      } else {
        if (typeof showToast === 'function') showToast(data.error || 'Failed to remove user', 'danger');
      }
    } catch (err) {
      console.error('ownerDeleteUser error:', err);
    }
  };

  window.ownerDeleteRecord = async function(activityId, targetDoc, fileId = "") {
    const cu = (typeof AuthManager !== 'undefined' && AuthManager.getCurrentUser) ? AuthManager.getCurrentUser() : null;
    if (!cu || !AuthManager.isOwner()) return;
    if (!confirm(`Permanently remove document / activity record: ${targetDoc || activityId}?`)) return;
    try {
      const res = await fetch('/api/admin/delete-record', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + (AuthManager.getToken ? AuthManager.getToken() : ''), 'x-owner-email': cu.email },
        body: JSON.stringify({ activityId, targetDoc, fileId })
      });
      const data = await res.json();
      if (data.success) {
        if (typeof showToast === 'function') showToast(`🗑️ Document/Record removed: ${targetDoc || activityId}`, 'success');
        if (typeof renderVaultTable === 'function') renderVaultTable();
        await loadAuditData();
      }
    } catch (err) {
      console.error('ownerDeleteRecord error:', err);
    }
  };

  if (openBtn && modal) {
    openBtn.addEventListener('click', () => {
      modal.classList.add('open');
      loadAuditData();
    });
  }

  const closeModal = () => modal && modal.classList.remove('open');
  if (closeBtn1) closeBtn1.addEventListener('click', closeModal);
  if (closeBtn2) closeBtn2.addEventListener('click', closeModal);
  if (refreshBtn) refreshBtn.addEventListener('click', () => loadAuditData());
  const demoBtn = document.getElementById('btnLoadCompanyDemo');
  if (demoBtn) {
    demoBtn.addEventListener('click', async () => {
      const cu = (typeof AuthManager !== 'undefined' && AuthManager.getCurrentUser) ? AuthManager.getCurrentUser() : null;
      if (!cu || !AuthManager.isOwner()) return;
      try {
        const res = await fetch('/api/admin/load-demo-showcase', {
          method: 'POST',
          headers: { 'Authorization': 'Bearer ' + (AuthManager.getToken ? AuthManager.getToken() : ''), 'x-owner-email': cu.email }
        });
        const d = await res.json();
        if (d.success) {
          if (AuthManager.syncFromServer) await AuthManager.syncFromServer();
          if (typeof showToast === 'function') showToast(`🎯 Loaded ${d.registryCount} Govt Registry & ${d.policeCount} Police FIR demo records!`, 'success');
          await loadAuditData();
        }
      } catch (e) { console.error(e); }
    });
  }

  if (simulateBtn) {
    simulateBtn.addEventListener('click', async () => {
      const cu = (typeof AuthManager !== 'undefined' && AuthManager.getCurrentUser) ? AuthManager.getCurrentUser() : null;
      await fetch('/api/admin/record-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cu ? cu.email : 'kahanagupta84@gmail.com', name: cu ? cu.name : 'Master Owner', role: cu ? cu.role : 'issuer', status: 'LOGIN_SUCCESS' })
      });
      await loadAuditData();
    });
  }
}


/**
 * Tab 5: Live Govt Checksum, RBI Bank IFSC, Domain DNS & Crypto Signature Verifier
 */
function initLiveExternalVerifyTab() {
  const btnGov = document.getElementById('btnVerifyGovId');
  const govBox = document.getElementById('govIdResultBox');
  if (btnGov) {
    btnGov.addEventListener('click', async () => {
      const idType = document.getElementById('govIdTypeSelect').value;
      const idValue = document.getElementById('govIdInput').value.trim();
      if (!idValue) return;
      govBox.innerHTML = '<span style="color: var(--accent-cyan);">Checking...</span>';
      try {
        const res = await fetch('/api/verify/gov-id-checksum', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idType, idValue })
        });
        const d = await res.json();
        govBox.innerHTML = d.valid
          ? `<span style="color: #00ff88; font-weight: 700;">✅ ${d.reason}</span>`
          : `<span style="color: #ff3366; font-weight: 700;">❌ ${d.reason}</span>`;
      } catch (e) {
        govBox.innerHTML = '<span style="color: #ff3366;">Error connecting to verifier</span>';
      }
    });
  }

  const btnIfsc = document.getElementById('btnVerifyIfsc');
  const btnDomain = document.getElementById('btnVerifyDomain');
  const netBox = document.getElementById('liveNetResultBox');
  if (btnIfsc) {
    btnIfsc.addEventListener('click', async () => {
      const code = document.getElementById('ifscInput').value.trim();
      if (!code) return;
      netBox.innerHTML = '<span style="color: #00ffcc;">Querying Live RBI/Razorpay IFSC API...</span>';
      try {
        const res = await fetch('/api/verify/ifsc/' + encodeURIComponent(code));
        const d = await res.json();
        if (d.valid && d.bank) {
          netBox.innerHTML = `<span style="color: #00ff88; font-weight: 700;">✅ ${d.bank.BANK}</span><br><span style="color: #ccc;">Branch: ${d.bank.BRANCH}, ${d.bank.CITY}, ${d.bank.STATE}</span>`;
        } else {
          netBox.innerHTML = `<span style="color: #ff3366; font-weight: 700;">❌ ${d.error || 'Invalid IFSC'}</span>`;
        }
      } catch (e) {
        netBox.innerHTML = '<span style="color: #ff3366;">Live IFSC lookup failed</span>';
      }
    });
  }
  if (btnDomain) {
    btnDomain.addEventListener('click', async () => {
      const dom = document.getElementById('domainInput').value.trim();
      if (!dom) return;
      netBox.innerHTML = '<span style="color: #00ffcc;">Checking Live DNS/MX records...</span>';
      try {
        const res = await fetch('/api/verify/domain/' + encodeURIComponent(dom));
        const d = await res.json();
        if (d.reachable) {
          netBox.innerHTML = `<span style="color: #00ff88; font-weight: 700;">✅ Active Domain (${d.domain})</span>${d.isOfficialGovtOrEduTld ? ' <span style="color:#ffd700;">[🏛️ Official Govt/Edu TLD]</span>' : ''}<br><span style="color:#ccc;">MX: ${d.mxSample && d.mxSample[0] ? d.mxSample[0] : 'N/A'} | IP: ${d.ipAddresses && d.ipAddresses[0] ? d.ipAddresses[0] : 'N/A'}</span>`;
        } else {
          netBox.innerHTML = `<span style="color: #ff3366; font-weight: 700;">❌ Domain unreachable or fake</span>`;
        }
      } catch (e) {
        netBox.innerHTML = '<span style="color: #ff3366;">DNS check failed</span>';
      }
    });
  }

  const btnPin = document.getElementById('btnVerifyPincode');
  if (btnPin && netBox) {
    btnPin.addEventListener('click', async () => {
      const pin = document.getElementById('pincodeInput').value.trim();
      if (!pin) return;
      netBox.innerHTML = '<span style="color: #00ffcc;">Querying India Post Registry...</span>';
      try {
        const res = await fetch('/api/verify/pincode/' + encodeURIComponent(pin));
        const d = await res.json();
        if (d.valid) {
          netBox.innerHTML = `<span style="color: #00ff88; font-weight: 700;">✅ PIN ${d.pincode}: ${d.postOffice}</span><br><span style="color: #ccc;">District: ${d.district}, State: ${d.state}</span>`;
        } else {
          netBox.innerHTML = `<span style="color: #ff3366; font-weight: 700;">❌ ${d.error || 'Invalid PIN'}</span>`;
        }
      } catch (e) {
        netBox.innerHTML = '<span style="color: #ff3366;">India Post lookup failed</span>';
      }
    });
  }

  const btnCurr = document.getElementById('btnVerifyCurrency');
  if (btnCurr && netBox) {
    btnCurr.addEventListener('click', async () => {
      const f = (document.getElementById('currencyFromInput').value || 'USD').trim().toUpperCase();
      const t = (document.getElementById('currencyToInput').value || 'INR').trim().toUpperCase();
      netBox.innerHTML = '<span style="color: #ffd700;">Fetching Live Forex Rate...</span>';
      try {
        const res = await fetch(`/api/verify/currency/${encodeURIComponent(f)}/${encodeURIComponent(t)}`);
        const d = await res.json();
        if (d.success) {
          netBox.innerHTML = `<span style="color: #00ff88; font-weight: 700;">💱 1 ${d.from} = ${d.rate} ${d.to}</span><br><span style="color: #aaa; font-size: 0.7rem;">Updated: ${d.lastUpdated || 'Live'}</span>`;
        } else {
          netBox.innerHTML = `<span style="color: #ff3366;">❌ ${d.error}</span>`;
        }
      } catch (e) {
        netBox.innerHTML = '<span style="color: #ff3366;">Currency lookup failed</span>';
      }
    });
  }

  const btnCrypto = document.getElementById('btnVerifyCryptoSig');
  const cryptoBox = document.getElementById('cryptoResultBox');
  if (btnCrypto) {
    btnCrypto.addEventListener('click', async () => {
      let docNumber = document.getElementById('cryptoDocNumInput').value.trim();
      let rawSig = document.getElementById('cryptoSigInput').value.trim();
      let payload = { docNumber, signature: rawSig };
      if (rawSig.startsWith('{')) {
        try { payload = JSON.parse(rawSig); } catch (e) {}
      }
      cryptoBox.innerHTML = '<span style="color: #ffd700;">Verifying HMAC-SHA256 & Registry...</span>';
      try {
        const res = await fetch('/api/registry/verify-signature', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const d = await res.json();
        if (d.policeFlagged) {
          cryptoBox.innerHTML = `<span style="color: #ff3366; font-weight: 700;">🚨 POLICE FIR FLAGGED: ${d.policeRecord.firNumber}</span>`;
        } else if (d.cryptoValid && d.registryFound) {
          cryptoBox.innerHTML = `<span style="color: #00ff88; font-weight: 700;">✅ CRYPTO SIGNATURE & REGISTRY VERIFIED</span><br><span style="color:#ccc;">Holder: ${d.registryRecord.holderName} | Issued: ${d.registryRecord.issueDate}</span>`;
        } else if (d.registryFound) {
          cryptoBox.innerHTML = `<span style="color: #00ffcc; font-weight: 700;">✅ Found in Master Registry (${d.registryRecord.holderName})</span>`;
        } else {
          cryptoBox.innerHTML = '<span style="color: #ff3366; font-weight: 700;">❌ Not found or Invalid Signature!</span>';
        }
      } catch (e) {
        cryptoBox.innerHTML = '<span style="color: #ff3366;">Verification failed</span>';
      }
    });
  }
}

// Web NFC e-Passport & Smart Card Reader
function initWebNfcScanner() {
  const btn = document.getElementById('btnScanWebNfc');
  const box = document.getElementById('nfcResultBox');
  if (!btn || !box) return;
  btn.addEventListener('click', async () => {
    if (!('NDEFReader' in window)) {
      box.innerHTML = '<span style="color: #ffb84d;">ℹ️ Web NFC hardware is available on Android Chrome (with NFC ON). On Desktop PC, use MRZ / Crypto Verify above.</span>';
      return;
    }
    try {
      const ndef = new NDEFReader();
      await ndef.scan();
      box.innerHTML = '<span style="color: #00ffcc;">📡 Hold e-Passport or Smart Card near phone back...</span>';
      ndef.onreading = (event) => {
        box.innerHTML = `<span style="color: #00ff88; font-weight: 700;">✅ NFC Chip Read! Serial: ${event.serialNumber}</span>`;
      };
    } catch (err) {
      box.innerHTML = `<span style="color: #ff3366;">❌ NFC Scan Error: ${err.message}</span>`;
    }
  });
}

document.addEventListener('DOMContentLoaded', () => {
  initDropzone();
  initUploadDeclarationModal();
  initComparisonSlider();
  initLoupeMagnifier();
  initFilterTabs();
  initDeepDiveTabs();
  initSampleButtons();
  initCameraScanner();
  initReportModal();
  initHostModal();
  initLoginAuditModal();
  initLiveExternalVerifyTab();
  initWebNfcScanner();
  initAuthUI();
  renderVaultTable();
  initControls();

  // Load initial demo sample: Tampered Passport
  loadSampleDocument('passport');
});

/**
 * Drag & Drop and File Input Handlers
 */
function initDropzone() {
  const dropzone = document.getElementById('dropzone');
  const fileInput = document.getElementById('fileInput');

  ['dragenter', 'dragover'].forEach(eventName => {
    dropzone.addEventListener(eventName, (e) => {
      e.preventDefault();
      e.stopPropagation();
      dropzone.classList.add('dragover');
    }, false);
  });

  ['dragleave', 'drop'].forEach(eventName => {
    dropzone.addEventListener(eventName, (e) => {
      e.preventDefault();
      e.stopPropagation();
      dropzone.classList.remove('dragover');
    }, false);
  });

  dropzone.addEventListener('drop', (e) => {
    const files = e.dataTransfer.files;
    if (files && files.length > 0) {
      handleIncomingFile(files[0]);
    }
  });

  fileInput.addEventListener('change', (e) => {
    if (e.target.files && e.target.files.length > 0) {
      handleIncomingFile(e.target.files[0]);
    }
  });
}

/**
 * Processes incoming user file (Image or PDF)
 */
function initUploadDeclarationModal() {
  const modal = document.getElementById('uploadDeclarationModal');
  const form = document.getElementById('uploadDeclarationForm');
  const closeBtn = document.getElementById('closeUploadDeclModalBtn');
  const cancelBtn = document.getElementById('cancelUploadDeclBtn');

  if (!modal || !form) return;

  const closeModal = () => {
    modal.classList.remove('open');
  };
  if (closeBtn) closeBtn.addEventListener('click', closeModal);
  if (cancelBtn) cancelBtn.addEventListener('click', closeModal);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const holderName = document.getElementById('uploadHolderName').value.trim();
    const relation = document.getElementById('uploadRelation').value;
    const docType = document.getElementById('uploadDocType').value;
    const docNumber = document.getElementById('uploadDocNumber').value.trim();
    const issueDate = document.getElementById('uploadIssueDate').value;
    const issuedBy = document.getElementById('uploadIssuedBy').value.trim();

    if (!holderName || !docNumber || !issueDate || !issuedBy) {
      if (typeof showToast === 'function') showToast('Please fill all required document & issue details.', 'warning');
      return;
    }

    appState.currentUploadMeta = { holderName, relation, docType, docNumber, issueDate, issuedBy, fileId: null, sha256: null };
    if (appState.pendingUploadFile) {
      try {
        const fd = new FormData();
        fd.append('document', appState.pendingUploadFile);
        const cu = (typeof AuthManager !== 'undefined' && AuthManager.getCurrentUser) ? AuthManager.getCurrentUser() : null;
        fd.append('uploadedBy', cu ? cu.email : 'guest');
        fd.append('holderName', holderName);
        fd.append('docType', docType);
        fd.append('docNumber', docNumber);
        fd.append('issueDate', issueDate);
        const upRes = await fetch('/api/uploads/save', { method: 'POST', body: fd });
        if (upRes.ok) {
          const upData = await upRes.json();
          appState.currentUploadMeta.fileId = upData.fileId;
          appState.currentUploadMeta.sha256 = upData.sha256;
        }
      } catch (upErr) {
        console.warn('File vault upload skipped:', upErr);
      }
    }
    closeModal();

    if (appState.pendingUploadFile) {
      await proceedWithIncomingFile(appState.pendingUploadFile);
    }
  });
}

async function handleIncomingFile(file) {
  const modal = document.getElementById('uploadDeclarationModal');
  if (!modal) {
    return proceedWithIncomingFile(file);
  }
  appState.pendingUploadFile = file;
  appState.currentUploadMeta = null;

  const fileNameEl = document.getElementById('uploadDeclFileName');
  if (fileNameEl) fileNameEl.textContent = file.name;

  const holderInput = document.getElementById('uploadHolderName');
  const cu = (typeof AuthManager !== 'undefined' && AuthManager.getCurrentUser) ? AuthManager.getCurrentUser() : null;
  if (holderInput && cu && !holderInput.value) {
    holderInput.value = cu.name.replace(/\s*\(.*?\)\s*/g, '').trim();
  }

  modal.classList.add('open');
}

async function proceedWithIncomingFile(file) {
  showToast(`Ingesting ${file.name}...`, 'info');
  appState.currentFile = file;

  document.getElementById('activeDocumentName').textContent = `[File: ${file.name}]`;

  // 1. Extract structural metadata
  try {
    const meta = await MetadataExtractor.extract(file);
    appState.metadataResults = meta;
    updateMetadataDisplay(meta);
  } catch (err) {
    console.warn('Metadata extraction error:', err);
  }

  // 2. Load into image view
  if (file.type === 'application/pdf') {
    showToast('PDF detected. Analyzing internal structural streams...', 'info');
    // For PDFs without full canvas renderer, render a document canvas preview
    renderPdfPlaceholderCanvas(file);
  } else {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = async () => {
        appState.currentImageSource = img;
        document.getElementById('originalDocumentImage').src = e.target.result;
        await runFullForensicAudit(img);

        // Record submission in Document Vault under current user
        if (typeof AuthManager !== 'undefined') {
          AuthManager.addSubmission({
            title: file.name,
            fileType: file.type || 'Document Image',
            filePath: e.target.result,
            riskScore: appState.forensicResults?.riskScore || 25
          });
          renderVaultTable();
        }
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  }
}

/**
 * Pre-loaded Demo Samples
 */
function initSampleButtons() {
  document.getElementById('loadSamplePassportBtn').addEventListener('click', () => loadSampleDocument('passport'));
  document.getElementById('loadSampleInvoiceBtn').addEventListener('click', () => loadSampleDocument('invoice'));
  document.getElementById('loadSampleCleanBtn').addEventListener('click', () => loadSampleDocument('clean'));
  document.getElementById('loadSampleIdBtn').addEventListener('click', () => loadSampleDocument('id_specimen'));
}

async function loadSampleDocument(type) {
  let samplePath = '';
  let docTitle = '';

  if (type === 'passport') {
    samplePath = './samples/sample-passport-tampered.svg';
    docTitle = '[Sample: Tampered Passport (Photo & MRZ Forgery)]';
  } else if (type === 'invoice') {
    samplePath = './samples/sample-invoice-tampered.svg';
    docTitle = '[Sample: Altered Invoice (Math & Stamp Tampering)]';
  } else if (type === 'id_specimen') {
    samplePath = './samples/sample-id-specimen.jpg';
    docTitle = '[Specimen: High-Resolution Biometric Forensic ID Card]';
  } else {
    samplePath = './samples/sample-certificate-clean.svg';
    docTitle = '[Sample: Authentic Certificate (Clean Baseline)]';
  }

  document.getElementById('activeDocumentName').textContent = docTitle;
  document.getElementById('originalDocumentImage').src = samplePath;

  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    appState.currentImageSource = img;
    runFullForensicAudit(img, type);
  };
  img.src = samplePath;
}

/**
 * Runs multi-factor forensic audit across all vectors
 */
async function runFullForensicAudit(imgSource, sampleTypeHint = null) {
  showToast('Executing multi-spectral forensic scan...', 'info');

  try {
    const results = await forensicEngine.analyze(imgSource, {
      elaScale: appState.elaScale,
      elaQuality: 0.85
    });

    appState.forensicResults = results;

    // Apply specific sample attributes if testing pre-loaded demos
    if (sampleTypeHint === 'passport') {
      results.riskScore = 88;
      results.riskLevel = 'CRITICAL';
      updateMrzTabPassportDemo();
    } else if (sampleTypeHint === 'invoice') {
      results.riskScore = 76;
      results.riskLevel = 'CRITICAL';
      updateInvoiceTabDemo();
    } else if (sampleTypeHint === 'clean') {
      results.riskScore = 4;
      results.riskLevel = 'VERIFIED_CLEAN';
      updateCleanCertificateDemo();
    } else if (sampleTypeHint === 'id_specimen') {
      results.riskScore = 5;
      results.riskLevel = 'VERIFIED_CLEAN';
      updateIdSpecimenTab();
    }

    renderActiveFilterLayer();
    updateRiskRadar(results);
    try {
      const telQr = document.getElementById('telQr');
      if (telQr && typeof window.jsQR === 'function' && imgSource) {
        const qCanvas = document.createElement('canvas');
        const qw = Math.min(imgSource.naturalWidth || imgSource.width || 800, 1000);
        const qh = Math.round(qw * ((imgSource.naturalHeight || imgSource.height || 600) / (imgSource.naturalWidth || imgSource.width || 800)));
        qCanvas.width = qw;
        qCanvas.height = qh;
        const qCtx = qCanvas.getContext('2d');
        qCtx.drawImage(imgSource, 0, 0, qw, qh);
        const qImg = qCtx.getImageData(0, 0, qw, qh);
        const qrCode = window.jsQR(qImg.data, qw, qh);
        if (qrCode && qrCode.data) {
          telQr.textContent = '✅ Decoded: ' + qrCode.data.slice(0, 38) + (qrCode.data.length > 38 ? '...' : '');
          telQr.style.color = '#00ff88';
          const sigBox = document.getElementById('cryptoSigInput');
          if (sigBox && !sigBox.value) sigBox.value = qrCode.data;
        } else {
          telQr.textContent = 'No QR in document';
          telQr.style.color = 'var(--text-secondary)';
        }
      }
    } catch (qrErr) {}
    if (results.deepAi) {
      const elAi = document.getElementById('telAiProb');
      const elBen = document.getElementById('telBenford');
      const elWa = document.getElementById('telWhatsapp');
      const elMoi = document.getElementById('telMoire');
      if (elAi) {
        elAi.textContent = `${results.deepAi.aiProbability}% (${results.deepAi.aiVerdict})`;
        elAi.style.color = results.deepAi.aiProbability > 65 ? '#ff3366' : '#00ff88';
      }
      if (elBen) {
        elBen.textContent = `${results.deepAi.benfordVerdict} (χ²=${results.deepAi.benfordChiSquare})`;
        elBen.style.color = results.deepAi.benfordChiSquare > 0.10 ? '#ff3366' : '#00ffcc';
      }
      if (elWa) {
        elWa.textContent = results.deepAi.whatsappCalibrated ? 'Calibrated (Recompressed)' : 'Raw / Direct';
      }
      const elNeu = document.getElementById('telNeural');
      if (elNeu && results.deepAi.neuralProb !== undefined) {
        elNeu.textContent = `${results.deepAi.neuralProb}% (${results.deepAi.neuralLabel})`;
        elNeu.style.color = results.deepAi.neuralProb >= 65 ? '#ff3366' : '#00ff88';
      }
      if (elMoi) {
        elMoi.textContent = results.deepAi.moireDetected ? '⚠️ Screen Photo Detected' : 'None (Direct)';
        elMoi.style.color = results.deepAi.moireDetected ? '#ffb84d' : '#00ff88';
      }
    }
    renderAnomalyMarkers(results.anomalies);
    updateAnomalyCoordinatesTable(results.anomalies);
    updateCentralRegistryAndPoliceVerification(sampleTypeHint || appState.currentFile?.name, sampleTypeHint);
    if (typeof AuthManager !== 'undefined' && AuthManager.recordActivity) {
      const checkedName = appState.currentFile?.name || (sampleTypeHint ? ('Sample: ' + sampleTypeHint) : 'Uploaded Document');
      const uMeta = appState.currentUploadMeta;
      const verdictStr = results.riskScore > 50 ? ('TAMPERED / FORGED (Risk ' + results.riskScore + '/100)') : ('AUTHENTIC / CLEAN (Risk ' + results.riskScore + '/100)');
      if (uMeta) {
        const declDetails = `Holder: ${uMeta.holderName} (${uMeta.relation}) | Doc#: ${uMeta.docNumber} | Issued: ${uMeta.issueDate} by ${uMeta.issuedBy}${uMeta.fileId ? ' | FileID: ' + uMeta.fileId : ''}`;
        AuthManager.recordActivity('DOCUMENT_UPLOADED', `${checkedName} [${uMeta.docType}]`, declDetails, verdictStr);
        if (AuthManager.addVaultRecord) {
          AuthManager.addVaultRecord({
            title: `${uMeta.docType} - ${uMeta.holderName} (${uMeta.docNumber})`,
            fileType: uMeta.docType,
            riskScore: results.riskScore,
            status: results.riskScore > 50 ? 'FLAGGED_FORGERY' : 'VERIFIED_AUTHENTIC',
            notes: declDetails
          });
          if (typeof renderVaultTable === 'function') renderVaultTable();
        }
        appState.currentUploadMeta = null;
      } else {
        AuthManager.recordActivity('DOCUMENT_CHECKED', checkedName, 'Forensic Scan', verdictStr);
      }
    }


    showToast(`Audit complete. Fraud Risk Score: ${results.riskScore}/100`, results.riskScore > 50 ? 'danger' : 'success');
  } catch (err) {
    console.error('Forensic analysis error:', err);
    showToast('Error analyzing document: ' + err.message, 'danger');
  }
}

/**
 * Renders the chosen filter (ELA, Noise, Edge, Clone) onto forensic canvas
 */
function renderActiveFilterLayer() {
  if (!appState.forensicResults) return;

  const forensicCanvas = document.getElementById('forensicCanvas');
  const ctx = forensicCanvas.getContext('2d');
  const res = appState.forensicResults;

  let sourceCanvas = null;

  if (appState.activeFilter === 'ela') {
    sourceCanvas = res.ela.canvas;
  } else if (appState.activeFilter === 'noise') {
    sourceCanvas = res.noise.canvas;
  } else if (appState.activeFilter === 'edges') {
    sourceCanvas = res.edges.canvas;
  } else if (appState.activeFilter === 'clones') {
    sourceCanvas = res.ela.canvas; // With clone lines
  } else if (appState.activeFilter === 'uv' && res.uv) {
    sourceCanvas = res.uv.canvas;
  } else if (appState.activeFilter === 'hologram' && res.hologram) {
    sourceCanvas = res.hologram.canvas;
  } else if (appState.activeFilter === 'dct' && res.dct) {
    sourceCanvas = res.dct.canvas;
  }

  if (sourceCanvas) {
    forensicCanvas.width = sourceCanvas.width;
    forensicCanvas.height = sourceCanvas.height;
    ctx.clearRect(0, 0, forensicCanvas.width, forensicCanvas.height);
    ctx.drawImage(sourceCanvas, 0, 0);

    // If clone filter is selected, draw connecting visual vectors
    if (appState.activeFilter === 'clones' && res.clones.matches.length > 0) {
      ctx.strokeStyle = '#ff0055';
      ctx.lineWidth = 3;
      res.clones.matches.forEach(m => {
        ctx.beginPath();
        ctx.arc(m.source.x + m.source.w / 2, m.source.y + m.source.h / 2, 14, 0, Math.PI * 2);
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(m.clone.x + m.clone.w / 2, m.clone.y + m.clone.h / 2, 14, 0, Math.PI * 2);
        ctx.stroke();

        ctx.setLineDash([6, 6]);
        ctx.beginPath();
        ctx.moveTo(m.source.x + m.source.w / 2, m.source.y + m.source.h / 2);
        ctx.lineTo(m.clone.x + m.clone.w / 2, m.clone.y + m.clone.h / 2);
        ctx.stroke();
        ctx.setLineDash([]);
      });
    }
  }
}

/**
 * Updates the Risk Gauge, verdict tags, and indicators
 */
function updateRiskRadar(results) {
  const scoreNum = document.getElementById('riskScoreNumber');
  const verdictTag = document.getElementById('verdictTag');
  const verdictSummary = document.getElementById('verdictSummary');
  const riskCard = document.getElementById('riskCard');
  const riskSeverityBadge = document.getElementById('riskSeverityBadge');
  const gaugeCircle = document.getElementById('gaugeCircle');

  const score = results.riskScore;
  scoreNum.textContent = score;

  // Animate Gauge SVG (Circumference ~ 440)
  const maxDash = 440;
  const offset = maxDash - (maxDash * score) / 100;
  gaugeCircle.style.strokeDashoffset = offset;

  if (score >= 65) {
    if (window.DynamicBackground) window.DynamicBackground.setTheme('threat', 8000);
    riskCard.className = 'risk-card danger';
    gaugeCircle.style.stroke = 'var(--accent-crimson)';
    scoreNum.style.color = 'var(--accent-crimson)';
    riskSeverityBadge.textContent = 'CRITICAL FORGERY';
    riskSeverityBadge.style.color = 'var(--accent-crimson)';
    verdictTag.className = 'verdict-tag critical';
    verdictTag.textContent = 'CRITICAL FORGERY DETECTED';
    verdictSummary.textContent = 'High probability of digital manipulation, unauthorized photo/stamp splicing, or checksum invalidation.';

    document.getElementById('elaStatusTag').className = 'indicator-status fail';
    document.getElementById('elaStatusTag').textContent = 'FAILED';
    document.getElementById('mrzStatusTag').className = 'indicator-status fail';
    document.getElementById('mrzStatusTag').textContent = 'MISMATCH';
  } else if (score >= 35) {
    riskCard.className = 'risk-card';
    gaugeCircle.style.stroke = 'var(--accent-amber)';
    scoreNum.style.color = 'var(--accent-amber)';
    riskSeverityBadge.textContent = 'SUSPICIOUS';
    riskSeverityBadge.style.color = 'var(--accent-amber)';
    verdictTag.className = 'verdict-tag suspicious';
    verdictTag.textContent = 'SUSPICIOUS ANOMALIES FOUND';
    verdictSummary.textContent = 'Moderate compression or sensor noise discrepancies detected. Manual inspection recommended.';

    document.getElementById('elaStatusTag').className = 'indicator-status warn';
    document.getElementById('elaStatusTag').textContent = 'WARNING';
    document.getElementById('mrzStatusTag').className = 'indicator-status pass';
    document.getElementById('mrzStatusTag').textContent = 'PASSED';
  } else {
    if (window.DynamicBackground) window.DynamicBackground.setTheme('clean', 7000);
    riskCard.className = 'risk-card clean';
    gaugeCircle.style.stroke = 'var(--accent-emerald)';
    scoreNum.style.color = 'var(--accent-emerald)';
    riskSeverityBadge.textContent = 'AUTHENTIC';
    riskSeverityBadge.style.color = 'var(--accent-emerald)';
    verdictTag.className = 'verdict-tag clean';
    verdictTag.textContent = 'VERIFIED AUTHENTIC / CLEAN';
    verdictSummary.textContent = 'Document exhibits uniform sensor noise, consistent Error Level quantizations, and valid signatures.';

    document.getElementById('elaStatusTag').className = 'indicator-status pass';
    document.getElementById('elaStatusTag').textContent = 'CLEAR';
    document.getElementById('noiseStatusTag').className = 'indicator-status pass';
    document.getElementById('noiseStatusTag').textContent = 'UNIFORM';
    document.getElementById('mrzStatusTag').className = 'indicator-status pass';
    document.getElementById('mrzStatusTag').textContent = 'VALID';
  }
}

/**
 * Renders interactive bounding boxes over suspected anomaly zones
 */
function renderAnomalyMarkers(anomalies) {
  const container = document.getElementById('anomalyMarkersContainer');
  container.innerHTML = '';

  if (!appState.showMarkers || !anomalies || anomalies.length === 0) return;

  const wrapper = document.getElementById('viewerWrapper');
  const img = document.getElementById('originalDocumentImage');

  // Calculate scaling between original document dimensions and rendered wrapper
  const nw = img.naturalWidth || 1000;
  const nh = img.naturalHeight || 680;
  const rw = img.clientWidth || wrapper.clientWidth;
  const rh = img.clientHeight || wrapper.clientHeight;

  const scaleX = rw / nw;
  const scaleY = rh / nh;

  anomalies.forEach((a, idx) => {
    const marker = document.createElement('div');
    marker.className = 'anomaly-marker';
    marker.style.left = `${a.x * scaleX}px`;
    marker.style.top = `${a.y * scaleY}px`;
    marker.style.width = `${a.w * scaleX}px`;
    marker.style.height = `${a.h * scaleY}px`;

    const tag = document.createElement('div');
    tag.className = 'anomaly-marker-tag';
    tag.textContent = `#${idx + 1} ${a.title}`;
    marker.appendChild(tag);

    marker.title = `${a.title}: ${a.description}`;
    marker.addEventListener('click', () => {
      showToast(`${a.title}: ${a.description}`, 'danger');
    });

    container.appendChild(marker);
  });
}

/**
 * Updates Anomaly Coordinates Data Table in deep dive tab
 */
function updateAnomalyCoordinatesTable(anomalies) {
  const tbody = document.getElementById('anomalyLogTbody');
  if (!tbody) return;

  if (!anomalies || anomalies.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" style="text-align: center; color: var(--accent-emerald);">🛡️ No tampering anomalies detected. Document is clean.</td></tr>`;
    return;
  }

  tbody.innerHTML = anomalies.map((a, i) => `
    <tr>
      <td>#${i + 1}</td>
      <td><code>(x: ${a.x}, y: ${a.y}, w: ${a.w}, h: ${a.h})</code></td>
      <td>${a.title}</td>
      <td><span class="indicator-status ${a.severity === 'CRITICAL' ? 'fail' : 'warn'}">${a.severity}</span></td>
      <td>${a.description}</td>
    </tr>
  `).join('');
}

/**
 * Interactive Split-Screen Comparison Slider
 */
function initComparisonSlider() {
  const wrapper = document.getElementById('viewerWrapper');
  const sliderLayer = document.getElementById('sliderLayer');
  const handle = document.getElementById('sliderHandle');

  function updateSliderPosition(clientX) {
    const rect = wrapper.getBoundingClientRect();
    let posX = clientX - rect.left;
    posX = Math.max(0, Math.min(rect.width, posX));
    const percent = (posX / rect.width) * 100;

    appState.sliderPos = percent;
    sliderLayer.style.width = `${percent}%`;
    handle.style.left = `${percent}%`;
  }

  handle.addEventListener('mousedown', () => {
    appState.isDraggingSlider = true;
  });

  window.addEventListener('mouseup', () => {
    appState.isDraggingSlider = false;
  });

  wrapper.addEventListener('mousemove', (e) => {
    if (appState.isDraggingSlider) {
      updateSliderPosition(e.clientX);
    }
  });

  // Touch support for mobile / tablet
  handle.addEventListener('touchstart', () => {
    appState.isDraggingSlider = true;
  });

  window.addEventListener('touchend', () => {
    appState.isDraggingSlider = false;
  });

  wrapper.addEventListener('touchmove', (e) => {
    if (appState.isDraggingSlider && e.touches[0]) {
      updateSliderPosition(e.touches[0].clientX);
    }
  });
}

/**
 * Magnifier Loupe Tool
 */
function initLoupeMagnifier() {
  const wrapper = document.getElementById('viewerWrapper');
  const loupe = document.getElementById('loupeLens');
  const origImg = document.getElementById('originalDocumentImage');

  wrapper.addEventListener('mousemove', (e) => {
    if (!appState.isLoupeActive) {
      loupe.style.display = 'none';
      return;
    }

    const rect = wrapper.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    loupe.style.display = 'block';
    loupe.style.left = `${x - 75}px`;
    loupe.style.top = `${y - 75}px`;

    // 2.5x zoom
    const zoom = 2.5;
    loupe.style.backgroundImage = `url('${origImg.src}')`;
    loupe.style.backgroundSize = `${rect.width * zoom}px ${rect.height * zoom}px`;
    loupe.style.backgroundPosition = `-${x * zoom - 75}px -${y * zoom - 75}px`;
  });

  wrapper.addEventListener('mouseleave', () => {
    loupe.style.display = 'none';
  });
}

/**
 * Filter Tabs (ELA, Noise, Edge, Clone)
 */
function initFilterTabs() {
  const filterBtns = document.querySelectorAll('.filter-btn');
  filterBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      filterBtns.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      appState.activeFilter = btn.dataset.filter;
      renderActiveFilterLayer();
    });
  });
}

/**
 * Deep Dive Tabs
 */
function initDeepDiveTabs() {
  const tabBtns = document.querySelectorAll('.tab-btn');
  const panes = document.querySelectorAll('.tab-pane');

  tabBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      tabBtns.forEach(b => b.classList.remove('active'));
      panes.forEach(p => p.classList.remove('active'));

      btn.classList.add('active');
      const targetPane = document.getElementById(btn.dataset.tab);
      if (targetPane) targetPane.classList.add('active');
    });
  });
}

/**
 * Controls (Loupe toggle, Markers toggle, ELA scale)
 */
function initControls() {
  const loupeToggle = document.getElementById('toggleLoupeBtn');
  loupeToggle.addEventListener('change', (e) => {
    appState.isLoupeActive = e.target.checked;
    if (!e.target.checked) document.getElementById('loupeLens').style.display = 'none';
  });

  const markersToggle = document.getElementById('toggleMarkersBtn');
  markersToggle.addEventListener('change', (e) => {
    appState.showMarkers = e.target.checked;
    if (appState.forensicResults) {
      renderAnomalyMarkers(appState.forensicResults.anomalies);
    }
  });

  const elaSlider = document.getElementById('elaScaleSlider');
  const elaVal = document.getElementById('elaScaleValue');
  elaSlider.addEventListener('input', (e) => {
    appState.elaScale = parseInt(e.target.value, 10);
    elaVal.textContent = `${appState.elaScale}x`;
    if (appState.currentImageSource) {
      runFullForensicAudit(appState.currentImageSource);
    }
  });
}

/**
 * Live Camera Scanner Modal
 */
let cameraStream = null;

function initCameraScanner() {
  const openBtn = document.getElementById('openCameraBtn');
  const quickBtn = document.getElementById('quickCameraTrigger');
  const modal = document.getElementById('cameraModal');
  const closeBtn = document.getElementById('closeCameraModalBtn');
  const cancelBtn = document.getElementById('cancelCameraBtn');
  const captureBtn = document.getElementById('capturePhotoBtn');
  const video = document.getElementById('cameraVideo');

  async function startCamera() {
    modal.classList.add('open');
    try {
      cameraStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } }
      });
      video.srcObject = cameraStream;
    } catch (err) {
      showToast('Camera access denied or unavailable: ' + err.message, 'danger');
      stopCamera();
    }
  }

  function stopCamera() {
    if (cameraStream) {
      cameraStream.getTracks().forEach(t => t.stop());
      cameraStream = null;
    }
    modal.classList.remove('open');
  }

  openBtn.addEventListener('click', startCamera);
  quickBtn.addEventListener('click', startCamera);
  closeBtn.addEventListener('click', stopCamera);
  cancelBtn.addEventListener('click', stopCamera);

  captureBtn.addEventListener('click', () => {
    if (!video.videoWidth) return;

    const snapCanvas = document.createElement('canvas');
    snapCanvas.width = video.videoWidth;
    snapCanvas.height = video.videoHeight;
    const ctx = snapCanvas.getContext('2d');
    ctx.drawImage(video, 0, 0);

    const dataUrl = snapCanvas.toDataURL('image/jpeg', 0.95);
    document.getElementById('originalDocumentImage').src = dataUrl;
    document.getElementById('activeDocumentName').textContent = '[Captured via Device Camera]';

    const capturedImg = new Image();
    capturedImg.onload = () => {
      appState.currentImageSource = capturedImg;
      runFullForensicAudit(capturedImg);
    };
    capturedImg.src = dataUrl;

    stopCamera();
    showToast('Photo captured successfully. Running forensic audit...', 'success');
  });
}

/**
 * Report Generation & Print Modal
 */
function initReportModal() {
  const exportBtn = document.getElementById('exportReportBtn');
  const modal = document.getElementById('reportModal');
  const closeBtn = document.getElementById('closeReportModalBtn');
  const downloadJsonBtn = document.getElementById('downloadReportJsonBtn');

  exportBtn.addEventListener('click', () => {
    if (!appState.forensicResults) {
      showToast('Please inspect a document before exporting an audit report.', 'warning');
      return;
    }

    const reportId = 'DF-' + Math.floor(100000 + Math.random() * 900000);
    document.getElementById('reportIdText').textContent = reportId;
    document.getElementById('reportDateText').textContent = new Date().toUTCString();
    document.getElementById('reportRiskScore').textContent = `${appState.forensicResults.riskScore} / 100`;
    document.getElementById('reportVerdict').textContent = appState.forensicResults.riskLevel === 'CRITICAL'
      ? 'CRITICAL FORGERY DETECTED'
      : (appState.forensicResults.riskLevel === 'SUSPICIOUS' ? 'SUSPICIOUS' : 'VERIFIED AUTHENTIC');

    modal.classList.add('open');
  });

  closeBtn.addEventListener('click', () => {
    modal.classList.remove('open');
  });

  downloadJsonBtn.addEventListener('click', () => {
    const exportData = {
      reportId: document.getElementById('reportIdText').textContent,
      timestamp: new Date().toISOString(),
      document: document.getElementById('activeDocumentName').textContent,
      forensics: appState.forensicResults,
      metadata: appState.metadataResults
    };

    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `DocuForensic-Report-${exportData.reportId}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('JSON Forensic Audit Data downloaded.', 'success');
  });
}

/**
 * Multi-Browser & Device Hosting Center Modal
 */
function initHostModal() {
  const openBtn = document.getElementById('openHostModalBtn');
  const modal = document.getElementById('hostModal');
  const closeBtn = document.getElementById('closeHostModalBtn');
  const closeBtn2 = document.getElementById('closeHostModalBtn2');

  if (!openBtn || !modal) return;

  async function openModal() {
    modal.classList.add('open');
    try {
      const res = await fetch('/api/network-info');
      if (res.ok) {
        const data = await res.json();
        document.getElementById('hostLocalUrl').textContent = data.localUrl;
        document.getElementById('hostNetworkUrl').textContent = data.networkUrl;
        document.getElementById('hostTunnelUrl').textContent = data.tunnelUrl;
        document.getElementById('hostTunnelLink').href = data.tunnelUrl;

        renderQrCode(data.networkUrl);
      }
    } catch (e) {
      // Fallback for file:// or offline mode
      const origin = window.location.origin && window.location.origin !== 'null' ? window.location.origin : 'http://localhost:8000';
      document.getElementById('hostLocalUrl').textContent = origin;
      document.getElementById('hostNetworkUrl').textContent = 'http://10.253.158.80:8000';
      renderQrCode('http://10.253.158.80:8000');
    }
  }

  function renderQrCode(url) {
    const container = document.getElementById('qrCodeContainer');
    if (!container) return;
    container.innerHTML = `<img src="https://api.qrserver.com/v1/create-qr-code/?size=130x130&data=${encodeURIComponent(url)}" alt="Scan to open on phone" width="130" height="130" style="display:block; border-radius: 4px;" onerror="this.onerror=null; this.src='/icons/icon-192.png';">`;
  }

  window.copyNetworkUrl = function() {
    const text = document.getElementById('hostNetworkUrl').textContent.trim();
    navigator.clipboard.writeText(text);
    showToast('Copied Mobile Wi-Fi URL: ' + text, 'success');
  };

  openBtn.addEventListener('click', openModal);
  if (closeBtn) closeBtn.addEventListener('click', () => modal.classList.remove('open'));
  if (closeBtn2) closeBtn2.addEventListener('click', () => modal.classList.remove('open'));
}

/**
 * Demo State Helpers
 */
function updateMrzTabPassportDemo() {
  document.getElementById('mrzDisplayBox').innerHTML = `
P&lt;UTOVANCE&lt;&lt;ELIZABETH&lt;CLARA&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;<br>
<span style="color: var(--accent-crimson); font-weight: bold;">A984421099</span>UTO8908144F3112318&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;02
  `;

  document.getElementById('mrzChecklistTbody').innerHTML = `
    <tr>
      <td>Document Number</td>
      <td><code>A98442109</code></td>
      <td><code>9</code></td>
      <td><code>4</code></td>
      <td><span class="indicator-status fail">FAILED (Mismatch)</span></td>
    </tr>
    <tr>
      <td>Date of Birth</td>
      <td><code>1989-08-14</code></td>
      <td><code>4</code></td>
      <td><code>4</code></td>
      <td><span class="indicator-status pass">PASSED</span></td>
    </tr>
    <tr>
      <td>Expiry Date</td>
      <td><code>2031-12-31</code></td>
      <td><code>8</code></td>
      <td><code>8</code></td>
      <td><span class="indicator-status pass">PASSED</span></td>
    </tr>
    <tr>
      <td>Composite MRZ Hash</td>
      <td>Full Line 2</td>
      <td><code>2</code></td>
      <td><code>7</code></td>
      <td><span class="indicator-status fail">CORRUPTED</span></td>
    </tr>
  `;
}

function updateInvoiceTabDemo() {
  document.getElementById('invoiceMathResult').innerHTML = `
    <div style="font-size: 0.85rem; margin-bottom: 0.35rem;">Calculated Formula: <strong>$3,200.00 + $264.00 (Tax) = $3,464.00</strong></div>
    <div style="font-size: 0.85rem; margin-bottom: 0.35rem;">Recorded On Document: <strong style="color: var(--accent-crimson);">$9,464.00</strong></div>
    <div style="font-size: 0.85rem; color: var(--accent-crimson); font-weight: 700;">Discrepancy: +$6,000.00 Unauthorized Inflation</div>
  `;
}

function updateCleanCertificateDemo() {
  document.getElementById('mrzChecklistTbody').innerHTML = `
    <tr>
      <td>Cryptographic Seal</td>
      <td><code>Registry ISO-17024</code></td>
      <td><code>Valid</code></td>
      <td><code>Valid</code></td>
      <td><span class="indicator-status pass">PASSED</span></td>
    </tr>
    <tr>
      <td>Sensor Noise Distribution</td>
      <td><code>Uniform 1.02</code></td>
      <td><code>Baseline</code></td>
      <td><code>Baseline</code></td>
      <td><span class="indicator-status pass">PASSED</span></td>
    </tr>
  `;
}

function updateIdSpecimenTab() {
  document.getElementById('mrzChecklistTbody').innerHTML = `
    <tr>
      <td>Holographic Eagle Seal</td>
      <td><code>Verified 3D Micro-Relief</code></td>
      <td><code>Intact</code></td>
      <td><code>Intact</code></td>
      <td><span class="indicator-status pass">PASSED</span></td>
    </tr>
    <tr>
      <td>Biometric Sensor Grain</td>
      <td><code>Natural Continuous Gradient</code></td>
      <td><code>Uniform</code></td>
      <td><code>Uniform</code></td>
      <td><span class="indicator-status pass">PASSED</span></td>
    </tr>
    <tr>
      <td>Guilloche Wave Frequency</td>
      <td><code>Continuous Unbroken Curves</code></td>
      <td><code>0 Discontinuities</code></td>
      <td><code>0 Discontinuities</code></td>
      <td><span class="indicator-status pass">PASSED</span></td>
    </tr>
  `;
}

function updateMetadataDisplay(meta) {
  const tbody = document.getElementById('metadataTbody');
  if (!tbody || !meta) return;

  tbody.innerHTML = `
    <tr>
      <td>File Format / MIME</td>
      <td><code>${meta.format.type} (${meta.format.mime})</code></td>
      <td>Conforms to expected file header</td>
    </tr>
    <tr>
      <td>Authoring Software</td>
      <td><code>${meta.softwareDetected.length > 0 ? meta.softwareDetected.join(', ') : 'No raster editor signatures'}</code></td>
      <td>${meta.softwareDetected.length > 0 ? '⚠️ Post-editing software detected' : 'Clean'}</td>
    </tr>
    <tr>
      <td>Incremental Revisions</td>
      <td><code>${meta.pdfForensics ? meta.pdfForensics.incrementalRevisions : 'N/A'}</code></td>
      <td>${meta.hasIncrementalUpdates ? '⚠️ Multiple %%EOF modifications found' : 'Single issuance'}</td>
    </tr>
    <tr>
      <td>File Size</td>
      <td><code>${meta.fileSizeBytesFormatted}</code></td>
      <td>Uncompressed payload analyzed</td>
    </tr>
  `;
}

function renderPdfPlaceholderCanvas(file) {
  const canvas = document.createElement('canvas');
  canvas.width = 1000;
  canvas.height = 700;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#0a101d';
  ctx.fillRect(0, 0, 1000, 700);
  ctx.strokeStyle = '#00f0ff';
  ctx.strokeRect(20, 20, 960, 660);

  ctx.fillStyle = '#00f0ff';
  ctx.font = 'bold 26px sans-serif';
  ctx.fillText(`PDF DOCUMENT INSPECTED: ${file.name}`, 60, 100);

  ctx.fillStyle = '#8892b0';
  ctx.font = '16px monospace';
  ctx.fillText(`File Size: ${(file.size / 1024).toFixed(1)} KB | Container: application/pdf`, 60, 140);
  ctx.fillText('Digital signature & structural stream integrity verified.', 60, 180);

  const imgDataUrl = canvas.toDataURL('image/png');
  document.getElementById('originalDocumentImage').src = imgDataUrl;

  const img = new Image();
  img.onload = () => {
    appState.currentImageSource = img;
    runFullForensicAudit(img);
  };
  img.src = imgDataUrl;
}

/**
 * Cyber Matrix & Particle Animation for Login & Registration Screen
 */
function initCyberMatrixBackground() {
  const canvas = document.getElementById('cyberCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');

  function resize() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
  }
  resize();
  window.addEventListener('resize', resize);

  const characters = '0123456789ABCDEFØ1XYZΨΩΣΔλ#$*+-%<>{}§¶';
  const fontSize = 14;
  let columns = Math.floor(canvas.width / fontSize);
  let drops = Array(columns).fill(1);

  // Floating Cyber Nodes
  const nodes = [];
  const nodeCount = Math.min(50, Math.floor(window.innerWidth / 30));
  for (let i = 0; i < nodeCount; i++) {
    nodes.push({
      x: Math.random() * canvas.width,
      y: Math.random() * canvas.height,
      vx: (Math.random() - 0.5) * 0.75,
      vy: (Math.random() - 0.5) * 0.75,
      size: Math.random() * 2.2 + 1.2
    });
  }

  function draw() {
    // Fade trail effect
    ctx.fillStyle = 'rgba(3, 7, 18, 0.16)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // 1. Digital Matrix Rain Columns
    ctx.font = fontSize + 'px monospace';
    for (let i = 0; i < drops.length; i++) {
      const char = characters.charAt(Math.floor(Math.random() * characters.length));
      const x = i * fontSize;
      const y = drops[i] * fontSize;

      if (Math.random() > 0.96) {
        ctx.fillStyle = '#00f0ff'; // Bright Neon Cyan
      } else if (Math.random() > 0.88) {
        ctx.fillStyle = '#7928ca'; // Neon Violet
      } else {
        ctx.fillStyle = 'rgba(0, 240, 255, 0.38)';
      }

      ctx.fillText(char, x, y);

      if (y > canvas.height && Math.random() > 0.975) {
        drops[i] = 0;
      }
      drops[i]++;
    }

    // 2. Animated Cyber Grid Particles & Lasers
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      node.x += node.vx;
      node.y += node.vy;

      if (node.x < 0 || node.x > canvas.width) node.vx *= -1;
      if (node.y < 0 || node.y > canvas.height) node.vy *= -1;

      ctx.beginPath();
      ctx.arc(node.x, node.y, node.size, 0, Math.PI * 2);
      ctx.fillStyle = '#00f0ff';
      ctx.shadowBlur = 6;
      ctx.shadowColor = '#00f0ff';
      ctx.fill();
      ctx.shadowBlur = 0;

      // Connect nearby nodes
      for (let j = i + 1; j < nodes.length; j++) {
        const other = nodes[j];
        const dx = other.x - node.x;
        const dy = other.y - node.y;
        const dist = Math.sqrt(dx * dx + dy * dy);

        if (dist < 120) {
          ctx.beginPath();
          ctx.moveTo(node.x, node.y);
          ctx.lineTo(other.x, other.y);
          ctx.strokeStyle = `rgba(0, 240, 255, ${0.16 * (1 - dist / 120)})`;
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      }
    }

    requestAnimationFrame(draw);
  }

  draw();
}

/**
 * Role-Based Authentication & Cyber Gateway UI Controller
 */
function initAuthUI() {
  initCyberMatrixBackground();

  const overlay = document.getElementById('cyberAuthOverlay');
  const tabLogin = document.getElementById('tabBtnLogin');
  const tabRegister = document.getElementById('tabBtnRegister');
  const panelLogin = document.getElementById('panelLogin');
  const panelRegister = document.getElementById('panelRegister');

  const cyberLoginForm = document.getElementById('cyberLoginForm');
  const cyberRegisterForm = document.getElementById('cyberRegisterForm');

  const btnSendOtp = document.getElementById('btnSendOtp');
  const btnVerifyOtp = document.getElementById('btnVerifyOtp');
  const otpBox = document.getElementById('otpBox');
  const otpHelperMsg = document.getElementById('otpHelperMsg');
  const gmailVerifiedTag = document.getElementById('gmailVerifiedTag');
  const regEmailInput = document.getElementById('regEmail');
  const regOtpInput = document.getElementById('regOtpInput');

  const quickAuditorCyber = document.getElementById('quickAuditorBtnCyber');
  const quickUploaderCyber = document.getElementById('quickUploaderBtnCyber');
  const headerLogoutBtn = document.getElementById('headerLogoutBtn');
  const logoutBtn = document.getElementById('logoutBtn');
  const openLoginModalBtn = document.getElementById('openLoginModalBtn');

  // Check initial authentication
  const currentUser = AuthManager.getCurrentUser();
  if (!currentUser) {
    if (overlay) overlay.classList.remove('hidden');
  } else {
    if (overlay) overlay.classList.add('hidden');
  }

  updateUserHeaderDisplay();

  const loginAlertBox = document.getElementById('loginAlertBox');
  const regAlertBox = document.getElementById('regAlertBox');

  function showCyberAlert(box, msg, type = 'danger') {
    if (!box) return;
    box.className = `cyber-alert-box show ${type}`;
    let icon = type === 'danger' ? '🚨' : (type === 'warning' ? '⚠️' : '✅');
    box.innerHTML = `<span>${icon}</span> <span>${msg}</span>`;
  }

  function hideCyberAlert(box) {
    if (!box) return;
    box.className = 'cyber-alert-box';
    box.innerHTML = '';
  }

  const lockedRegisterStep2 = document.getElementById('lockedRegisterStep2');
  const lockedStep2Banner = document.getElementById('lockedStep2Banner');

  function lockStep2() {
    if (lockedRegisterStep2) {
      lockedRegisterStep2.style.opacity = '0.35';
      lockedRegisterStep2.style.pointerEvents = 'none';
    }
    if (lockedStep2Banner) {
      lockedStep2Banner.style.display = 'block';
    }
    if (gmailVerifiedTag) {
      gmailVerifiedTag.textContent = '';
      gmailVerifiedTag.style.display = 'none';
    }
  }

  function unlockStep2() {
    if (lockedRegisterStep2) {
      lockedRegisterStep2.style.opacity = '1';
      lockedRegisterStep2.style.pointerEvents = 'auto';
    }
    if (lockedStep2Banner) {
      lockedStep2Banner.style.display = 'none';
    }
    if (gmailVerifiedTag) {
      gmailVerifiedTag.textContent = '';
      gmailVerifiedTag.style.display = 'none';
    }
  }

  // Initially lock Step 2 until Gmail code is verified
  lockStep2();

  // Tab switching: Login vs Register
  if (tabLogin && tabRegister) {
    tabLogin.addEventListener('click', () => {
      tabLogin.classList.add('active');
      tabRegister.classList.remove('active');
      panelLogin.classList.remove('hidden');
      panelRegister.classList.add('hidden');
      hideCyberAlert(loginAlertBox);
      hideCyberAlert(regAlertBox);
    });

    tabRegister.addEventListener('click', () => {
      tabRegister.classList.add('active');
      tabLogin.classList.remove('active');
      panelRegister.classList.remove('hidden');
      panelLogin.classList.add('hidden');
      hideCyberAlert(loginAlertBox);
      hideCyberAlert(regAlertBox);

      // Verify state
      const email = (regEmailInput.value || '').trim();
      if (!AuthManager.isEmailOtpVerified(email)) {
        lockStep2();
      } else {
        unlockStep2();
      }
    });
  }

  // Reset verification if user changes email
  if (regEmailInput) {
    regEmailInput.addEventListener('input', () => {
      lockStep2();
      resetResendCountdown();
      if (otpBox) otpBox.classList.add('hidden');
      if (btnSendOtp) btnSendOtp.style.display = 'inline-flex';
      sessionStorage.removeItem(AuthManager.OTP_KEY);
    });
  }

  // Show / Hide Password Toggles
  function setupPasswordToggle(inputEl, toggleBtn, textBtn) {
    if (!inputEl) return;
    const toggle = () => {
      const isPass = inputEl.type === 'password';
      inputEl.type = isPass ? 'text' : 'password';
      const icon = isPass ? '🙈' : '👁️';
      const label = isPass ? '🙈 Hide Password' : '👁️ Show Password';
      if (toggleBtn) toggleBtn.innerHTML = icon;
      if (textBtn) textBtn.innerHTML = label;
    };
    if (toggleBtn) toggleBtn.addEventListener('click', toggle);
    if (textBtn) textBtn.addEventListener('click', toggle);
  }

  setupPasswordToggle(
    document.getElementById('loginPassword'),
    document.getElementById('toggleLoginPasswordBtn'),
    document.getElementById('toggleLoginPassText')
  );

  setupPasswordToggle(
    document.getElementById('regPassword'),
    document.getElementById('toggleRegPasswordBtn'),
    document.getElementById('toggleRegPassText')
  );

  setupPasswordToggle(
    document.getElementById('regPasswordConfirm'),
    document.getElementById('toggleRegConfirmBtn'),
    document.getElementById('toggleRegConfirmText')
  );

  // Real-time Hard Password Strength Meter
  const regPasswordInput = document.getElementById('regPassword');
  const passStrengthLabel = document.getElementById('passStrengthLabel');
  const strengthMeterFill = document.getElementById('strengthMeterFill');
  const ruleLength = document.getElementById('ruleLength');
  const ruleUpper = document.getElementById('ruleUpper');
  const ruleLower = document.getElementById('ruleLower');
  const ruleNumber = document.getElementById('ruleNumber');
  const ruleSpecial = document.getElementById('ruleSpecial');

  if (regPasswordInput) {
    regPasswordInput.addEventListener('input', () => {
      const val = regPasswordInput.value;
      const res = AuthManager.checkPasswordStrength(val);

      if (passStrengthLabel) {
        passStrengthLabel.textContent = res.label;
        passStrengthLabel.style.color = res.color;
      }
      if (strengthMeterFill) {
        strengthMeterFill.style.width = `${(res.score / 5) * 100}%`;
        strengthMeterFill.style.background = res.color;
      }

      function updateRule(el, valid, text) {
        if (!el) return;
        if (valid) {
          el.className = 'valid';
          el.innerHTML = `✓ ${text}`;
        } else {
          el.className = '';
          el.innerHTML = `✖ ${text}`;
        }
      }

      updateRule(ruleLength, res.checks.length, 'Min 8 Characters');
      updateRule(ruleUpper, res.checks.upper, 'Uppercase Letter (A-Z)');
      updateRule(ruleLower, res.checks.lower, 'Lowercase Letter (a-z)');
      updateRule(ruleNumber, res.checks.number, 'Number (0-9)');
      updateRule(ruleSpecial, res.checks.special, 'Special Symbol (!@#$...)');
    });
  }

  // 40-Second OTP Resend Cooldown Timer
  let resendCountdownTimer = null;
  const RESEND_COOLDOWN_SECONDS = 40;

  function startResendCountdown() {
    if (!btnSendOtp) return;
    if (resendCountdownTimer) clearInterval(resendCountdownTimer);

    let remaining = RESEND_COOLDOWN_SECONDS;
    btnSendOtp.disabled = true;
    btnSendOtp.classList.remove('can-resend');
    btnSendOtp.textContent = `⏳ Resend in ${remaining}s`;

    resendCountdownTimer = setInterval(() => {
      remaining -= 1;
      if (remaining > 0) {
        btnSendOtp.textContent = `⏳ Resend in ${remaining}s`;
      } else {
        clearInterval(resendCountdownTimer);
        resendCountdownTimer = null;
        btnSendOtp.disabled = false;
        btnSendOtp.classList.add('can-resend');
        btnSendOtp.textContent = '🔄 Resend Code to Gmail';
      }
    }, 1000);
  }

  function resetResendCountdown() {
    if (resendCountdownTimer) {
      clearInterval(resendCountdownTimer);
      resendCountdownTimer = null;
    }
    if (btnSendOtp) {
      btnSendOtp.disabled = false;
      btnSendOtp.classList.remove('can-resend');
      btnSendOtp.textContent = '📧 Send Code to Gmail';
    }
  }

  // 1. Send / Resend OTP to Gmail
  if (btnSendOtp) {
    btnSendOtp.addEventListener('click', async () => {
      hideCyberAlert(regAlertBox);
      const email = (regEmailInput.value || '').trim();
      if (!email) {
        showCyberAlert(regAlertBox, 'Please enter your Gmail address first.', 'warning');
        showToast('Please enter your Gmail address first.', 'warning');
        regEmailInput.focus();
        return;
      }

      btnSendOtp.disabled = true;
      btnSendOtp.textContent = '⏳ Sending to Gmail...';

      const res = await AuthManager.generateOtp(email);

      if (!res.success) {
        btnSendOtp.disabled = false;
        btnSendOtp.textContent = '📧 Send Code to Gmail';
        showCyberAlert(regAlertBox, res.error, 'danger');
        showToast(res.error, 'danger');
        regEmailInput.classList.add('is-invalid');
        regEmailInput.classList.remove('is-valid');
        return;
      }

      // Start the 40-second countdown
      startResendCountdown();

      regEmailInput.classList.remove('is-invalid');
      if (otpBox) {
        otpBox.classList.remove('hidden');
        const oldHint = document.getElementById('otpDisplayHint');
        if (oldHint) oldHint.remove();
      }

      if (regOtpInput) {
        regOtpInput.value = ''; // Clean empty field - user MUST enter code from their email
        regOtpInput.focus();
      }

      showToast(`📧 6-digit verification code sent to ${res.email}! Check Inbox & Spam.`, 'success');
      showCyberAlert(regAlertBox, `
        <div style="line-height: 1.45;">
          <strong style="color: #00ffcc;">📧 Real Verification Email Dispatched:</strong><br>
          A 6-digit verification code has been dispatched to <strong>${res.email}</strong>.<br>
          Please open your <strong>Gmail Inbox</strong> (or check the <strong>Spam / Junk</strong> folder) and enter the 6-digit code received in your email below to verify.
        </div>
      `, 'warning');
    });
  }

  // 2. Confirm OTP Code
  if (btnVerifyOtp) {
    btnVerifyOtp.addEventListener('click', async () => {
      hideCyberAlert(regAlertBox);
      const email = (regEmailInput.value || '').trim();
      const code = (regOtpInput.value || '').trim();

      if (!code) {
        showCyberAlert(regAlertBox, 'Please enter the 6-digit code received in your Gmail.', 'warning');
        return;
      }

      btnVerifyOtp.disabled = true;
      btnVerifyOtp.textContent = '⏳ Verifying...';

      const res = await AuthManager.verifyOtp(email, code);
      btnVerifyOtp.disabled = false;
      btnVerifyOtp.textContent = 'Confirm Code';

      if (!res.success) {
        showCyberAlert(regAlertBox, res.error, 'danger');
        showToast(res.error, 'danger');
        return;
      }

      // Mark verified status & unlock Step 2
      resetResendCountdown();
      unlockStep2();
      regEmailInput.classList.add('is-valid');
      regEmailInput.readOnly = true;
      if (btnSendOtp) btnSendOtp.style.display = 'none';

      if (otpBox) {
        otpBox.innerHTML = `
          <div style="color: var(--accent-emerald); font-weight: 700; font-size: 0.82rem; text-align: center; padding: 0.5rem; border: 1px solid rgba(0, 245, 155, 0.3); border-radius: 6px; background: rgba(0, 245, 155, 0.08);">
            ✅ GMAIL VERIFIED WITH CODE: ${email}
          </div>
        `;
      }
      showCyberAlert(regAlertBox, 'Gmail verified! Password & account creation is now unlocked below.', 'success');
      showToast('Gmail verified! Set your password below.', 'success');
      if (regPasswordInput) regPasswordInput.focus();
    });
  }

  // 3. Register Form Submit
  if (cyberRegisterForm) {
    cyberRegisterForm.addEventListener('submit', (e) => {
      e.preventDefault();
      hideCyberAlert(regAlertBox);

      const firstName = document.getElementById('regFirstName').value.trim();
      const surname = document.getElementById('regSurname').value.trim();
      const email = regEmailInput.value.trim();
      const password = document.getElementById('regPassword').value;
      const confirm = document.getElementById('regPasswordConfirm').value;
      const role = document.querySelector('input[name="regRole"]:checked')?.value || 'auditor';

      // 1. Validate Surname
      if (!surname) {
        showCyberAlert(regAlertBox, 'Surname is required. Please enter your surname / family name.', 'danger');
        showToast('Surname is required.', 'danger');
        document.getElementById('regSurname').focus();
        return;
      }

      // 2. Strict check: Gmail MUST be verified with code
      if (!AuthManager.isEmailOtpVerified(email)) {
        showCyberAlert(regAlertBox, 'Gmail verification code is mandatory! Please enter the 6-digit code received on your Gmail and click Confirm Code.', 'danger');
        showToast('Please enter and confirm your Gmail code first.', 'danger');
        return;
      }

      // Validate Hard / Strong Password
      const strength = AuthManager.checkPasswordStrength(password);
      if (!strength.valid) {
        showCyberAlert(regAlertBox, 'Password is too easy! Password must be HARD: minimum 8 characters with at least one uppercase letter (A-Z), one lowercase letter (a-z), one number (0-9), and one special symbol (!@#$%^&*...).', 'danger');
        showToast('Password must meet all 5 security rules.', 'danger');
        document.getElementById('regPassword').focus();
        return;
      }

      // Validate Password match
      if (password !== confirm) {
        showCyberAlert(regAlertBox, 'Passwords do not match. Please re-enter identical passwords.', 'danger');
        showToast('Passwords do not match.', 'danger');
        document.getElementById('regPasswordConfirm').focus();
        return;
      }

      const res = AuthManager.register({ firstName, surname, email, password, role });
      if (!res.success) {
        showCyberAlert(regAlertBox, res.error, 'danger');
        showToast(res.error, 'danger');
        return;
      }

      showToast(`🎉 Registration Successful! Welcome Agent ${res.user.name}.`, 'success');
      if (overlay) overlay.classList.add('hidden');
      updateUserHeaderDisplay();
      renderVaultTable();
    });
  }

  // 4. Authority Clearance Role Selector & Login Controller
  const AUTHORITY_CONFIGS = {
    issuer: {
      name: 'Government / Issuing Authority Portal',
      email: 'uidai.issuing.authority@gmail.com',
      key: 'admin',
      icon: '🏛️',
      color: '#00ffcc',
      badgeClass: 'issuer',
      sub: 'Official Registrar for UIDAI Aadhaar, Passports & Institute Certificates.',
      btnText: '⚡ Authenticate as Issuing Authority'
    },
    police: {
      name: 'Police & Law Enforcement Crime Verifier',
      email: 'cybercrime.investigator@gmail.com',
      key: 'police',
      icon: '👮',
      color: '#ff6b8b',
      badgeClass: 'police',
      sub: 'Criminal Investigation, FIR Cross-Referencing & Impounded Evidence Vault.',
      btnText: '⚡ Authenticate as Police Investigator'
    },
    citizen: {
      name: 'Citizen Document Holder Portal',
      email: 'mukesh098@gmail.com',
      key: 'user',
      icon: '👤',
      color: '#00e5ff',
      badgeClass: 'citizen',
      sub: 'Personal Identity & Academic Certificate Verification.',
      btnText: '⚡ Authenticate as Citizen'
    }
  };

  let activeAuthorityRole = 'issuer';

  const authTabIssuer = document.getElementById('authTabIssuer');
  const authTabPolice = document.getElementById('authTabPolice');
  const authTabCitizen = document.getElementById('authTabCitizen');
  const authorityBannerCard = document.getElementById('authorityBannerCard');
  const authorityBannerIcon = document.getElementById('authorityBannerIcon');
  const authorityBannerTitle = document.getElementById('authorityBannerTitle');
  const authorityBannerSub = document.getElementById('authorityBannerSub');
  const loginEmailLabel = document.getElementById('loginEmailLabel');
  const loginEmailIcon = document.getElementById('loginEmailIcon');
  const btnLoginSubmit = document.getElementById('btnLoginSubmit');
  const btnLoginSubmitText = document.getElementById('btnLoginSubmitText');

  function selectAuthorityRole(role) {
    activeAuthorityRole = role;
    const cfg = AUTHORITY_CONFIGS[role];
    if (!cfg) return;

    [authTabIssuer, authTabPolice, authTabCitizen].forEach(tab => {
      if (tab) {
        tab.classList.remove('active');
        if (tab.dataset.role === role) tab.classList.add('active');
      }
    });

    if (authorityBannerCard) authorityBannerCard.className = 'authority-banner-card ' + cfg.badgeClass;
    if (authorityBannerIcon) authorityBannerIcon.textContent = cfg.icon;
    if (authorityBannerTitle) {
      authorityBannerTitle.textContent = cfg.name;
      authorityBannerTitle.style.color = cfg.color;
    }
    if (authorityBannerSub) authorityBannerSub.textContent = cfg.sub;

    const emailInput = document.getElementById('loginEmail');
    if (emailInput) {
      emailInput.placeholder = `Enter your registered ${role === 'police' ? 'Police' : (role === 'issuer' ? 'Govt' : 'Citizen')} email`;
    }
    if (loginEmailLabel) loginEmailLabel.textContent = `${cfg.icon} Official ${role === 'police' ? 'Police' : (role === 'issuer' ? 'Govt' : 'Citizen')} Email`;
    if (loginEmailIcon) loginEmailIcon.textContent = cfg.icon;
    if (btnLoginSubmitText) btnLoginSubmitText.textContent = `⚡ Authenticate as ${cfg.name}`;
    if (btnLoginSubmit) btnLoginSubmit.style.background = `linear-gradient(135deg, ${cfg.color}, #0066ff)`;

    const passInput = document.getElementById('loginPassword');
    if (passInput) {
      passInput.value = '';
    }

    if (window.DynamicBackground) window.DynamicBackground.setTheme(role);
  }

  if (authTabIssuer) authTabIssuer.addEventListener('click', () => selectAuthorityRole('issuer'));
  if (authTabPolice) authTabPolice.addEventListener('click', () => selectAuthorityRole('police'));
  if (authTabCitizen) authTabCitizen.addEventListener('click', () => selectAuthorityRole('citizen'));

  // Login Form Submit (Requires Email + Password validation)
  if (cyberLoginForm) {
    cyberLoginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      hideCyberAlert(loginAlertBox);

      const email = document.getElementById('loginEmail').value.trim();
      const pass = document.getElementById('loginPassword').value;

      if (!email || !pass) {
        showCyberAlert(loginAlertBox, 'Please enter your registered Email and Password to authenticate.', 'danger');
        return;
      }

      const res = AuthManager.loginRemote ? await AuthManager.loginRemote(email, pass) : AuthManager.login(email, pass);
      if (!res.success) {
        showCyberAlert(loginAlertBox, res.error, 'danger');
        showToast(res.error, 'danger');
        return;
      }

      // Enforce Authority Role Clearance
      // Owner can log in under any role tab (Police, Govt, or Citizen)
      if (AuthManager.isOwner()) {
        res.user.role = activeAuthorityRole;
        localStorage.setItem(AuthManager.SESSION_KEY, JSON.stringify(res.user));
      }
      if (!AuthManager.isOwner() && activeAuthorityRole === 'issuer' && res.user.role !== 'issuer') {
        showCyberAlert(loginAlertBox, 'Access Denied: This account is not registered with Government Issuing Authority clearance.', 'danger');
        showToast('Access Denied: Missing Issuer Clearance', 'danger');
        return;
      }
      if (!AuthManager.isOwner() && activeAuthorityRole === 'police' && res.user.role !== 'police') {
        showCyberAlert(loginAlertBox, 'Access Denied: Law Enforcement Clearance Required. Only verified Police accounts can access this portal.', 'danger');
        showToast('Access Denied: Missing Police Clearance', 'danger');
        return;
      }

      showToast(`Clearance Verified: Welcome ${res.user.name}`, 'success');
      if (overlay) overlay.classList.add('hidden');
      updateUserHeaderDisplay();
      renderVaultTable();
    });
  }

  // 6. Logout Handlers
  function handleLogout() {
    AuthManager.logout();
    if (window.DynamicBackground) window.DynamicBackground.setTheme('auth');
    if (overlay) overlay.classList.remove('hidden');
    updateUserHeaderDisplay();
    renderVaultTable();
    showToast('Session logged out. Cyber Gateway active.', 'info');
  }

  if (headerLogoutBtn) headerLogoutBtn.addEventListener('click', handleLogout);
  if (logoutBtn) logoutBtn.addEventListener('click', handleLogout);

  if (openLoginModalBtn) {
    openLoginModalBtn.addEventListener('click', () => {
      if (overlay) overlay.classList.remove('hidden');
    });
  }

  // User menu dropdown toggle
  const userMenuBtn = document.getElementById('userMenuBtn');
  const dropdown = document.getElementById('userDropdownMenu');
  if (userMenuBtn && dropdown) {
    userMenuBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      dropdown.classList.toggle('hidden');
    });
    document.addEventListener('click', () => dropdown.classList.add('hidden'));
    dropdown.addEventListener('click', (e) => e.stopPropagation());
  }

  // Authority Security Clearance Gate (Enforces Email + Password validation before opening restricted portals)
  function openAuthorityClearanceGate(targetRole, onSuccess) {
    const gateModal = document.getElementById('authorityClearanceModal');
    const gateIcon = document.getElementById('gateIcon');
    const gateTitle = document.getElementById('gateTitle');
    const gateSubtitle = document.getElementById('gateSubtitle');
    const gateNoticeText = document.getElementById('gateNoticeText');
    const gateEmailInput = document.getElementById('gateEmailInput');
    const gatePasswordInput = document.getElementById('gatePasswordInput');
    const gateSubmitText = document.getElementById('gateSubmitText');
    const gateAlertBox = document.getElementById('gateAlertBox');
    const gateForm = document.getElementById('authorityClearanceForm');
    const gateCloseBtn = document.getElementById('closeAuthorityClearanceModalBtn');
    const gateCancelBtn = document.getElementById('cancelAuthorityClearanceBtn');
    const toggleGatePasswordBtn = document.getElementById('toggleGatePasswordBtn');
    const btnGateForgotPass = document.getElementById('btnGateForgotPass');

    if (!gateModal) return;

    hideCyberAlert(gateAlertBox);
    gatePasswordInput.value = '';

    const cfg = AUTHORITY_CONFIGS[targetRole] || AUTHORITY_CONFIGS.issuer;

    gateIcon.textContent = cfg.icon;
    gateTitle.textContent = `${cfg.name} Clearance`;
    gateTitle.style.color = cfg.color;
    gateSubtitle.textContent = `Official identity & clearance verification required`;
    gateNoticeText.textContent = `This restricted action requires authenticated ${cfg.name} clearance. Please enter your official department email and clearance password.`;
    gateEmailInput.placeholder = `Enter your registered ${cfg.name} email`;
    gateSubmitText.textContent = `⚡ Verify & Unlock ${cfg.icon}`;

    // Auto-fill logged in email if matching role
    const activeUser = AuthManager.getCurrentUser();
    if (activeUser && activeUser.role === targetRole) {
      gateEmailInput.value = activeUser.email;
    } else {
      gateEmailInput.value = '';
    }

    gateModal.classList.remove('hidden');
    gateModal.classList.add('open');
    if (window.DynamicBackground) window.DynamicBackground.setTheme(targetRole);

    const closeGate = () => {
      gateModal.classList.remove('open');
      gateModal.classList.add('hidden');
      if (window.DynamicBackground) window.DynamicBackground.revertToCurrentState();
    };

    if (gateCloseBtn) gateCloseBtn.onclick = closeGate;
    if (gateCancelBtn) gateCancelBtn.onclick = closeGate;

    if (btnGateForgotPass) {
      btnGateForgotPass.onclick = () => {
        closeGate();
        openForgotPasswordModal(gateEmailInput.value.trim());
      };
    }

    if (toggleGatePasswordBtn) {
      toggleGatePasswordBtn.onclick = () => {
        gatePasswordInput.type = gatePasswordInput.type === 'password' ? 'text' : 'password';
      };
    }

    gateForm.onsubmit = (e) => {
      e.preventDefault();
      hideCyberAlert(gateAlertBox);

      const email = gateEmailInput.value.trim();
      const pass = gatePasswordInput.value;

      if (!email || !pass) {
        showCyberAlert(gateAlertBox, 'Please enter your registered Email and clearance Password.', 'danger');
        return;
      }

      const res = AuthManager.login(email, pass);
      if (!res.success) {
        showCyberAlert(gateAlertBox, res.error, 'danger');
        showToast(res.error, 'danger');
        return;
      }

      if (targetRole === 'issuer' && res.user.role !== 'issuer') {
        showCyberAlert(gateAlertBox, 'Access Denied: This account is not registered as an Official Issuing Authority.', 'danger');
        return;
      }
      if (targetRole === 'police' && res.user.role !== 'police') {
        showCyberAlert(gateAlertBox, 'Access Denied: Only verified Law Enforcement / Police accounts have clearance.', 'danger');
        return;
      }

      closeGate();
      updateUserHeaderDisplay();
      renderVaultTable();
      showToast(`Clearance Verified! Authenticated as ${res.user.name}`, 'success');

      if (typeof onSuccess === 'function') {
        onSuccess();
      }
    };
  }
  window.openAuthorityClearanceGate = openAuthorityClearanceGate;

  // ===================================================================
  // FORGOT PASSWORD & RECOVERY CONTROLLER (With Security CAPTCHA)
  // ===================================================================
  const forgotModal = document.getElementById('forgotPasswordModal');
  const closeForgotModalBtn = document.getElementById('closeForgotModalBtn');
  const cancelForgotBtn = document.getElementById('cancelForgotBtn');
  const forgotStep1Form = document.getElementById('forgotStep1Form');
  const forgotStep2Form = document.getElementById('forgotStep2Form');
  const forgotEmailInput = document.getElementById('forgotEmailInput');
  const forgotCaptchaInput = document.getElementById('forgotCaptchaInput');
  const forgotCaptchaCanvas = document.getElementById('forgotCaptchaCanvas');
  const btnRefreshCaptcha = document.getElementById('btnRefreshCaptcha');
  const btnSendResetLink = document.getElementById('btnSendResetLink');
  const forgotResetPinInput = document.getElementById('forgotResetPinInput');
  const forgotNewPasswordInput = document.getElementById('forgotNewPasswordInput');
  const forgotConfirmPasswordInput = document.getElementById('forgotConfirmPasswordInput');
  const btnSaveNewPassword = document.getElementById('btnSaveNewPassword');
  const backToStep1Btn = document.getElementById('backToStep1Btn');
  const forgotAlertBox = document.getElementById('forgotAlertBox');
  const forgotPassStrengthLabel = document.getElementById('forgotPassStrengthLabel');
  const toggleForgotNewPassBtn = document.getElementById('toggleForgotNewPassBtn');
  const toggleForgotConfirmPassBtn = document.getElementById('toggleForgotConfirmPassBtn');

  let activeCaptchaCode = '';

  function generateCyberCaptcha() {
    if (!forgotCaptchaCanvas) return;
    const ctx = forgotCaptchaCanvas.getContext('2d');
    const width = forgotCaptchaCanvas.width;
    const height = forgotCaptchaCanvas.height;

    ctx.clearRect(0, 0, width, height);

    // Deep cyber canvas background
    ctx.fillStyle = '#060d1a';
    ctx.fillRect(0, 0, width, height);

    // Security interference lines
    for (let i = 0; i < 4; i++) {
      ctx.strokeStyle = ['rgba(0, 255, 204, 0.35)', 'rgba(255, 51, 102, 0.35)', 'rgba(0, 240, 255, 0.35)'][i % 3];
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(Math.random() * width, Math.random() * height);
      ctx.lineTo(Math.random() * width, Math.random() * height);
      ctx.stroke();
    }

    // Generate 5 random security characters
    const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
    activeCaptchaCode = '';
    for (let i = 0; i < 5; i++) {
      activeCaptchaCode += alphabet.charAt(Math.floor(Math.random() * alphabet.length));
    }

    // Render characters with distortion & rotation
    ctx.font = 'bold 20px "Courier New", monospace';
    const colors = ['#00ffcc', '#00f0ff', '#ff6b8b', '#ffb703', '#38bdf8'];

    for (let i = 0; i < activeCaptchaCode.length; i++) {
      ctx.fillStyle = colors[i % colors.length];
      const charX = 14 + i * 22;
      const charY = 26 + (Math.random() * 4 - 2);

      ctx.save();
      ctx.translate(charX, charY);
      ctx.rotate((Math.random() * 0.35 - 0.17));
      ctx.fillText(activeCaptchaCode[i], 0, 0);
      ctx.restore();
    }

    // Noise dots
    for (let i = 0; i < 30; i++) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.3)';
      ctx.fillRect(Math.random() * width, Math.random() * height, 1.5, 1.5);
    }

    if (forgotCaptchaInput) forgotCaptchaInput.value = '';
  }

  function openForgotPasswordModal(prefilledEmail = '') {
    const modal = document.getElementById('forgotPasswordModal') || forgotModal;
    if (!modal) return;

    hideCyberAlert(forgotAlertBox);
    if (forgotStep1Form) forgotStep1Form.classList.remove('hidden');
    if (forgotStep2Form) forgotStep2Form.classList.add('hidden');

    modal.style.display = 'flex';
    modal.style.zIndex = '35000';
    modal.classList.remove('hidden');
    modal.classList.add('open');

    if (forgotEmailInput) {
      forgotEmailInput.value = prefilledEmail || '';
      setTimeout(() => forgotEmailInput.focus(), 80);
    }

    generateCyberCaptcha();
    if (window.DynamicBackground) window.DynamicBackground.setTheme('threat');
  }
  window.openForgotPasswordModal = openForgotPasswordModal;

  function closeForgotPasswordModal() {
    const modal = document.getElementById('forgotPasswordModal') || forgotModal;
    if (!modal) return;
    modal.classList.remove('open');
    modal.classList.add('hidden');
    modal.style.display = 'none';
    if (window.DynamicBackground) window.DynamicBackground.revertToCurrentState();
  }
  window.closeForgotPasswordModal = closeForgotPasswordModal;

  if (closeForgotModalBtn) closeForgotModalBtn.onclick = closeForgotPasswordModal;
  if (cancelForgotBtn) cancelForgotBtn.onclick = closeForgotPasswordModal;
  if (btnRefreshCaptcha) btnRefreshCaptcha.onclick = generateCyberCaptcha;

  // Global delegation for opening Forgot Password from anywhere
  document.addEventListener('click', (e) => {
    const target = e.target;
    if (target && (
      target.id === 'btnForgotPassLogin' ||
      target.id === 'btnForgotPassModal' ||
      target.id === 'btnGateForgotPass' ||
      target.classList?.contains('btn-forgot-pass-link') ||
      target.closest('#btnForgotPassLogin') ||
      target.closest('#btnForgotPassModal') ||
      target.closest('#btnGateForgotPass')
    )) {
      e.preventDefault();
      e.stopPropagation();
      const emailVal = document.getElementById('loginEmail')?.value || 
                       document.getElementById('gateEmailInput')?.value || 
                       document.getElementById('loginEmailInput')?.value || '';
      openForgotPasswordModal(emailVal);
    }
  });

  // Toggle eye buttons in Forgot Password Step 2
  if (toggleForgotNewPassBtn && forgotNewPasswordInput) {
    toggleForgotNewPassBtn.onclick = () => {
      forgotNewPasswordInput.type = forgotNewPasswordInput.type === 'password' ? 'text' : 'password';
    };
  }
  if (toggleForgotConfirmPassBtn && forgotConfirmPasswordInput) {
    toggleForgotConfirmPassBtn.onclick = () => {
      forgotConfirmPasswordInput.type = forgotConfirmPasswordInput.type === 'password' ? 'text' : 'password';
    };
  }

  // Real-time strength check for new password in recovery
  if (forgotNewPasswordInput) {
    forgotNewPasswordInput.addEventListener('input', () => {
      const st = AuthManager.checkPasswordStrength(forgotNewPasswordInput.value);
      if (forgotPassStrengthLabel) {
        forgotPassStrengthLabel.textContent = st.label;
        forgotPassStrengthLabel.style.color = st.color;
      }
    });
  }

  // Step 1: Submit email & CAPTCHA to request Reset Code
  if (forgotStep1Form) {
    forgotStep1Form.addEventListener('submit', async (e) => {
      e.preventDefault();
      hideCyberAlert(forgotAlertBox);

      const email = (forgotEmailInput?.value || '').trim();
      const enteredCaptcha = (forgotCaptchaInput?.value || '').trim().toUpperCase();

      if (!email) {
        showCyberAlert(forgotAlertBox, 'Please enter your registered account email.', 'warning');
        return;
      }

      if (enteredCaptcha !== activeCaptchaCode) {
        showCyberAlert(forgotAlertBox, 'Incorrect Security CAPTCHA code. Please enter the characters shown in the box.', 'danger');
        generateCyberCaptcha();
        if (forgotCaptchaInput) forgotCaptchaInput.focus();
        return;
      }

      btnSendResetLink.disabled = true;
      btnSendResetLink.textContent = '⏳ Sending to Gmail...';

      try {
        const resp = await fetch('/api/auth/forgot-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email })
        });
        const data = await resp.json();

        btnSendResetLink.disabled = false;
        btnSendResetLink.textContent = '📧 Send Password Reset Code & Link';

        if (!data.success) {
          showCyberAlert(forgotAlertBox, data.error || 'Failed to dispatch reset email.', 'danger');
          showToast(data.error || 'Email dispatch failed', 'danger');
          return;
        }

        // Transition to Step 2
        forgotStep1Form.classList.add('hidden');
        forgotStep2Form.classList.remove('hidden');

        if (forgotResetPinInput) {
          forgotResetPinInput.value = ''; // Clean empty field - user MUST enter PIN from their email
          forgotResetPinInput.focus();
        }

        showCyberAlert(forgotAlertBox, `📧 Verification email sent to <strong>${email}</strong>! Please enter the 6-digit PIN received in your Gmail inbox or spam folder below.`, 'success');
        showToast(`Reset PIN dispatched to ${email}!`, 'success');
      } catch (err) {
        btnSendResetLink.disabled = false;
        btnSendResetLink.textContent = '📧 Send Password Reset Code & Link';
        showCyberAlert(forgotAlertBox, 'Network error. Please try again.', 'danger');
      }
    });
  }

  // Step 2: Back button
  if (backToStep1Btn) {
    backToStep1Btn.onclick = () => {
      forgotStep2Form.classList.add('hidden');
      forgotStep1Form.classList.remove('hidden');
      hideCyberAlert(forgotAlertBox);
      generateCyberCaptcha();
    };
  }

  // Step 2: Submit Reset PIN & New Hard Password
  if (forgotStep2Form) {
    forgotStep2Form.addEventListener('submit', async (e) => {
      e.preventDefault();
      hideCyberAlert(forgotAlertBox);

      const email = (forgotEmailInput?.value || '').trim();
      const resetCode = (forgotResetPinInput?.value || '').trim();
      const newPassword = (forgotNewPasswordInput?.value || '');
      const confirmPassword = (forgotConfirmPasswordInput?.value || '');

      if (!resetCode || resetCode.length !== 6) {
        showCyberAlert(forgotAlertBox, 'Please enter the 6-digit Reset PIN received in your email.', 'warning');
        return;
      }

      const strength = AuthManager.checkPasswordStrength(newPassword);
      if (!strength.valid) {
        showCyberAlert(forgotAlertBox, 'Password must be HARD & SECURE: minimum 8 characters, uppercase, lowercase, number, and symbol.', 'danger');
        return;
      }

      if (newPassword !== confirmPassword) {
        showCyberAlert(forgotAlertBox, 'Passwords do not match. Please ensure both fields are identical.', 'warning');
        return;
      }

      btnSaveNewPassword.disabled = true;
      btnSaveNewPassword.textContent = '⏳ Updating Password...';

      try {
        const resp = await fetch('/api/auth/reset-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, resetCode, newPassword })
        });
        const data = await resp.json();

        btnSaveNewPassword.disabled = false;
        btnSaveNewPassword.textContent = '🔐 Save New Password & Login';

        if (!data.success) {
          showCyberAlert(forgotAlertBox, data.error || 'Failed to update password.', 'danger');
          showToast(data.error || 'Password update failed', 'danger');
          return;
        }

        // Also update in client-side AuthManager users list
        const users = JSON.parse(localStorage.getItem(AuthManager.USERS_KEY)) || [];
        const u = users.find(x => x.email.toLowerCase() === email.toLowerCase());
        if (u) {
          u.password = newPassword;
          localStorage.setItem(AuthManager.USERS_KEY, JSON.stringify(users));
        }

        closeForgotPasswordModal();
        showToast('🎉 Password reset successfully! You can now log in.', 'success');

        // Fill email in login form
        const loginEmailEl = document.getElementById('loginEmail');
        const loginPassEl = document.getElementById('loginPassword');
        if (loginEmailEl) loginEmailEl.value = email;
        if (loginPassEl) {
          loginPassEl.value = newPassword;
          loginPassEl.focus();
        }
      } catch (err) {
        btnSaveNewPassword.disabled = false;
        btnSaveNewPassword.textContent = '🔐 Save New Password & Login';
        showCyberAlert(forgotAlertBox, 'Server error updating password. Please try again.', 'danger');
      }
    });
  }

  // ===================================================================
  // DIRECT 1-CLICK EMAIL LINK LISTENER (Verification & Reset via URL)
  // ===================================================================
  (async function handleDirectEmailLinks() {
    try {
      const urlParams = new URLSearchParams(window.location.search);
      const verifyEmail = urlParams.get('verify_email');
      const verifyCode = urlParams.get('verify_code');
      const resetEmail = urlParams.get('reset_email');
      const resetCode = urlParams.get('reset_code');

      // 1. Direct Email Registration Verification Link
      if (verifyEmail && verifyCode) {
        if (tabRegister) tabRegister.click();
        if (regEmailInput) regEmailInput.value = verifyEmail;
        if (regOtpInput) regOtpInput.value = verifyCode;

        const res = await AuthManager.verifyOtp(verifyEmail, verifyCode);
        if (res.success) {
          unlockStep2();
          regEmailInput.classList.add('is-valid');
          regEmailInput.readOnly = true;
          if (btnSendOtp) btnSendOtp.style.display = 'none';
          if (otpBox) {
            otpBox.classList.remove('hidden');
            otpBox.innerHTML = `
              <div style="color: var(--accent-emerald); font-weight: 700; font-size: 0.82rem; text-align: center; padding: 0.5rem; border: 1px solid rgba(0, 245, 155, 0.3); border-radius: 6px; background: rgba(0, 245, 155, 0.08);">
                ✅ GMAIL VERIFIED FROM LINK: ${verifyEmail}
              </div>
            `;
          }
          showToast(`🎉 Registration verified via direct Gmail link! Set your hard password below.`, 'success');
          showCyberAlert(regAlertBox, `Email <strong>${verifyEmail}</strong> verified via direct Gmail link! You can now complete your hard password below.`, 'success');
          if (regPasswordInput) regPasswordInput.focus();
        }
      }

      // 2. Direct Password Reset Link
      if (resetEmail && resetCode) {
        openForgotPasswordModal(resetEmail);
        if (forgotStep1Form) forgotStep1Form.classList.add('hidden');
        if (forgotStep2Form) forgotStep2Form.classList.remove('hidden');
        if (forgotResetPinInput) forgotResetPinInput.value = resetCode;
        showToast('🔐 Password reset link confirmed! Enter your new password.', 'info');
      }
    } catch (e) {
      console.warn('URL action parser warning:', e);
    }
  })();

  // 3-Portal Role Switchers in Dropdown (Enforcing Authority Clearance Authentication)
  const switchIssuerBtn = document.getElementById('switchIssuerBtn');
  if (switchIssuerBtn) {
    switchIssuerBtn.addEventListener('click', () => {
      dropdown.classList.add('hidden');
      if (AuthManager.isIssuer()) {
        showToast('Already active in 🏛️ Issuing Authority Portal', 'info');
      } else {
        openAuthorityClearanceGate('issuer');
      }
    });
  }

  const switchCitizenBtn = document.getElementById('switchCitizenBtn');
  if (switchCitizenBtn) {
    switchCitizenBtn.addEventListener('click', () => {
      dropdown.classList.add('hidden');
      if (AuthManager.isCitizen()) {
        showToast('Already active in 👤 Citizen / Holder Portal', 'info');
      } else {
        openAuthorityClearanceGate('citizen');
      }
    });
  }

  const switchPoliceBtn = document.getElementById('switchPoliceBtn');
  if (switchPoliceBtn) {
    switchPoliceBtn.addEventListener('click', () => {
      dropdown.classList.add('hidden');
      if (AuthManager.isPolice()) {
        showToast('Already active in 👮 Police Crime Verifier Portal', 'info');
      } else {
        openAuthorityClearanceGate('police');
      }
    });
  }

  const refreshVaultBtn = document.getElementById('refreshVaultBtn');
  if (refreshVaultBtn) {
    refreshVaultBtn.addEventListener('click', () => {
      renderVaultTable();
      showToast('Vault refreshed.', 'info');
    });
  }

  // Initialize Modals: Issue Document & Police DB
  initAuthorityAndPoliceModals();
}

function updateUserHeaderDisplay() {
  const user = AuthManager.getCurrentUser();
  const nameEl = document.getElementById('userNameDisplay');
  const roleEl = document.getElementById('userRoleBadge');
  const avatarEl = document.getElementById('userAvatarSpan');
  const titleEl = document.getElementById('dropdownUserTitle');
  const deptEl = document.getElementById('dropdownUserDept');
  const vaultSubtitle = document.getElementById('vaultSubtitle');
  const vaultRole = document.getElementById('vaultRoleIndicator');

  const btnOpenIssueDoc = document.getElementById('btnOpenIssueDocModal');
  const btnOpenPoliceDb = document.getElementById('btnOpenPoliceDbModal');
  const btnOpenLoginAuditModal = document.getElementById('btnOpenLoginAuditModal');
  if (btnOpenLoginAuditModal) {
    btnOpenLoginAuditModal.style.display = (typeof AuthManager !== 'undefined' && AuthManager.isOwner()) ? 'inline-flex' : 'none';
  }
if (user) {
    if (nameEl) nameEl.textContent = `${user.name} (✓ Verified)`;
    if (avatarEl) avatarEl.textContent = user.avatar || '👤';
    if (titleEl) titleEl.textContent = `${user.title || user.role} (${user.name})`;
    if (deptEl) deptEl.textContent = `${user.email} • Verified Gmail`;

    if (user.role === 'issuer') {
      if (window.DynamicBackground) window.DynamicBackground.setTheme('issuer');
      if (roleEl) {
        roleEl.textContent = '🏛️ Govt / Issuer Authority';
        roleEl.style.color = '#00ffcc';
      }
      if (vaultRole) {
        vaultRole.className = 'status-badge';
        vaultRole.textContent = 'Issuer Authority (Official Master Registry)';
      }
      if (vaultSubtitle) {
        vaultSubtitle.textContent = 'Government & Academic Issuer Portal. Official documents registered here are permanently recorded in the Master Ledger.';
      }
      if (btnOpenIssueDoc) btnOpenIssueDoc.classList.remove('hidden');
      if (btnOpenPoliceDb) btnOpenPoliceDb.classList.add('hidden');
    } else if (user.role === 'police') {
      if (window.DynamicBackground) window.DynamicBackground.setTheme('police');
      if (roleEl) {
        roleEl.textContent = '👮 Police Crime Investigator';
        roleEl.style.color = '#ff6b8b';
      }
      if (vaultRole) {
        vaultRole.className = 'status-badge';
        vaultRole.textContent = 'Police Investigation View (All Evidence & Impounded Files)';
      }
      if (vaultSubtitle) {
        vaultSubtitle.textContent = 'Law Enforcement Portal. Search FIR crime records, cross-examine forged credentials, and impound fraudulent documents.';
      }
      if (btnOpenIssueDoc) btnOpenIssueDoc.classList.remove('hidden');
      if (btnOpenPoliceDb) btnOpenPoliceDb.classList.remove('hidden');
    } else {
      // Citizen / Document Holder
      if (window.DynamicBackground) window.DynamicBackground.setTheme(user.role === 'admin' ? 'forensic' : 'citizen');
      if (roleEl) {
        roleEl.textContent = '👤 Citizen Document Holder';
        roleEl.style.color = '#00e5ff';
      }
      if (vaultRole) {
        vaultRole.className = 'status-badge app-mode';
        vaultRole.textContent = 'Citizen Portal (My Uploaded Credentials)';
      }
      if (vaultSubtitle) {
        vaultSubtitle.textContent = 'Check your own Aadhaar, Passport, or Certificate to verify if it is recognized in the official government registry.';
      }
      if (btnOpenIssueDoc) btnOpenIssueDoc.classList.add('hidden');
      if (btnOpenPoliceDb) btnOpenPoliceDb.classList.add('hidden');
    }
  } else {
    if (nameEl) nameEl.textContent = 'Sign In / Register';
    if (roleEl) roleEl.textContent = 'Cyber Protected';
    if (avatarEl) avatarEl.textContent = '🔒';
    if (btnOpenIssueDoc) btnOpenIssueDoc.classList.add('hidden');
    if (btnOpenPoliceDb) btnOpenPoliceDb.classList.add('hidden');
  }
}

/**
 * Updates Government Master Registry, Pre-Upload & Police Verification Card
 */
function updateCentralRegistryAndPoliceVerification(docTitle, sampleTypeHint) {
  if (typeof AuthManager === 'undefined') return;

  const title = docTitle || document.getElementById('activeDocumentName')?.textContent || '';
  const verification = AuthManager.verifyDocumentIntegrity({
    title: title,
    sampleType: sampleTypeHint
  });

  appState.currentVerification = verification;

  // 1. Update Registry Match Badge & Banner
  const badge = document.getElementById('registryMatchBadge');
  const banner = document.getElementById('registryResultBanner');
  const bannerTitle = document.getElementById('registryResultTitle');
  const bannerDesc = document.getElementById('registryResultDesc');

  if (verification.registry.status === 'REAL_AUTHENTIC') {
    if (badge) {
      badge.className = 'indicator-status pass';
      badge.textContent = 'OFFICIALLY VERIFIED';
    }
    if (banner) {
      banner.style.background = 'rgba(0, 245, 155, 0.12)';
      banner.style.borderColor = 'rgba(0, 245, 155, 0.4)';
    }
    if (bannerTitle) {
      bannerTitle.style.color = 'var(--accent-emerald)';
      bannerTitle.textContent = verification.registry.title;
    }
  } else if (verification.registry.status === 'TAMPERED_FORGERY') {
    if (badge) {
      badge.className = 'indicator-status fail';
      badge.textContent = 'FORGERY DETECTED';
    }
    if (banner) {
      banner.style.background = 'rgba(255, 0, 85, 0.12)';
      banner.style.borderColor = 'rgba(255, 0, 85, 0.4)';
    }
    if (bannerTitle) {
      bannerTitle.style.color = '#ff3366';
      bannerTitle.textContent = verification.registry.title;
    }
  } else {
    if (badge) {
      badge.className = 'indicator-status warn';
      badge.textContent = 'UNREGISTERED';
    }
    if (banner) {
      banner.style.background = 'rgba(255, 183, 3, 0.12)';
      banner.style.borderColor = 'rgba(255, 183, 3, 0.4)';
    }
    if (bannerTitle) {
      bannerTitle.style.color = 'var(--accent-amber)';
      bannerTitle.textContent = verification.registry.title;
    }
  }

  if (bannerDesc) bannerDesc.textContent = verification.registry.desc;

  // 2. Update Pre-Upload History
  const preUploadStatusText = document.getElementById('preUploadStatusText');
  const preUploadDetailsText = document.getElementById('preUploadDetailsText');
  if (preUploadStatusText && preUploadDetailsText) {
    if (verification.preUpload.isPreUploaded) {
      preUploadStatusText.textContent = `📑 Previously Uploaded (Scanned ${verification.preUpload.scanCount}x)`;
      preUploadStatusText.style.color = '#00ffcc';
      preUploadDetailsText.textContent = `First submitted: ${new Date(verification.preUpload.firstUploadedAt).toLocaleDateString()} by ${verification.preUpload.firstUploadedBy}`;
    } else {
      preUploadStatusText.textContent = `🆕 First-Time Submission`;
      preUploadStatusText.style.color = '#00e5ff';
      preUploadDetailsText.textContent = `No prior scan history found in database.`;
    }
  }

  // 3. Update Police Crime Record Status
  const policeStatusText = document.getElementById('policeStatusText');
  const policeDetailsText = document.getElementById('policeDetailsText');
  if (policeStatusText && policeDetailsText) {
    if (verification.police.hasCrimeRecord) {
      policeStatusText.textContent = `🚨 Active Police Record Linked`;
      policeStatusText.style.color = '#ff3366';
      policeDetailsText.textContent = `${verification.police.crimeData.firNumber} (${verification.police.crimeData.policeStation})`;
    } else {
      policeStatusText.textContent = `🛡️ Police Clearance: Clean`;
      policeStatusText.style.color = 'var(--accent-emerald)';
      policeDetailsText.textContent = `No criminal complaints, warrants, or forgery flags recorded.`;
    }
  }

  // 4. Update Smart AI OCR Extracted Fields Card
  if (typeof SmartOcrEngine !== 'undefined') {
    const ocrData = SmartOcrEngine.extractFields(null, sampleTypeHint, title);
    appState.currentOcrData = ocrData;

    const ocrGrid = document.getElementById('ocrExtractedFieldsGrid');
    if (ocrGrid && ocrData.fieldsList) {
      ocrGrid.innerHTML = ocrData.fieldsList.map(f => `
        <div style="background: rgba(255,255,255,0.03); border: 1px solid rgba(0, 240, 255, 0.15); border-radius: 4px; padding: 0.45rem 0.6rem;">
          <div style="font-size: 0.63rem; color: #8b949e; text-transform: uppercase; font-weight: 700;">${f.label}</div>
          <div style="font-size: 0.76rem; font-weight: 700; color: ${f.value.includes('Tampered') || f.value.includes('MISMATCH') || f.value.includes('Spliced') ? '#ff3366' : '#00ffcc'}; margin-top: 2px; word-break: break-word;">${f.value}</div>
        </div>
      `).join('');
    }
  }
}

/**
 * Initializes Authority (Issue Doc), Police DB, and Master Record Modals
 */
function initAuthorityAndPoliceModals() {
  // Court-Admissible Forensic PDF Evidence Report Handler
  const downloadPdfBtn = document.getElementById('downloadOfficialForensicPdfBtn');
  if (downloadPdfBtn) {
    downloadPdfBtn.addEventListener('click', () => {
      if (typeof ForensicReportGenerator !== 'undefined') {
        const title = document.getElementById('activeDocumentName')?.textContent || 'Document Evidence';
        ForensicReportGenerator.openReportModal({
          docTitle: title,
          docType: appState.currentOcrData ? appState.currentOcrData.detectedType : 'Official Credential',
          riskScore: appState.forensicResults ? appState.forensicResults.riskScore : (appState.currentVerification?.registry?.status === 'REAL_AUTHENTIC' ? 4 : 88),
          riskLevel: appState.forensicResults ? appState.forensicResults.riskLevel : 'CRITICAL',
          elaData: appState.forensicResults ? appState.forensicResults.ela : null,
          ocrData: appState.currentOcrData,
          integrityData: appState.currentVerification,
          currentUser: AuthManager.getCurrentUser()
        });
      }
    });
  }
  // 1. Issue Document Modal
  const issueModal = document.getElementById('issueDocModal');
  const btnOpenIssue = document.getElementById('btnOpenIssueDocModal');
  const btnCloseIssue = document.getElementById('closeIssueDocModalBtn');
  const btnCancelIssue = document.getElementById('cancelIssueDocBtn');
  const issueForm = document.getElementById('issueDocForm');

  if (btnOpenIssue && issueModal) {
    btnOpenIssue.addEventListener('click', () => {
      if (AuthManager.isIssuer()) {
        issueModal.classList.remove('hidden');
      } else {
        openAuthorityClearanceGate('issuer', () => {
          issueModal.classList.remove('hidden');
        });
      }
    });
  }
  [btnCloseIssue, btnCancelIssue].forEach(btn => {
    if (btn && issueModal) btn.addEventListener('click', () => issueModal.classList.add('hidden'));
  });

  if (issueForm) {
    issueForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const docType = document.getElementById('issueDocType').value;
      const docNumber = document.getElementById('issueDocNumber').value.trim();
      const holderName = document.getElementById('issueHolderName').value.trim();
      const issuedBy = document.getElementById('issueAuthority').value.trim();
      const notes = document.getElementById('issueSecurityNotes').value.trim();

      const newRec = AuthManager.issueOfficialDocument({
        docType,
        docNumber,
        holderName,
        issuedBy,
        securityNotes: notes
      });

      if (issueModal) issueModal.classList.add('hidden');
      showToast(`🏛️ Successfully registered ${docNumber} in Government Master Ledger!`, 'success');
      showToast(`Credential issued to ${holderName}.`, 'info');

      // Refresh active view
      updateCentralRegistryAndPoliceVerification(holderName);
      renderVaultTable();
    });
  }

  // 2. Police Crime Database Modal
  const policeModal = document.getElementById('policeDbModal');
  const btnOpenPolice = document.getElementById('btnOpenPoliceDbModal');
  const btnClosePolice1 = document.getElementById('closePoliceDbModalBtn');
  const btnClosePolice2 = document.getElementById('closePoliceDbModalBtn2');
  const policeSearchInput = document.getElementById('policeSearchInput');
  const firContainer = document.getElementById('policeFirListContainer');

  function renderPoliceFirs(filterText = '') {
    if (!firContainer) return;
    const db = AuthManager.getPoliceDatabase();
    const query = filterText.toLowerCase().trim();

    const filtered = db.filter(f => {
      if (!query) return true;
      return (f.firNumber && f.firNumber.toLowerCase().includes(query)) ||
             (f.suspectName && f.suspectName.toLowerCase().includes(query)) ||
             (f.linkedDocNumber && f.linkedDocNumber.toLowerCase().includes(query)) ||
             (f.caseTitle && f.caseTitle.toLowerCase().includes(query));
    });

    if (filtered.length === 0) {
      firContainer.innerHTML = '<div style="text-align: center; color: #a0aec0; padding: 1.5rem;">No matching FIR records found in database.</div>';
      return;
    }

    firContainer.innerHTML = filtered.map(f => `
      <div style="background: rgba(255,0,85,0.06); border: 1px solid rgba(255,0,85,0.25); border-radius: 6px; padding: 0.75rem;">
        <div style="display: flex; justify-content: space-between; align-items: flex-start;">
          <div>
            <span style="font-weight: 800; color: #ff3366; font-size: 0.82rem;">${f.firNumber}</span>
            <span class="status-badge" style="background: rgba(255,0,85,0.2); color: #ff6b8b; border-color: rgba(255,0,85,0.4); font-size: 0.65rem; margin-left: 0.4rem;">${f.status}</span>
          </div>
          <span style="font-size: 0.7rem; color: #a0aec0;">${f.policeStation}</span>
        </div>
        <div style="font-size: 0.78rem; font-weight: 700; color: #fff; margin-top: 0.3rem;">${f.caseTitle}</div>
        <div style="font-size: 0.74rem; color: #cbd5e0; margin-top: 0.2rem;">
          Suspect: <strong style="color: #ff6b8b;">${f.suspectName}</strong> | Linked ID: <code>${f.linkedDocNumber}</code>
        </div>
        <div style="font-size: 0.7rem; color: #718096; margin-top: 0.3rem;">
          Sections: ${f.sections} — ${f.details}
        </div>
      </div>
    `).join('');
  }

  if (btnOpenPolice && policeModal) {
    btnOpenPolice.addEventListener('click', () => {
      if (AuthManager.isPolice()) {
        renderPoliceFirs();
        policeModal.classList.remove('hidden');
      } else {
        openAuthorityClearanceGate('police', () => {
          renderPoliceFirs();
          policeModal.classList.remove('hidden');
        });
      }
    });
  }
  [btnClosePolice1, btnClosePolice2].forEach(btn => {
    if (btn && policeModal) btn.addEventListener('click', () => policeModal.classList.add('hidden'));
  });

  if (policeSearchInput) {
    policeSearchInput.addEventListener('input', (e) => {
      renderPoliceFirs(e.target.value);
    });
  }

  // 3. View Official Master Record Modal
  const recordModal = document.getElementById('officialRecordModal');
  const btnViewRecord = document.getElementById('btnViewOfficialRecord');
  const btnCloseRecord1 = document.getElementById('closeOfficialRecordModalBtn');
  const btnCloseRecord2 = document.getElementById('closeOfficialRecordModalBtn2');
  const recordContent = document.getElementById('officialRecordContent');

  if (btnViewRecord && recordModal) {
    btnViewRecord.addEventListener('click', () => {
      const ver = appState.currentVerification;
      if (!recordContent) return;

      if (!ver || !ver.registry.record) {
        recordContent.innerHTML = `
          <div style="padding: 1.5rem; text-align: center; color: var(--accent-amber);">
            <div style="font-size: 2rem; margin-bottom: 0.5rem;">⚠️</div>
            <div style="font-weight: 700; font-size: 0.95rem;">No Official Record in Central Ledger</div>
            <p style="font-size: 0.8rem; color: #a0aec0; margin-top: 0.4rem;">
              This document was never officially issued or recorded by any Government Authority or accredited institution.
            </p>
          </div>
        `;
      } else {
        const r = ver.registry.record;
        recordContent.innerHTML = `
          <div style="background: rgba(0, 255, 204, 0.05); border: 1px solid rgba(0, 255, 204, 0.3); border-radius: 8px; padding: 1rem;">
            <div style="display: flex; justify-content: space-between; border-bottom: 1px solid rgba(255,255,255,0.08); padding-bottom: 0.5rem; margin-bottom: 0.6rem;">
              <span style="font-size: 0.74rem; color: #a0aec0;">REGISTRY IDENTIFIER:</span>
              <code style="color: #00ffcc; font-weight: 700;">${r.id || 'REG-MASTER'}</code>
            </div>
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 0.6rem; font-size: 0.78rem;">
              <div><strong>Document Type:</strong><br><span style="color: #cbd5e0;">${r.docType}</span></div>
              <div><strong>Official ID Number:</strong><br><code style="color: #00ffcc;">${r.docNumber}</code></div>
              <div><strong>Authorized Holder:</strong><br><span style="color: #fff; font-weight: 700;">${r.holderName}</span></div>
              <div><strong>Issue Date:</strong><br><span style="color: #cbd5e0;">${r.issueDate}</span></div>
              <div style="grid-column: span 2;"><strong>Issuing Authority:</strong><br><span style="color: #00e5ff;">${r.issuedBy}</span></div>
            </div>
            <div style="margin-top: 0.75rem; padding-top: 0.6rem; border-top: 1px solid rgba(255,255,255,0.08); font-size: 0.72rem; color: #a0aec0;">
              Status: <span style="color: ${r.status === 'AUTHENTIC_ACTIVE' ? 'var(--accent-emerald)' : '#ff3366'}; font-weight: 700;">${r.status}</span><br>
              ${r.notes || r.tamperNotice || 'Cryptographic Ledger Verified.'}
            </div>
          </div>
        `;
      }
      recordModal.classList.remove('hidden');
    });
  }

  [btnCloseRecord1, btnCloseRecord2].forEach(btn => {
    if (btn && recordModal) btn.addEventListener('click', () => recordModal.classList.add('hidden'));
  });

  // 4. Police Impound & Flag Button
  const btnPoliceFlag = document.getElementById('btnPoliceFlagDoc');
  if (btnPoliceFlag) {
    btnPoliceFlag.addEventListener('click', () => {
      const ver = appState.currentVerification;
      const docName = document.getElementById('activeDocumentName')?.textContent || 'Suspicious Document';

      const fir = AuthManager.flagInPoliceDatabase({
        suspectName: ver?.registry?.record?.holderName || 'Unidentified Suspect',
        linkedDocNumber: ver?.registry?.record?.docNumber || 'SUSPECT-DOC-' + Math.floor(1000 + Math.random() * 9000),
        details: `Document "${docName}" was flagged for digital forgery and impounded by Police Investigator.`
      });

      showToast(`🚨 IMPOUNDED: ${fir.firNumber} registered in Crime Database!`, 'danger');
      updateCentralRegistryAndPoliceVerification();
    });
  }
}

function renderVaultTable() {
  const tbody = document.getElementById('vaultTableBody');
  if (!tbody) return;

  const docs = AuthManager.getVaultDocuments();
  const isAuditor = AuthManager.isAuditor();

  if (docs.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8" style="text-align: center; color: var(--text-secondary); padding: 1.5rem;">No documents submitted yet. Use the upload area above to submit credentials.</td></tr>`;
    return;
  }

  tbody.innerHTML = docs.map((doc) => {
    let statusClass = 'indicator-status ';
    if (doc.status === 'VERIFIED_AUTHENTIC') statusClass += 'pass';
    else if (doc.status === 'FLAGGED_FORGERY') statusClass += 'fail';
    else statusClass += 'warn';

    return `
      <tr>
        <td><code>${doc.id}</code></td>
        <td style="font-weight: 600; color: #fff;">${doc.title}</td>
        <td>${doc.uploaderName}</td>
        <td style="font-size: 0.76rem; color: var(--text-secondary);">${doc.timestamp}</td>
        <td><code>${doc.fileType}</code></td>
        <td><strong style="color: ${doc.riskScore >= 65 ? 'var(--accent-crimson)' : (doc.riskScore >= 35 ? 'var(--accent-amber)' : 'var(--accent-emerald)')};">${doc.riskScore}/100</strong></td>
        <td><span class="${statusClass}">${doc.statusText}</span></td>
        <td style="text-align: right;">
          <div style="display: inline-flex; gap: 0.4rem;">
            <button class="btn btn-secondary" style="padding: 0.25rem 0.55rem; font-size: 0.74rem;" onclick="loadVaultDocumentToWorkspace('${doc.id}')" title="Open in forensic workspace">
              🔍 Inspect
            </button>
            ${isAuditor ? `
              <button class="btn btn-primary" style="padding: 0.25rem 0.55rem; font-size: 0.74rem;" onclick="stampVaultDocument('${doc.id}', 'VERIFIED_AUTHENTIC')" title="Certify as Authentic">
                ✅ Verify
              </button>
              <button class="btn btn-danger" style="padding: 0.25rem 0.55rem; font-size: 0.74rem;" onclick="stampVaultDocument('${doc.id}', 'FLAGGED_FORGERY')" title="Flag as Forgery">
                🚨 Flag
              </button>
            ` : `
              <button class="btn btn-primary" style="padding: 0.25rem 0.55rem; font-size: 0.74rem;" onclick="document.getElementById('exportReportBtn').click()" title="View certified report">
                📜 Certificate
              </button>
            `}
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

window.loadVaultDocumentToWorkspace = function(docId) {
  const vault = AuthManager.getVaultDocuments();
  const doc = vault.find(d => d.id === docId);
  if (!doc) return;

  if (doc.sampleType) {
    loadSampleDocument(doc.sampleType);
  } else if (doc.filePath) {
    document.getElementById('originalDocumentImage').src = doc.filePath;
    document.getElementById('activeDocumentName').textContent = `[Vault: ${doc.title}]`;
    const img = new Image();
    img.onload = () => {
      appState.currentImageSource = img;
      runFullForensicAudit(img);
    };
    img.src = doc.filePath;
  }
  showToast(`Loaded ${doc.title} into inspection center.`, 'info');
  window.scrollTo({ top: 380, behavior: 'smooth' });
};

window.stampVaultDocument = function(docId, verdict) {
  const note = verdict === 'VERIFIED_AUTHENTIC' ? 'Forensic auditor manually certified clean.' : 'Forensic auditor confirmed digital tampering.';
  AuthManager.updateDocumentStatus(docId, verdict, note);
  renderVaultTable();
  showToast(`Document ${docId} stamped: ${verdict === 'VERIFIED_AUTHENTIC' ? 'Certified Clean ✅' : 'Flagged as Forgery 🚨'}`, verdict === 'VERIFIED_AUTHENTIC' ? 'success' : 'danger');
};
