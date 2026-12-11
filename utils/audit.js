const crypto = require("crypto");
const { dbRun, dbGet, dbAll } = require("../db");

const GENESIS_HASH = "0".repeat(64);

// Serialize audit writes so sequential previous_hash chaining never races
let auditWriteQueue = Promise.resolve();

/**
 * Compute deterministic SHA-256 hash for an audit log entry.
 */
function computeEntryHash({ userEmail, action, fileId, details, time, previousHash }) {
  const payload = JSON.stringify({
    user_email: userEmail,
    action,
    file_id: fileId ?? null,
    details: details ?? null,
    time,
    previous_hash: previousHash,
  });
  return crypto.createHash("sha256").update(payload).digest("hex");
}

/**
 * Append a tamper-evident entry to the hash-chained audit_log table.
 */
function logAudit({ userEmail, action, fileId = null, details = null }) {
  const task = async () => {
    const lastEntry = await dbGet(
      "SELECT entry_hash FROM audit_log ORDER BY id DESC LIMIT 1"
    );
    const previousHash = lastEntry ? lastEntry.entry_hash : GENESIS_HASH;
    const time = new Date().toISOString();
    const entryHash = computeEntryHash({
      userEmail,
      action,
      fileId,
      details,
      time,
      previousHash,
    });

    const result = await dbRun(
      `INSERT INTO audit_log (user_email, action, file_id, details, time, previous_hash, entry_hash)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [userEmail, action, fileId, details, time, previousHash, entryHash]
    );

    return {
      id: result.lastID,
      user_email: userEmail,
      action,
      file_id: fileId,
      details,
      time,
      previous_hash: previousHash,
      entry_hash: entryHash,
    };
  };

  auditWriteQueue = auditWriteQueue.then(task, task);
  return auditWriteQueue;
}

/**
 * Verify the cryptographic integrity of the entire audit_log chain from genesis.
 */
async function verifyAuditChain() {
  const rows = await dbAll(
    "SELECT id, user_email, action, file_id, details, time, previous_hash, entry_hash FROM audit_log ORDER BY id ASC"
  );

  let expectedPrevious = GENESIS_HASH;
  let brokenAtId = null;
  let reason = null;

  for (const row of rows) {
    if (row.previous_hash !== expectedPrevious) {
      brokenAtId = row.id;
      reason = "Previous hash mismatch";
      break;
    }

    const expectedEntryHash = computeEntryHash({
      userEmail: row.user_email,
      action: row.action,
      fileId: row.file_id,
      details: row.details,
      time: row.time,
      previousHash: row.previous_hash,
    });

    if (row.entry_hash !== expectedEntryHash) {
      brokenAtId = row.id;
      reason = "Entry payload hash mismatch";
      break;
    }

    expectedPrevious = row.entry_hash;
  }

  return {
    valid: brokenAtId === null,
    totalEntries: rows.length,
    verifiedEntries: brokenAtId === null ? rows.length : rows.findIndex((r) => r.id === brokenAtId),
    brokenAtId,
    reason,
    latestHash: rows.length ? rows[rows.length - 1].entry_hash : GENESIS_HASH,
    genesisHash: GENESIS_HASH,
  };
}

module.exports = {
  GENESIS_HASH,
  logAudit,
  verifyAuditChain,
};
