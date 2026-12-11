/**
 * Express middleware ensuring an authenticated user session exists.
 */
function requireLogin(req, res, next) {
  if (!req.session || !req.session.userId) {
    return res.status(401).json({
      success: false,
      message: "Please login first",
    });
  }
  next();
}

/**
 * Determine if the client expects a JSON response rather than an HTML redirect.
 */
function wantsJson(req) {
  const accept = req.headers.accept || "";
  return (
    req.xhr ||
    req.is("application/json") ||
    accept.includes("application/json")
  );
}

/**
 * Compute SHA-256 hex digest for a file on disk.
 */
const fs = require("fs");
const crypto = require("crypto");

function computeFileSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
    stream.on("error", reject);
  });
}

module.exports = {
  requireLogin,
  wantsJson,
  computeFileSha256,
};
