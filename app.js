// ==========================================
// TRUSTVAULT - MAIN SERVER
// ==========================================

const express = require("express");
const path = require("path");
const fs = require("fs");
const session = require("express-session");

const { initializeDatabase } = require("./db");
const SQLiteStore = require("connect-sqlite3")(session);
const { databaseDir, uploadDir: uploadDirectory } = require("./config");
const authRoutes = require("./routes/auth");
const createFilesRouter = require("./routes/files");
const createSharesRouter = require("./routes/shares");
const auditRoutes = require("./routes/audit");

const app = express();
const PORT = process.env.PORT || 3000;

// ==========================================
// UPLOADS DIRECTORY
// ==========================================

fs.mkdirSync(uploadDirectory, { recursive: true });
fs.mkdirSync(databaseDir, { recursive: true });

// ==========================================
// SECURITY & PARSING MIDDLEWARE
// ==========================================

const isProduction = process.env.NODE_ENV === "production";

if (isProduction && !process.env.SESSION_SECRET) {
  throw new Error("SESSION_SECRET must be set in production");
}

app.disable("x-powered-by");
if (isProduction) app.set("trust proxy", 1); // Render terminates HTTPS

app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  next();
});

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use(
  session({
    store: new SQLiteStore({
      db: "sessions.sqlite",
      dir: databaseDir,
      table: "sessions",
    }),
    secret:
      process.env.SESSION_SECRET || "trustvault-local-secret-change-in-prod",
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      secure: isProduction,
      maxAge: 60 * 60 * 1000,
    },
  })
);

// ==========================================
// PAGE ROUTES & PROTECTION
// ==========================================

app.get("/", (req, res) => {
  if (req.session && req.session.userId) {
    return res.redirect("/dashboard.html");
  }
  res.sendFile("index.html", { root: path.join(__dirname, "public") });
});

app.get("/dashboard.html", (req, res) => {
  if (!req.session || !req.session.userId) {
    return res.redirect("/login.html");
  }
  res.sendFile("dashboard.html", { root: path.join(__dirname, "public") });
});

// ==========================================
// HEALTH & API ROUTES
// ==========================================

app.get("/api/status", (req, res) => {
  res.json({
    success: true,
    service: "TrustVault",
    version: "2.0.0",
    message: "TrustVault backend is running!",
    timestamp: new Date().toISOString(),
  });
});

app.use(authRoutes);
app.use(createFilesRouter(uploadDirectory));
app.use(createSharesRouter(uploadDirectory));
app.use(auditRoutes);

// ==========================================
// STATIC FRONTEND FILES
// ==========================================

app.use(express.static(path.join(__dirname, "public")));

app.use("/api", (req, res) => {
  res.status(404).json({
    success: false,
    message: "API endpoint not found",
  });
});

// ==========================================
// START SERVER
// ==========================================

if (require.main === module) {
  initializeDatabase()
    .then(() => {
      app.listen(PORT, () => {
        console.log("--------------------------------");
        console.log("TrustVault Database & Hash Ledger: Ready");
        console.log("Authentication & Session Guard: Ready");
        console.log("Vault Storage & Sharing: Ready");
        console.log(`TrustVault running at http://localhost:${PORT}`);
        console.log("--------------------------------");
      });
    })
    .catch((error) => {
      console.error("Database initialization failed:", error);
      process.exit(1);
    });
}

module.exports = { app, initializeDatabase };
