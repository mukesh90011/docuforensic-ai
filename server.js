
// 2. Secure Central User Registration
app.post('/api/db/user/register', (req, res) => {
  try {
    const {
      firstName,
      surname,
      name,
      email,
      password,
      role,
      title,
      department
    } = req.body || {};

    if (!email || !password) {
      return res.status(400).json({
        success: false,
        error: 'Email and password required.'
      });
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const cleanPassword = String(password);

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.status(400).json({
        success: false,
        error: 'Please enter a valid email address.'
      });
    }

    if (cleanPassword.length < 8 || cleanPassword.length > 128) {
      return res.status(400).json({
        success: false,
        error: 'Password must contain 8 to 128 characters.'
      });
    }

    // Never allow public registration of the master owner.
    if (cleanEmail === OWNER_ADMIN_EMAIL) {
      return res.status(403).json({
        success: false,
        error: 'Master Owner account must be provisioned securely.'
      });
    }

    const db = getDb();
    db.users = db.users || [];
    db.bannedEmails = db.bannedEmails || [];

    if (db.bannedEmails.includes(cleanEmail)) {
      return res.status(403).json({
        success: false,
        error: 'This email has been permanently banned.'
      });
    }

    const existing = db.users.find(
      u => (u.email || '').toLowerCase() === cleanEmail
    );

    if (existing) {
      return res.status(409).json({
        success: false,
        error: 'This email is already registered.'
      });
    }

    // Public registration cannot grant privileged roles.
    const safeRole = 'citizen';

    const newUser = {
      id: `usr_${crypto.randomUUID()}`,
      firstName: String(firstName || 'Agent').trim(),
      surname: String(surname || '').trim(),
      name: String(name || `${firstName || ''} ${surname || ''}`).trim(),
      email: cleanEmail,
      password: hashPassword(cleanPassword),
      role: safeRole,
      title: 'Citizen Document Holder',
      department: 'Cyber Verification Division',
      avatar: '👤',
      verifiedGmail: false,
      createdAt: new Date().toISOString()
    };

    db.users.push(newUser);

    if (!saveDb(db)) {
      return res.status(500).json({
        success: false,
        error: 'Database save failed.'
      });
    }

    const { password: removedPassword, ...safeUser } = newUser;
    const token = issueAuthToken(safeUser);

    console.log(`[SECURE REGISTRATION] ${cleanEmail}`);

    return res.status(201).json({
      success: true,
      user: safeUser,
      token
    });

  } catch (err) {
    console.error('[REGISTRATION ERROR]', err);

    return res.status(500).json({
      success: false,
      error: 'Registration failed. Please try again.'
    });
  }
});
