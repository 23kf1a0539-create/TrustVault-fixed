const express = require("express");
const bcrypt = require("bcryptjs");
const { dbRun, dbGet } = require("../db");
const { logAudit, verifyAuditChain } = require("../utils/audit");
const { requireLogin, wantsJson } = require("../middleware/auth");

const rateLimit = require("../middleware/rateLimit");

const router = express.Router();
const authLimiter = rateLimit({ max: 20, windowMs: 15 * 60 * 1000 });
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

router.post("/api/register", authLimiter, async (req, res) => {
  const { name, email, password, organization, department } = req.body || {};

  if (!name || !email || !password) {
    const msg = "All fields are required";
    return wantsJson(req)
      ? res.status(400).json({ success: false, message: msg })
      : res.status(400).send(msg);
  }

  const trimmedName = String(name).trim();
  const trimmedEmail = String(email).trim().toLowerCase();
  const trimmedOrg = organization ? String(organization).trim().slice(0, 80) : "";
  const trimmedDept = department ? String(department).trim().slice(0, 60) : "";

  if (!trimmedName || trimmedName.length < 2) {
    const msg = "Name must contain at least 2 characters";
    return wantsJson(req)
      ? res.status(400).json({ success: false, message: msg })
      : res.status(400).send(msg);
  }

  if (!EMAIL_REGEX.test(trimmedEmail)) {
    const msg = "Please enter a valid email address";
    return wantsJson(req)
      ? res.status(400).json({ success: false, message: msg })
      : res.status(400).send(msg);
  }

  if (String(password).length < 8) {
    const msg = "Password must contain at least 8 characters";
    return wantsJson(req)
      ? res.status(400).json({ success: false, message: msg })
      : res.status(400).send(msg);
  }

  try {
    const existing = await dbGet(
      "SELECT id FROM users WHERE email = ? COLLATE NOCASE",
      [trimmedEmail]
    );
    if (existing) {
      const msg = "An account with this email already exists";
      return wantsJson(req)
        ? res.status(409).json({ success: false, message: msg })
        : res.status(409).send(msg);
    }

    const hashedPassword = await bcrypt.hash(String(password), 10);
    const createdAt = new Date().toISOString();

    const result = await dbRun(
      `INSERT INTO users (name, organization, department, email, password, role, created_at)
       VALUES (?, ?, ?, ?, ?, 'user', ?)`,
      [trimmedName, trimmedOrg, trimmedDept, trimmedEmail, hashedPassword, createdAt]
    );

    await logAudit({
      userEmail: trimmedEmail,
      action: "USER_REGISTERED",
      details: `Vault account created for ${trimmedName}`,
    });

    if (wantsJson(req)) {
      return res.status(201).json({
        success: true,
        message: "Registration successful! You can now sign in.",
        userId: result.lastID,
        redirect: "/login.html",
      });
    }

    res.redirect("/login.html?registered=1");
  } catch (error) {
    console.error("Registration error:", error);
    const msg = "Registration failed due to a server error";
    return wantsJson(req)
      ? res.status(500).json({ success: false, message: msg })
      : res.status(500).send(msg);
  }
});

router.post("/api/login", authLimiter, async (req, res) => {
  const { email, password } = req.body || {};

  if (!email || !password) {
    const msg = "Please enter email and password";
    return wantsJson(req)
      ? res.status(400).json({ success: false, message: msg })
      : res.status(400).send(msg);
  }

  const trimmedEmail = String(email).trim().toLowerCase();

  try {
    const user = await dbGet(
      "SELECT * FROM users WHERE email = ? COLLATE NOCASE",
      [trimmedEmail]
    );

    if (!user) {
      await logAudit({
        userEmail: trimmedEmail,
        action: "LOGIN_FAILED",
        details: "Unknown account email",
      });
      const msg = "Incorrect email or password";
      return wantsJson(req)
        ? res.status(401).json({ success: false, message: msg })
        : res.status(401).send(msg);
    }

    const isMatch = await bcrypt.compare(String(password), user.password);
    if (!isMatch) {
      await logAudit({
        userEmail: user.email,
        action: "LOGIN_FAILED",
        details: "Incorrect password attempt",
      });
      const msg = "Incorrect email or password";
      return wantsJson(req)
        ? res.status(401).json({ success: false, message: msg })
        : res.status(401).send(msg);
    }

    // New session ID on login (prevents session fixation)
    await new Promise((resolve, reject) => {
      req.session.regenerate((err) => (err ? reject(err) : resolve()));
    });

    req.session.userId = user.id;
    req.session.userName = user.name || user.email.split("@")[0];
    req.session.userEmail = user.email;
    req.session.userRole = user.role;

    await new Promise((resolve, reject) => {
      req.session.save((err) => (err ? reject(err) : resolve()));
    });

    await logAudit({
      userEmail: user.email,
      action: "LOGIN_SUCCESS",
      details: "Authenticated session established",
    });

    if (wantsJson(req)) {
      return res.json({
        success: true,
        message: "Signed in successfully",
        redirect: "/dashboard.html",
        user: {
          id: user.id,
          name: req.session.userName,
          email: user.email,
          role: user.role,
        },
      });
    }

    res.redirect("/dashboard.html");
  } catch (error) {
    console.error("Login error:", error);
    const msg = "Login error";
    return wantsJson(req)
      ? res.status(500).json({ success: false, message: msg })
      : res.status(500).send(msg);
  }
});

router.get("/api/me", requireLogin, async (req, res) => {
  try {
    const user = await dbGet(
      "SELECT id, name, organization, department, email, role, created_at FROM users WHERE id = ?",
      [req.session.userId]
    );

    if (!user) {
      return res.status(404).json({ success: false, message: "User not found" });
    }

    const fileStats = await dbGet(
      `SELECT COUNT(*) AS totalFiles, COALESCE(SUM(size), 0) AS totalBytes
       FROM files WHERE user_id = ?`,
      [user.id]
    );

    const sharedByMe = await dbGet(
      `SELECT COUNT(*) AS count
       FROM shares WHERE shared_by_email = ? COLLATE NOCASE`,
      [user.email]
    );

    const sharedWithMe = await dbGet(
      `SELECT COUNT(*) AS count
       FROM shares WHERE shared_with_email = ? COLLATE NOCASE`,
      [user.email]
    );

    const auditSummary = await verifyAuditChain();

    res.json({
      success: true,
      user: {
        id: user.id,
        name: user.name || user.email.split("@")[0],
        organization: user.organization || "",
        department: user.department || "",
        email: user.email,
        role: user.role,
        created_at: user.created_at,
      },
      stats: {
        totalFiles: fileStats ? fileStats.totalFiles : 0,
        totalBytes: fileStats ? fileStats.totalBytes : 0,
        sharedByMe: sharedByMe ? sharedByMe.count : 0,
        sharedWithMe: sharedWithMe ? sharedWithMe.count : 0,
        auditValid: auditSummary.valid,
        auditTotalEntries: auditSummary.totalEntries,
      },
    });
  } catch (error) {
    console.error("Profile fetch error:", error);
    res.status(500).json({ success: false, message: "Could not load account profile" });
  }
});

async function handleLogout(req, res) {
  const email = req.session?.userEmail;
  if (email) {
    try {
      await logAudit({
        userEmail: email,
        action: "LOGOUT",
        details: "Session terminated by user",
      });
    } catch (err) {
      console.error("Logout audit error:", err);
    }
  }

  req.session.destroy((err) => {
    if (err) {
      return res.status(500).json({ success: false, message: "Logout failed" });
    }
    res.clearCookie("connect.sid");
    if (wantsJson(req)) {
      return res.json({ success: true, redirect: "/login.html" });
    }
    res.redirect("/login.html");
  });
}

router.get("/logout", handleLogout);
router.post("/api/logout", handleLogout);

module.exports = router;
