const express = require("express");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const multer = require("multer");
const { dbRun, dbGet, dbAll } = require("../db");
const { logAudit } = require("../utils/audit");
const { sendPreview } = require("../utils/preview");
const { requireLogin, computeFileSha256 } = require("../middleware/auth");

const ALLOWED_CATEGORIES = ["General", "Confidential", "Financial", "Legal", "Engineering", "Personal"];
const ALLOWED_SENSITIVITIES = ["Standard", "Internal", "Confidential", "Restricted"];
const ALLOWED_VERSIONS = ["v1.0", "Draft", "In Review", "Final", "Signed"];

function normalizeFileMetadata(body = {}, defaults = {}) {
  const rawCategory = String(body.category || defaults.category || "General").trim();
  const rawSensitivity = String(body.sensitivity || defaults.sensitivity || "Standard").trim();
  const rawVersion = String(body.version_label || defaults.version_label || "v1.0").trim();
  const rawTags = body.tags !== undefined ? body.tags : defaults.tags || "";
  const rawDesc = body.description !== undefined ? body.description : defaults.description || "";

  const category = ALLOWED_CATEGORIES.includes(rawCategory) ? rawCategory : "General";
  const sensitivity = ALLOWED_SENSITIVITIES.includes(rawSensitivity) ? rawSensitivity : "Standard";
  const versionLabel = ALLOWED_VERSIONS.includes(rawVersion) ? rawVersion : "v1.0";
  const tags = rawTags
    ? String(rawTags)
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 6)
        .join(", ")
        .slice(0, 160)
    : "";
  const description = rawDesc ? String(rawDesc).trim().slice(0, 280) : "";

  return { category, sensitivity, versionLabel, tags, description };
}

function createFilesRouter(uploadDirectory) {
  const router = express.Router();

  const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, uploadDirectory),
    filename: (req, file, cb) => cb(null, crypto.randomUUID()),
  });

  const upload = multer({
    storage,
    defParamCharset: "utf8", // keep non-English filenames intact
    limits: {
      fileSize: 10 * 1024 * 1024, // 10 MB
    },
  });

  router.post(
    "/api/files",
    requireLogin,
    (req, res, next) => {
      upload.single("file")(req, res, (err) => {
        if (err) {
          return res.status(400).json({
            success: false,
            message:
              err.code === "LIMIT_FILE_SIZE"
                ? "File size must be 10 MB or less"
                : err.message,
          });
        }
        next();
      });
    },
    async (req, res) => {
      if (!req.file) {
        return res.status(400).json({
          success: false,
          message: "Please select a file",
        });
      }

      try {
        const user = await dbGet("SELECT email FROM users WHERE id = ?", [
          req.session.userId,
        ]);

        if (!user) {
          fs.unlink(req.file.path, () => {});
          return res.status(500).json({
            success: false,
            message: "Could not find account information",
          });
        }

        const sha256 = await computeFileSha256(req.file.path);
        const uploadedTime = new Date().toISOString();

        const { category, sensitivity, versionLabel, tags, description } =
          normalizeFileMetadata(req.body);

        const result = await dbRun(
          `INSERT INTO files
           (filename, originalname, owner_email, uploaded_at,
            user_id, original_name, stored_name, mime_type, size, sha256,
            category, sensitivity, version_label, tags, description)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            req.file.filename,
            req.file.originalname,
            user.email,
            uploadedTime,
            req.session.userId,
            req.file.originalname,
            req.file.filename,
            req.file.mimetype || "application/octet-stream",
            req.file.size,
            sha256,
            category,
            sensitivity,
            versionLabel,
            tags,
            description,
          ]
        );

        await logAudit({
          userEmail: user.email,
          action: "FILE_UPLOAD",
          fileId: result.lastID,
          details: `Uploaded "${req.file.originalname}" [${category}/${sensitivity}/${versionLabel}] (${req.file.size} bytes, SHA-256 ${sha256.slice(0, 12)}…)`,
        });

        res.status(201).json({
          success: true,
          message: "File stored in TrustVault!",
          fileId: result.lastID,
          sha256,
          category,
          sensitivity,
          version_label: versionLabel,
          tags,
        });
      } catch (error) {
        fs.unlink(req.file.path, () => {});
        console.error("Upload error:", error);
        res.status(500).json({
          success: false,
          message: "Could not save file information",
        });
      }
    }
  );

  router.get("/api/files", requireLogin, async (req, res) => {
    try {
      const search = req.query.q ? `%${String(req.query.q).trim()}%` : null;
      const category = req.query.category ? String(req.query.category).trim() : null;
      const sensitivity = req.query.sensitivity ? String(req.query.sensitivity).trim() : null;
      const params = [req.session.userId];
      let whereClause = "WHERE f.user_id = ?";

      if (search) {
        whereClause +=
          " AND (f.original_name LIKE ? COLLATE NOCASE OR f.description LIKE ? COLLATE NOCASE OR f.tags LIKE ? COLLATE NOCASE)";
        params.push(search, search, search);
      }

      if (category && category !== "All") {
        whereClause += " AND f.category = ?";
        params.push(category);
      }

      if (sensitivity && sensitivity !== "All") {
        whereClause += " AND f.sensitivity = ?";
        params.push(sensitivity);
      }

      const files = await dbAll(
        `SELECT
           f.id,
           f.original_name,
           f.mime_type,
           f.size,
           f.sha256,
           f.category,
           f.sensitivity,
           f.version_label,
           f.tags,
           f.description,
           f.uploaded_at,
           (SELECT COUNT(*) FROM shares s WHERE s.file_id = f.id) AS share_count
         FROM files f
         ${whereClause}
         ORDER BY f.id DESC`,
        params
      );

      res.json(files);
    } catch (error) {
      console.error("Load files error:", error);
      res.status(500).json({
        success: false,
        message: "Could not load files",
      });
    }
  });

  router.get("/api/files/:id/view", requireLogin, async (req, res) => {
    try {
      const file = await dbGet(
        "SELECT * FROM files WHERE id = ? AND user_id = ?",
        [req.params.id, req.session.userId]
      );

      if (!file) {
        return res.status(404).send("File not found");
      }

      const storedName = path.basename(file.stored_name || file.filename);
      const filePath = path.join(uploadDirectory, storedName);

      if (!fs.existsSync(filePath)) {
        return res.status(404).send("File missing from vault storage");
      }

      await logAudit({
        userEmail: file.owner_email,
        action: "FILE_VIEW",
        fileId: file.id,
        details: `Previewed "${file.original_name}"`,
      });

      sendPreview(res, {
        root: uploadDirectory,
        storedName,
        originalName: file.original_name,
        mimeType: file.mime_type,
      });
    } catch (error) {
      console.error("View file error:", error);
      res.status(500).send("Database error");
    }
  });

  router.get("/api/files/:id/download", requireLogin, async (req, res) => {
    try {
      const file = await dbGet(
        "SELECT * FROM files WHERE id = ? AND user_id = ?",
        [req.params.id, req.session.userId]
      );

      if (!file) {
        return res.status(404).send("File not found");
      }

      const storedName = path.basename(file.stored_name || file.filename);
      const filePath = path.join(uploadDirectory, storedName);

      if (!fs.existsSync(filePath)) {
        return res.status(404).send("File missing from vault storage");
      }

      await logAudit({
        userEmail: file.owner_email,
        action: "FILE_DOWNLOAD",
        fileId: file.id,
        details: `Downloaded "${file.original_name}"`,
      });

      res.download(
        storedName,
        file.original_name,
        { root: uploadDirectory },
        (downloadErr) => {
          if (downloadErr && !res.headersSent) {
            res.status(404).send("File could not be downloaded");
          }
        }
      );
    } catch (error) {
      console.error("Download error:", error);
      res.status(500).send("Database error");
    }
  });

  router.delete("/api/files/:id", requireLogin, async (req, res) => {
    try {
      const file = await dbGet(
        "SELECT * FROM files WHERE id = ? AND user_id = ?",
        [req.params.id, req.session.userId]
      );

      if (!file) {
        return res.status(404).json({
          success: false,
          message: "File not found or unauthorized",
        });
      }

      const filePath = path.join(
        uploadDirectory,
        path.basename(file.stored_name || file.filename)
      );

      await dbRun("DELETE FROM files WHERE id = ? AND user_id = ?", [
        file.id,
        req.session.userId,
      ]);

      fs.unlink(filePath, () => {});

      await logAudit({
        userEmail: file.owner_email,
        action: "FILE_DELETE",
        fileId: file.id,
        details: `Deleted "${file.original_name}" from vault`,
      });

      res.json({
        success: true,
        message: "File permanently deleted from vault",
      });
    } catch (error) {
      console.error("Delete file error:", error);
      res.status(500).json({
        success: false,
        message: "Could not delete file",
      });
    }
  });

  router.patch("/api/files/:id", requireLogin, async (req, res) => {
    try {
      const file = await dbGet(
        "SELECT * FROM files WHERE id = ? AND user_id = ?",
        [req.params.id, req.session.userId]
      );

      if (!file) {
        return res.status(404).json({
          success: false,
          message: "File not found or unauthorized",
        });
      }

      const { category, sensitivity, versionLabel, tags, description } =
        normalizeFileMetadata(req.body, file);

      await dbRun(
        `UPDATE files
         SET category = ?, sensitivity = ?, version_label = ?, tags = ?, description = ?
         WHERE id = ? AND user_id = ?`,
        [category, sensitivity, versionLabel, tags, description, file.id, req.session.userId]
      );

      await logAudit({
        userEmail: file.owner_email,
        action: "FILE_METADATA_UPDATED",
        fileId: file.id,
        details: `Updated metadata on "${file.original_name}" [${category}/${sensitivity}/${versionLabel}]`,
      });

      res.json({
        success: true,
        message: "Asset metadata updated",
        file: {
          id: file.id,
          category,
          sensitivity,
          version_label: versionLabel,
          tags,
          description,
        },
      });
    } catch (error) {
      console.error("Update file metadata error:", error);
      res.status(500).json({
        success: false,
        message: "Could not update file metadata",
      });
    }
  });

  return router;
}

module.exports = createFilesRouter;
