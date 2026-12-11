const path = require("path");

// On Render, set DATA_DIR to a persistent disk mount (e.g. /var/data).
const dataDir = process.env.DATA_DIR || __dirname;

module.exports = {
  databaseDir: path.join(dataDir, "database"),
  uploadDir: path.join(dataDir, "uploads"),
};
