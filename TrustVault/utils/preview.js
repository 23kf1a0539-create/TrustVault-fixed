const path = require("path");

const TEXT_EXTENSIONS = new Set([
  "json", "md", "js", "ts", "css", "html", "csv", "xml", "yml", "yaml", "txt", "log",
]);

/**
 * Send an uploaded file for inline preview without letting it run as a web page.
 * Anything that cannot be previewed safely is refused, so view-only stays view-only.
 */
function sendPreview(res, { root, storedName, originalName, mimeType }) {
  const mime = String(mimeType || "").toLowerCase();
  const ext = path.extname(originalName).slice(1).toLowerCase();

  let contentType = null;
  if (mime === "application/pdf" || ext === "pdf") contentType = "application/pdf";
  else if (/^(image|audio|video)\//.test(mime)) contentType = mime;
  else if (mime.startsWith("text/") || TEXT_EXTENSIONS.has(ext)) contentType = "text/plain; charset=utf-8";

  if (!contentType) {
    return res.status(415).send("Inline preview is not available for this file type");
  }

  // Sandboxing blocks scripts (e.g. inside SVG). Browsers' PDF viewers do not work sandboxed.
  if (contentType !== "application/pdf") {
    res.setHeader("Content-Security-Policy", "sandbox; default-src 'none'; style-src 'unsafe-inline'");
  }

  res.sendFile(
    storedName,
    {
      root,
      cacheControl: false,
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(originalName)}`,
        "Cache-Control": "private, no-store",
      },
    },
    (err) => {
      if (err && !res.headersSent) res.status(404).send("File could not be opened");
    }
  );
}

module.exports = { sendPreview };
