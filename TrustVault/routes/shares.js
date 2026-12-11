const express = require("express");
const path = require("path");
const fs = require("fs");
const { dbRun, dbGet, dbAll } = require("../db");
const { logAudit } = require("../utils/audit");
const { sendPreview } = require("../utils/preview");
const { requireLogin } = require("../middleware/auth");

function createSharesRouter(uploadDirectory) {
  const router = express.Router();

  // List active shares for an owned file
  router.get("/api/files/:id/shares", requireLogin, async (req, res) => {
    try {
      const file = await dbGet(
        "SELECT id, original_name FROM files WHERE id = ? AND user_id = ?",
        [req.params.id, req.session.userId]
      );

      if (!file) {
        return res.status(404).json({
          success: false,
          message: "File not found",
        });
      }

      const shares = await dbAll(
        `SELECT
           s.id AS share_id,
           s.shared_with_email,
           u.name AS recipient_name,
           s.permission,
           s.note,
           s.expires_at,
           s.created_at
         FROM shares s
         LEFT JOIN users u ON u.email = s.shared_with_email COLLATE NOCASE
         WHERE s.file_id = ?
         ORDER BY s.id DESC`,
        [file.id]
      );

      res.json({ success: true, file, shares });
    } catch (error) {
      console.error("List shares error:", error);
      res.status(500).json({
        success: false,
        message: "Could not load file shares",
      });
    }
  });

  // Share an owned file with another registered user
  router.post("/api/files/:id/share", requireLogin, async (req, res) => {
    const { email, permission, note, expiresInDays } = req.body || {};

    if (
      typeof email !== "string" ||
      !email.trim() ||
      !["view", "view_download"].includes(permission)
    ) {
      return res.status(400).json({
        success: false,
        message: "Enter a valid recipient email and permission level",
      });
    }

    const recipientEmail = email.trim().toLowerCase();
    const shareNote = note ? String(note).trim().slice(0, 200) : "";
    const parsedDays = Number(expiresInDays);
    const expiresAt =
      Number.isFinite(parsedDays) && parsedDays > 0 && parsedDays <= 365
        ? new Date(Date.now() + parsedDays * 24 * 60 * 60 * 1000).toISOString()
        : null;

    try {
      const owner = await dbGet("SELECT email FROM users WHERE id = ?", [
        req.session.userId,
      ]);
      if (!owner) {
        return res.status(500).json({
          success: false,
          message: "Could not verify your account",
        });
      }

      if (owner.email.toLowerCase() === recipientEmail) {
        return res.status(400).json({
          success: false,
          message: "You cannot share a file with yourself",
        });
      }

      const recipient = await dbGet(
        "SELECT id, email, name FROM users WHERE email = ? COLLATE NOCASE",
        [recipientEmail]
      );
      if (!recipient) {
        return res.status(404).json({
          success: false,
          message: "Recipient account not found. Ask them to register first.",
        });
      }

      const file = await dbGet(
        "SELECT id, original_name FROM files WHERE id = ? AND user_id = ?",
        [req.params.id, req.session.userId]
      );
      if (!file) {
        return res.status(404).json({
          success: false,
          message: "File not found",
        });
      }

      const existingShare = await dbGet(
        "SELECT id FROM shares WHERE file_id = ? AND shared_with_email = ? COLLATE NOCASE",
        [file.id, recipient.email]
      );
      if (existingShare) {
        return res.status(409).json({
          success: false,
          message: `Already shared with ${recipient.email}. You can adjust permissions below.`,
        });
      }

      const result = await dbRun(
        `INSERT INTO shares (file_id, shared_with_email, shared_by_email, permission, note, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          file.id,
          recipient.email,
          owner.email,
          permission,
          shareNote,
          expiresAt,
          new Date().toISOString(),
        ]
      );

      await logAudit({
        userEmail: owner.email,
        action: "FILE_SHARE",
        fileId: file.id,
        details: `Shared "${file.original_name}" with ${recipient.email} (${permission}${expiresAt ? `, expires ${expiresAt.slice(0, 10)}` : ""})`,
      });

      res.status(201).json({
        success: true,
        message: `Shared with ${recipient.email} (${permission === "view_download" ? "View & Download" : "View Only"})`,
        shareId: result.lastID,
        expires_at: expiresAt,
      });
    } catch (error) {
      console.error("Share error:", error);
      res.status(400).json({
        success: false,
        message: "File already shared or sharing failed",
      });
    }
  });

  // Update an existing share permission
  router.patch("/api/files/:id/share/:shareId", requireLogin, async (req, res) => {
    const { permission } = req.body || {};
    if (!["view", "view_download"].includes(permission)) {
      return res.status(400).json({
        success: false,
        message: "Invalid permission value",
      });
    }

    try {
      const owner = await dbGet("SELECT email FROM users WHERE id = ?", [
        req.session.userId,
      ]);
      const share = await dbGet(
        `SELECT s.*, f.original_name
         FROM shares s
         JOIN files f ON f.id = s.file_id
         WHERE s.id = ? AND s.file_id = ? AND s.shared_by_email = ? COLLATE NOCASE`,
        [req.params.shareId, req.params.id, owner.email]
      );

      if (!share) {
        return res.status(404).json({
          success: false,
          message: "Share not found or you are not the owner",
        });
      }

      await dbRun("UPDATE shares SET permission = ? WHERE id = ?", [
        permission,
        share.id,
      ]);

      await logAudit({
        userEmail: owner.email,
        action: "SHARE_UPDATED",
        fileId: share.file_id,
        details: `Updated "${share.original_name}" access for ${share.shared_with_email} to ${permission}`,
      });

      res.json({
        success: true,
        message: "Share permission updated",
      });
    } catch (error) {
      console.error("Update share error:", error);
      res.status(500).json({
        success: false,
        message: "Could not update share permission",
      });
    }
  });

  // Revoke shared access
  router.delete("/api/files/:id/share/:shareId", requireLogin, async (req, res) => {
    try {
      const owner = await dbGet("SELECT email FROM users WHERE id = ?", [
        req.session.userId,
      ]);

      const share = await dbGet(
        `SELECT s.*, f.original_name
         FROM shares s
         JOIN files f ON f.id = s.file_id
         WHERE s.id = ? AND s.file_id = ? AND s.shared_by_email = ? COLLATE NOCASE`,
        [req.params.shareId, req.params.id, owner.email]
      );

      if (!share) {
        return res.status(404).json({
          success: false,
          message: "Share not found or you are not the owner",
        });
      }

      await dbRun("DELETE FROM shares WHERE id = ?", [share.id]);

      await logAudit({
        userEmail: owner.email,
        action: "SHARE_REVOKED",
        fileId: share.file_id,
        details: `Revoked "${share.original_name}" access from ${share.shared_with_email}`,
      });

      res.json({
        success: true,
        message: "Shared access revoked successfully",
      });
    } catch (error) {
      console.error("Revoke share error:", error);
      res.status(500).json({
        success: false,
        message: "Could not revoke access",
      });
    }
  });

  // View files shared with the logged-in user
  router.get("/api/shared-files", requireLogin, async (req, res) => {
    try {
      const user = await dbGet("SELECT email FROM users WHERE id = ?", [
        req.session.userId,
      ]);
      if (!user) {
        return res.status(500).json({
          success: false,
          message: "Could not verify account",
        });
      }

      const files = await dbAll(
        `SELECT
           shares.id AS share_id,
           shares.permission,
           shares.note,
           shares.expires_at,
           shares.created_at,
           shares.shared_by_email,
           owner.name AS shared_by_name,
           owner.organization AS shared_by_org,
           files.id AS file_id,
           files.original_name,
           files.mime_type,
           files.size,
           files.sha256,
           files.category,
           files.sensitivity,
           files.version_label,
           files.tags,
           files.description,
           files.uploaded_at
         FROM shares
         JOIN files ON files.id = shares.file_id
         LEFT JOIN users owner ON owner.email = shares.shared_by_email COLLATE NOCASE
         WHERE shares.shared_with_email = ? COLLATE NOCASE
         ORDER BY shares.id DESC`,
        [user.email]
      );

      const now = Date.now();
      const enriched = files.map((item) => ({
        ...item,
        is_expired: Boolean(item.expires_at && new Date(item.expires_at).getTime() <= now),
      }));

      res.json(enriched);
    } catch (error) {
      console.error("Shared files error:", error);
      res.status(500).json({
        success: false,
        message: "Could not load shared files",
      });
    }
  });

  // View shared file inline
  router.get("/api/shared-files/:id/view", requireLogin, async (req, res) => {
    try {
      const file = await dbGet(
        `SELECT files.*, shares.expires_at, users.email AS viewer_email
         FROM files
         JOIN shares ON shares.file_id = files.id
         JOIN users ON users.email = shares.shared_with_email COLLATE NOCASE
         WHERE files.id = ? AND users.id = ?`,
        [req.params.id, req.session.userId]
      );

      if (!file) {
        return res.status(404).send("Shared file not found");
      }

      if (file.expires_at && new Date(file.expires_at).getTime() <= Date.now()) {
        await logAudit({
          userEmail: file.viewer_email,
          action: "SHARE_EXPIRED_ATTEMPT",
          fileId: file.id,
          details: `Blocked expired view attempt on "${file.original_name}"`,
        });
        return res.status(403).send("This share link has expired");
      }

      const storedName = path.basename(file.stored_name || file.filename);
      const filePath = path.join(uploadDirectory, storedName);

      if (!fs.existsSync(filePath)) {
        return res.status(404).send("File missing from storage");
      }

      await logAudit({
        userEmail: file.viewer_email,
        action: "SHARED_FILE_VIEW",
        fileId: file.id,
        details: `Viewed shared file "${file.original_name}"`,
      });

      sendPreview(res, {
        root: uploadDirectory,
        storedName,
        originalName: file.original_name,
        mimeType: file.mime_type,
      });
    } catch (error) {
      console.error("Shared view error:", error);
      res.status(500).send("Database error");
    }
  });

  // Download shared file (only if permission is view_download)
  router.get("/api/shared-files/:id/download", requireLogin, async (req, res) => {
    try {
      const user = await dbGet("SELECT email FROM users WHERE id = ?", [
        req.session.userId,
      ]);

      const share = await dbGet(
        `SELECT files.*, shares.permission, shares.expires_at
         FROM files
         JOIN shares ON shares.file_id = files.id
         WHERE files.id = ? AND shares.shared_with_email = ? COLLATE NOCASE`,
        [req.params.id, user.email]
      );

      if (!share) {
        return res.status(404).send("Shared file not found");
      }

      if (share.expires_at && new Date(share.expires_at).getTime() <= Date.now()) {
        await logAudit({
          userEmail: user.email,
          action: "SHARE_EXPIRED_ATTEMPT",
          fileId: share.id,
          details: `Blocked expired download attempt on "${share.original_name}"`,
        });
        return res.status(403).send("This share link has expired");
      }

      if (share.permission !== "view_download") {
        await logAudit({
          userEmail: user.email,
          action: "SHARED_DOWNLOAD_DENIED",
          fileId: share.id,
          details: `Blocked download attempt on view-only file "${share.original_name}"`,
        });
        return res.status(403).send("Download permission not available");
      }

      const storedName = path.basename(share.stored_name || share.filename);
      const filePath = path.join(uploadDirectory, storedName);

      if (!fs.existsSync(filePath)) {
        return res.status(404).send("File missing from storage");
      }

      await logAudit({
        userEmail: user.email,
        action: "SHARED_FILE_DOWNLOAD",
        fileId: share.id,
        details: `Downloaded shared file "${share.original_name}"`,
      });

      res.download(
        storedName,
        share.original_name,
        { root: uploadDirectory },
        (downloadErr) => {
          if (downloadErr && !res.headersSent) {
            res.status(404).send("File could not be downloaded");
          }
        }
      );
    } catch (error) {
      console.error("Shared download error:", error);
      res.status(500).send("Database error");
    }
  });

  return router;
}

module.exports = createSharesRouter;
