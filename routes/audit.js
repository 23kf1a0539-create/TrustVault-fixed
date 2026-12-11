const express = require("express");
const { dbGet, dbAll } = require("../db");
const { verifyAuditChain } = require("../utils/audit");
const { requireLogin } = require("../middleware/auth");

const router = express.Router();

router.get("/api/audit", requireLogin, async (req, res) => {
  try {
    const user = await dbGet("SELECT email FROM users WHERE id = ?", [
      req.session.userId,
    ]);

    if (!user) {
      return res.status(404).json({ success: false, message: "User not found" });
    }

    const entries = await dbAll(
      `SELECT
         a.id,
         a.user_email,
         a.action,
         a.file_id,
         a.details,
         a.time,
         a.previous_hash,
         a.entry_hash
       FROM audit_log a
       WHERE a.user_email = ? COLLATE NOCASE
          OR a.file_id IN (SELECT id FROM files WHERE user_id = ?)
       ORDER BY a.id DESC
       LIMIT 100`,
      [user.email, req.session.userId]
    );

    const verification = await verifyAuditChain();

    res.json({
      success: true,
      entries,
      verification,
    });
  } catch (error) {
    console.error("Audit fetch error:", error);
    res.status(500).json({
      success: false,
      message: "Could not load audit ledger",
    });
  }
});

router.get("/api/audit/verify", requireLogin, async (req, res) => {
  try {
    const verification = await verifyAuditChain();
    res.json({
      success: true,
      verification,
    });
  } catch (error) {
    console.error("Audit verify error:", error);
    res.status(500).json({
      success: false,
      message: "Could not verify audit chain",
    });
  }
});

module.exports = router;
