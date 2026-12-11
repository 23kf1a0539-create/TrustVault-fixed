(function () {
  const state = {
    user: null,
    files: [],
    sharedFiles: [],
    auditEntries: [],
    selectedUploadFile: null,
    activeShareFile: null,
    activeEditFile: null,
  };

  // ==========================================
  // UTILITIES & ANIMATED FEEDBACK
  // ==========================================

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatBytes(bytes) {
    const n = Number(bytes || 0);
    if (n === 0) return "0 B";
    const units = ["B", "KB", "MB", "GB"];
    const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), units.length - 1);
    const val = n / Math.pow(1024, i);
    return `${val >= 10 || i === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[i]}`;
  }

  function formatTime(iso) {
    if (!iso) return "—";
    const d = new Date(iso);
    return d.toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  function getFileExtension(name) {
    const parts = String(name || "").split(".");
    if (parts.length < 2) return "FILE";
    return parts.pop().slice(0, 4).toUpperCase();
  }

  function animateNumber(el, target) {
    if (!el) return;
    const start = parseInt(el.dataset.val || "0", 10);
    const end = Number(target || 0);
    el.dataset.val = String(end);
    if (start === end) {
      el.textContent = String(end);
      return;
    }

    const duration = 420;
    const startTime = performance.now();

    function tick(now) {
      const progress = Math.min((now - startTime) / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      el.textContent = String(Math.round(start + (end - start) * eased));
      if (progress < 1) requestAnimationFrame(tick);
    }

    requestAnimationFrame(tick);
  }

  function toast(message, type = "info") {
    const stack = document.getElementById("toastStack");
    const item = document.createElement("div");
    item.className = `toast toast-${type}`;
    item.textContent = message;
    stack.appendChild(item);

    setTimeout(() => {
      item.style.opacity = "0";
      item.style.transform = "translateY(8px)";
      item.style.transition = "opacity 0.25s ease, transform 0.25s ease";
      setTimeout(() => item.remove(), 260);
    }, 3400);
  }

  function openModal(id) {
    const modal = document.getElementById(id);
    if (modal) modal.classList.add("open");
  }

  function closeModal(id) {
    const modal = document.getElementById(id);
    if (modal) modal.classList.remove("open");
  }

  document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
  });

  document.querySelectorAll(".modal-overlay").forEach((overlay) => {
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) closeModal(overlay.id);
    });
  });

  function confirmAction(title, message) {
    return new Promise((resolve) => {
      const titleEl = document.getElementById("confirmModalTitle");
      const msgEl = document.getElementById("confirmModalMessage");
      const okBtn = document.getElementById("confirmOkBtn");
      const cancelBtn = document.getElementById("confirmCancelBtn");

      titleEl.textContent = title;
      msgEl.textContent = message;
      openModal("confirmModal");

      function cleanup(result) {
        okBtn.removeEventListener("click", onOk);
        cancelBtn.removeEventListener("click", onCancel);
        closeModal("confirmModal");
        resolve(result);
      }

      function onOk() { cleanup(true); }
      function onCancel() { cleanup(false); }

      okBtn.addEventListener("click", onOk);
      cancelBtn.addEventListener("click", onCancel);
    });
  }

  // ==========================================
  // NAVIGATION & VIEW SWITCHING
  // ==========================================

  const sidebar = document.getElementById("sidebar");
  const mobileMenuBtn = document.getElementById("mobileMenuBtn");
  if (mobileMenuBtn) {
    mobileMenuBtn.addEventListener("click", () => {
      sidebar.classList.toggle("open");
    });
  }

  const viewTitles = {
    vault: ["Vault Overview", "Upload, classify, fingerprint, and govern your protected files"],
    shared: ["Shared With Me", "Assets shared with you under granular access rules"],
    audit: ["Audit Ledger", "Immutable SHA-256 hash-chained security activity"],
    security: ["Security Posture", "Active cryptographic & access-control safeguards"],
    guide: ["Project Guide", "How TrustVault works and what every field means"],
  };

  function switchView(viewName) {
    document.querySelectorAll(".nav-item[data-view]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.view === viewName);
    });

    document.querySelectorAll(".view-section").forEach((sec) => {
      sec.classList.toggle("active", sec.id === `view-${viewName}`);
    });

    const [title, subtitle] = viewTitles[viewName] || viewTitles.vault;
    document.getElementById("pageTitle").textContent = title;
    document.getElementById("welcomeSubtitle").textContent = subtitle;

    if (sidebar.classList.contains("open")) {
      sidebar.classList.remove("open");
    }

    if (viewName === "shared") loadSharedFiles();
    if (viewName === "audit") loadAuditLedger();
  }

  document.querySelectorAll(".nav-item[data-view]").forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.dataset.view));
  });

  // ==========================================
  // PROFILE & KPI LOADING
  // ==========================================

  async function loadProfile() {
    try {
      const res = await fetch("/api/me");
      if (res.status === 401) {
        window.location.href = "/login.html";
        return;
      }

      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Failed to load profile");

      state.user = data.user;
      const initials = (data.user.name || "TV")
        .split(/\s+/)
        .map((p) => p[0])
        .join("")
        .slice(0, 2)
        .toUpperCase();

      document.getElementById("userAvatar").textContent = initials;
      document.getElementById("userName").textContent = data.user.name;
      const orgDept = [data.user.organization, data.user.department].filter(Boolean).join(" · ");
      document.getElementById("userEmail").textContent = orgDept
        ? `${orgDept} (${data.user.email})`
        : data.user.email;

      document.getElementById("profName").textContent = data.user.name || "—";
      document.getElementById("profEmail").textContent = data.user.email || "—";
      document.getElementById("profOrg").textContent = data.user.organization || "Not specified";
      document.getElementById("profDept").textContent = data.user.department || "Not specified";
      document.getElementById("profRole").textContent = (data.user.role || "user").toUpperCase();
      document.getElementById("profCreated").textContent = formatTime(data.user.created_at);

      const s = data.stats;
      animateNumber(document.getElementById("kpiFiles"), s.totalFiles);
      document.getElementById("kpiStorage").textContent = formatBytes(s.totalBytes);
      animateNumber(document.getElementById("kpiShares"), s.sharedByMe + s.sharedWithMe);
      document.getElementById("kpiSharesSub").textContent =
        `${s.sharedByMe} outgoing · ${s.sharedWithMe} incoming`;

      document.getElementById("kpiAudit").textContent = s.auditValid ? "Intact" : "Alert";
      document.getElementById("kpiAuditSub").textContent = `${s.auditTotalEntries} immutable blocks`;

      document.getElementById("navFilesCount").textContent = s.totalFiles;
      document.getElementById("navSharedCount").textContent = s.sharedWithMe;
      document.getElementById("navAuditCount").textContent = s.auditTotalEntries;

      const pill = document.getElementById("chainStatusPill");
      if (s.auditValid) {
        pill.className = "badge badge-emerald";
        pill.innerHTML = `<span class="live-dot"></span> Ledger Verified`;
      } else {
        pill.className = "badge badge-crimson";
        pill.textContent = "Ledger Integrity Alert";
      }
    } catch (err) {
      toast(err.message, "error");
    }
  }

  // ==========================================
  // DRAG & DROP FILE UPLOAD WITH PROGRESS
  // ==========================================

  const dropzone = document.getElementById("dropzone");
  const fileInput = document.getElementById("fileInput");
  const browseBtn = document.getElementById("browseBtn");
  const uploadBtn = document.getElementById("uploadBtn");
  const selectedFileWrap = document.getElementById("selectedFileWrap");
  const progressWrap = document.getElementById("uploadProgressWrap");
  const progressFill = document.getElementById("uploadProgressFill");
  const progressText = document.getElementById("uploadProgressText");

  function selectFileForUpload(file) {
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      toast("File exceeds the 10 MB vault limit.", "error");
      return;
    }

    state.selectedUploadFile = file;
    uploadBtn.disabled = false;
    selectedFileWrap.innerHTML = `
      <div class="selected-file-pill">
        <span>${escapeHtml(file.name)}</span>
        <span class="mono">(${formatBytes(file.size)})</span>
      </div>
    `;
  }

  browseBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    fileInput.click();
  });

  dropzone.addEventListener("click", (e) => {
    if (e.target === dropzone || e.target.closest(".dropzone-icon")) {
      fileInput.click();
    }
  });

  fileInput.addEventListener("change", () => {
    if (fileInput.files.length) selectFileForUpload(fileInput.files[0]);
  });

  ["dragenter", "dragover"].forEach((evt) => {
    dropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      dropzone.classList.add("drag-over");
    });
  });

  ["dragleave", "drop"].forEach((evt) => {
    dropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      dropzone.classList.remove("drag-over");
    });
  });

  dropzone.addEventListener("drop", (e) => {
    const file = e.dataTransfer?.files?.[0];
    if (file) selectFileForUpload(file);
  });

  uploadBtn.addEventListener("click", () => {
    if (!state.selectedUploadFile) return;

    const formData = new FormData();
    formData.append("file", state.selectedUploadFile);
    formData.append("category", document.getElementById("uploadCategory").value);
    formData.append("sensitivity", document.getElementById("uploadSensitivity").value);
    formData.append("version_label", document.getElementById("uploadVersion").value);
    formData.append("tags", document.getElementById("uploadTags").value.trim());
    formData.append("description", document.getElementById("uploadDescription").value.trim());

    uploadBtn.disabled = true;
    progressWrap.classList.add("visible");
    progressFill.style.width = "0%";
    progressText.textContent = "0% — Uploading & computing SHA-256…";

    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/files");

    xhr.upload.addEventListener("progress", (e) => {
      if (e.lengthComputable) {
        const pct = Math.round((e.loaded / e.total) * 100);
        progressFill.style.width = `${pct}%`;
        progressText.textContent = `${pct}% — Uploading to vault…`;
      }
    });

    xhr.addEventListener("load", async () => {
      try {
        const result = JSON.parse(xhr.responseText || "{}");
        if (xhr.status >= 200 && xhr.status < 300) {
          progressFill.style.width = "100%";
          progressText.textContent = "100% — Sealed in TrustVault";
          toast(result.message || "File uploaded!", "success");

          state.selectedUploadFile = null;
          fileInput.value = "";
          document.getElementById("uploadTags").value = "";
          document.getElementById("uploadDescription").value = "";
          selectedFileWrap.innerHTML = "";
          await Promise.all([loadFiles(), loadProfile()]);
        } else {
          throw new Error(result.message || "Upload failed");
        }
      } catch (err) {
        toast(err.message, "error");
        uploadBtn.disabled = false;
      } finally {
        setTimeout(() => {
          progressWrap.classList.remove("visible");
        }, 1200);
      }
    });

    xhr.addEventListener("error", () => {
      toast("Network error during upload.", "error");
      uploadBtn.disabled = false;
      progressWrap.classList.remove("visible");
    });

    xhr.send(formData);
  });

  // ==========================================
  // MY VAULT FILES LIST
  // ==========================================

  function sensitivityBadgeClass(level) {
    if (level === "Restricted") return "badge-crimson";
    if (level === "Confidential") return "badge-amber";
    if (level === "Internal") return "badge-cyan";
    return "badge-slate";
  }

  function renderTagChips(tagsStr) {
    if (!tagsStr) return "";
    const list = String(tagsStr)
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
    if (!list.length) return "";
    return `<div class="tag-row">${list
      .map((t) => `<span class="tag-chip">#${escapeHtml(t)}</span>`)
      .join("")}</div>`;
  }

  async function loadFiles() {
    const listEl = document.getElementById("fileList");
    const query = document.getElementById("fileSearchInput").value.trim();
    const category = document.getElementById("categoryFilter").value;
    const sensitivity = document.getElementById("sensitivityFilter").value;

    try {
      const params = new URLSearchParams();
      if (query) params.set("q", query);
      if (category && category !== "All") params.set("category", category);
      if (sensitivity && sensitivity !== "All") params.set("sensitivity", sensitivity);
      const qs = params.toString();
      const url = qs ? `/api/files?${qs}` : "/api/files";

      const res = await fetch(url);
      if (res.status === 401) return (window.location.href = "/login.html");

      const files = await res.json();
      if (!res.ok) throw new Error(files.message || "Unable to load files");

      state.files = files;

      if (!files.length) {
        listEl.innerHTML = `
          <div class="empty-state">
            <strong>${query || category !== "All" || sensitivity !== "All" ? "No matching assets found" : "Your vault is empty"}</strong>
            <p>${query || category !== "All" || sensitivity !== "All" ? "Try clearing your search or classification filters." : "Drop a file above to classify it, compute its SHA-256 fingerprint, and store it securely."}</p>
          </div>
        `;
        return;
      }

      listEl.innerHTML = "";
      files.forEach((file, idx) => {
        const row = document.createElement("div");
        row.className = "file-row";
        row.style.animationDelay = `${Math.min(idx * 0.04, 0.35)}s`;

        const shortHash = file.sha256 ? `${file.sha256.slice(0, 10)}…` : "legacy";
        const cat = file.category || "General";
        const sens = file.sensitivity || "Standard";
        const ver = file.version_label || "v1.0";
        const shareBadge =
          file.share_count > 0
            ? `<span class="badge badge-cyan">${file.share_count} shared</span>`
            : "";

        row.innerHTML = `
          <div class="file-main">
            <div class="file-type-badge">${escapeHtml(getFileExtension(file.original_name))}</div>
            <div class="file-info">
              <div class="file-name" title="${escapeHtml(file.original_name)}">${escapeHtml(file.original_name)}</div>
              ${file.description ? `<div class="file-desc">${escapeHtml(file.description)}</div>` : ""}
              ${renderTagChips(file.tags)}
              <div class="file-meta">
                <span class="badge badge-slate">${escapeHtml(cat)}</span>
                <span class="badge ${sensitivityBadgeClass(sens)}">${escapeHtml(sens)}</span>
                <span class="badge badge-emerald">${escapeHtml(ver)}</span>
                <span>${formatBytes(file.size)}</span>
                <span>•</span>
                <span>${formatTime(file.uploaded_at)}</span>
                ${
                  file.sha256
                    ? `<button type="button" class="hash-pill" title="Copy full SHA-256 digest" data-copy-hash="${escapeHtml(file.sha256)}">SHA-256: ${shortHash}</button>`
                    : ""
                }
                ${shareBadge}
              </div>
            </div>
          </div>
          <div class="file-actions">
            <button type="button" class="btn btn-secondary btn-sm" data-action="preview">Preview</button>
            <button type="button" class="btn btn-secondary btn-sm" data-action="edit">Edit Info</button>
            <button type="button" class="btn btn-secondary btn-sm" data-action="share">Share</button>
            <button type="button" class="btn btn-primary btn-sm" data-action="download">Download</button>
            <button type="button" class="btn btn-danger btn-sm" data-action="delete">Delete</button>
          </div>
        `;

        const hashBtn = row.querySelector("[data-copy-hash]");
        if (hashBtn) {
          hashBtn.addEventListener("click", async () => {
            try {
              await navigator.clipboard.writeText(hashBtn.dataset.copyHash);
              toast("Full SHA-256 digest copied to clipboard.", "success");
            } catch {
              toast(`SHA-256: ${hashBtn.dataset.copyHash}`, "info");
            }
          });
        }

        row.querySelector('[data-action="preview"]').addEventListener("click", () => {
          openPreview({
            id: file.id,
            name: file.original_name,
            mime: file.mime_type,
            sha256: file.sha256,
            viewUrl: `/api/files/${encodeURIComponent(file.id)}/view`,
            downloadUrl: `/api/files/${encodeURIComponent(file.id)}/download`,
            canDownload: true,
            subtitle: `Owner Asset · ${formatBytes(file.size)}`,
          });
        });

        row.querySelector('[data-action="edit"]').addEventListener("click", () => {
          openEditMetaModal(file);
        });

        row.querySelector('[data-action="share"]').addEventListener("click", () => {
          openShareModal(file);
        });

        row.querySelector('[data-action="download"]').addEventListener("click", () => {
          window.location.href = `/api/files/${encodeURIComponent(file.id)}/download`;
        });

        row.querySelector('[data-action="delete"]').addEventListener("click", () => {
          deleteFile(file);
        });

        listEl.appendChild(row);
      });
    } catch (err) {
      listEl.innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
    }
  }

  let searchTimer;
  document.getElementById("fileSearchInput").addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => loadFiles(), 220);
  });

  document.getElementById("categoryFilter").addEventListener("change", () => loadFiles());
  document.getElementById("sensitivityFilter").addEventListener("change", () => loadFiles());

  document.getElementById("refreshFilesBtn").addEventListener("click", () => {
    loadFiles();
    loadProfile();
  });

  async function deleteFile(file) {
    const ok = await confirmAction(
      "Delete Protected Asset",
      `Permanently remove "${file.original_name}" and revoke all active shares? Audit ledger history will remain preserved.`
    );
    if (!ok) return;

    try {
      const res = await fetch(`/api/files/${encodeURIComponent(file.id)}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Delete failed");

      toast("File permanently deleted from vault.", "success");
      await Promise.all([loadFiles(), loadProfile()]);
    } catch (err) {
      toast(err.message, "error");
    }
  }

  // ==========================================
  // EDIT ASSET METADATA MODAL
  // ==========================================

  function openEditMetaModal(file) {
    state.activeEditFile = file;
    document.getElementById("editMetaFileLabel").textContent =
      `Update classification & searchable fields for "${file.original_name}"`;
    document.getElementById("editCategory").value = file.category || "General";
    document.getElementById("editSensitivity").value = file.sensitivity || "Standard";
    document.getElementById("editVersion").value = file.version_label || "v1.0";
    document.getElementById("editTags").value = file.tags || "";
    document.getElementById("editDescription").value = file.description || "";
    openModal("editMetaModal");
  }

  document.getElementById("editMetaForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.activeEditFile) return;

    const btn = document.getElementById("editMetaSubmitBtn");
    btn.disabled = true;
    btn.textContent = "Saving…";

    try {
      const res = await fetch(
        `/api/files/${encodeURIComponent(state.activeEditFile.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            category: document.getElementById("editCategory").value,
            sensitivity: document.getElementById("editSensitivity").value,
            version_label: document.getElementById("editVersion").value,
            tags: document.getElementById("editTags").value.trim(),
            description: document.getElementById("editDescription").value.trim(),
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Update failed");

      toast("Asset classification updated.", "success");
      closeModal("editMetaModal");
      await Promise.all([loadFiles(), loadProfile()]);
    } catch (err) {
      toast(err.message, "error");
    } finally {
      btn.disabled = false;
      btn.textContent = "Save Classification";
    }
  });

  // ==========================================
  // SHARE GOVERNANCE MODAL
  // ==========================================

  async function openShareModal(file) {
    state.activeShareFile = file;
    document.getElementById("shareFileLabel").textContent =
      `Managing access permissions for "${file.original_name}"`;
    document.getElementById("shareEmail").value = "";
    document.getElementById("shareExpiry").value = "";
    document.getElementById("shareNote").value = "";
    openModal("shareModal");
    await loadFileShares(file.id);
  }

  async function loadFileShares(fileId) {
    const container = document.getElementById("activeSharesList");
    container.innerHTML = `<p style="font-size: 0.85rem; color: var(--text-muted);">Loading recipients…</p>`;

    try {
      const res = await fetch(`/api/files/${encodeURIComponent(fileId)}/shares`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Unable to load shares");

      if (!data.shares.length) {
        container.innerHTML = `<p style="font-size: 0.85rem; color: var(--text-muted);">Not shared with anyone yet.</p>`;
        return;
      }

      container.innerHTML = "";
      data.shares.forEach((share) => {
        const item = document.createElement("div");
        item.className = "share-item";
        const isFull = share.permission === "view_download";
        const expiryInfo = share.expires_at
          ? ` · Expires ${formatTime(share.expires_at)}`
          : " · No expiry";

        item.innerHTML = `
          <div style="min-width: 0;">
            <strong style="display: block; font-size: 0.88rem;">${escapeHtml(share.shared_with_email)}</strong>
            ${share.note ? `<div style="font-size: 0.78rem; color: var(--text-secondary); margin: 2px 0;">“${escapeHtml(share.note)}”</div>` : ""}
            <span style="font-size: 0.76rem; color: var(--text-muted);">
              ${share.recipient_name ? escapeHtml(share.recipient_name) + " · " : ""}Shared ${formatTime(share.created_at)}${escapeHtml(expiryInfo)}
            </span>
          </div>
          <div style="display: flex; align-items: center; gap: 6px;">
            <button type="button" class="btn btn-secondary btn-sm" data-action="toggle">
              ${isFull ? "View & Download" : "View Only"}
            </button>
            <button type="button" class="btn btn-danger btn-sm" data-action="revoke">Revoke</button>
          </div>
        `;

        item.querySelector('[data-action="toggle"]').addEventListener("click", async () => {
          const nextPerm = isFull ? "view" : "view_download";
          try {
            const patchRes = await fetch(
              `/api/files/${encodeURIComponent(fileId)}/share/${encodeURIComponent(share.share_id)}`,
              {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ permission: nextPerm }),
              }
            );
            const patchData = await patchRes.json();
            if (!patchRes.ok) throw new Error(patchData.message || "Update failed");
            toast("Share permission updated.", "success");
            await Promise.all([loadFileShares(fileId), loadFiles(), loadProfile()]);
          } catch (err) {
            toast(err.message, "error");
          }
        });

        item.querySelector('[data-action="revoke"]').addEventListener("click", async () => {
          try {
            const delRes = await fetch(
              `/api/files/${encodeURIComponent(fileId)}/share/${encodeURIComponent(share.share_id)}`,
              { method: "DELETE" }
            );
            const delData = await delRes.json();
            if (!delRes.ok) throw new Error(delData.message || "Revoke failed");
            toast("Access revoked.", "success");
            await Promise.all([loadFileShares(fileId), loadFiles(), loadProfile()]);
          } catch (err) {
            toast(err.message, "error");
          }
        });

        container.appendChild(item);
      });
    } catch (err) {
      container.innerHTML = `<p style="font-size: 0.85rem; color: #fda4af;">${escapeHtml(err.message)}</p>`;
    }
  }

  document.getElementById("shareForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.activeShareFile) return;

    const email = document.getElementById("shareEmail").value.trim();
    const permission = document.getElementById("sharePermission").value;
    const expiresInDays = document.getElementById("shareExpiry").value;
    const note = document.getElementById("shareNote").value.trim();
    const btn = document.getElementById("shareSubmitBtn");

    btn.disabled = true;
    btn.textContent = "Granting Access…";

    try {
      const res = await fetch(
        `/api/files/${encodeURIComponent(state.activeShareFile.id)}/share`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, permission, expiresInDays, note }),
        }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Could not share file");

      toast(data.message || "Access granted!", "success");
      document.getElementById("shareEmail").value = "";
      document.getElementById("shareExpiry").value = "";
      document.getElementById("shareNote").value = "";
      await Promise.all([
        loadFileShares(state.activeShareFile.id),
        loadFiles(),
        loadProfile(),
      ]);
    } catch (err) {
      toast(err.message, "error");
    } finally {
      btn.disabled = false;
      btn.textContent = "Grant Access";
    }
  });

  // ==========================================
  // SHARED WITH ME VIEW
  // ==========================================

  async function loadSharedFiles() {
    const listEl = document.getElementById("sharedList");
    try {
      const res = await fetch("/api/shared-files");
      if (res.status === 401) return (window.location.href = "/login.html");

      const files = await res.json();
      if (!res.ok) throw new Error(files.message || "Unable to load shared files");

      state.sharedFiles = files;

      if (!files.length) {
        listEl.innerHTML = `
          <div class="empty-state">
            <strong>No incoming shares yet</strong>
            <p>When another TrustVault member shares a protected asset with you, it will appear here.</p>
          </div>
        `;
        return;
      }

      listEl.innerHTML = "";
      files.forEach((file, idx) => {
        const canDownload = file.permission === "view_download";
        const isExpired = Boolean(file.is_expired);
        const cat = file.category || "General";
        const sens = file.sensitivity || "Standard";
        const ver = file.version_label || "v1.0";
        const senderLabel = [
          file.shared_by_name || file.shared_by_email,
          file.shared_by_org ? `(${file.shared_by_org})` : "",
        ]
          .filter(Boolean)
          .join(" ");

        const row = document.createElement("div");
        row.className = "file-row";
        row.style.animationDelay = `${Math.min(idx * 0.04, 0.35)}s`;

        row.innerHTML = `
          <div class="file-main">
            <div class="file-type-badge">${escapeHtml(getFileExtension(file.original_name))}</div>
            <div class="file-info">
              <div class="file-name">${escapeHtml(file.original_name)}</div>
              ${file.description ? `<div class="file-desc">${escapeHtml(file.description)}</div>` : ""}
              ${renderTagChips(file.tags)}
              ${file.note ? `<div class="file-desc" style="color: #67e8f9;">Note from sender: “${escapeHtml(file.note)}”</div>` : ""}
              <div class="file-meta">
                <span>From: ${escapeHtml(senderLabel)}</span>
                <span>•</span>
                <span class="badge badge-slate">${escapeHtml(cat)}</span>
                <span class="badge ${sensitivityBadgeClass(sens)}">${escapeHtml(sens)}</span>
                <span class="badge badge-emerald">${escapeHtml(ver)}</span>
                <span>${formatBytes(file.size)}</span>
                <span>•</span>
                ${
                  isExpired
                    ? `<span class="badge badge-crimson">Share Expired</span>`
                    : `<span class="badge ${canDownload ? "badge-emerald" : "badge-amber"}">
                         ${canDownload ? "View & Download" : "View Only"}
                       </span>`
                }
                ${
                  file.expires_at && !isExpired
                    ? `<span>•</span><span>Expires ${formatTime(file.expires_at)}</span>`
                    : ""
                }
              </div>
            </div>
          </div>
          <div class="file-actions">
            ${
              isExpired
                ? `<span class="badge badge-crimson">Access Expired</span>`
                : `<button type="button" class="btn btn-secondary btn-sm" data-action="preview">Preview</button>
                   ${
                     canDownload
                       ? `<button type="button" class="btn btn-primary btn-sm" data-action="download">Download</button>`
                       : `<span class="badge badge-slate">Download Restricted</span>`
                   }`
            }
          </div>
        `;

        const previewBtn = row.querySelector('[data-action="preview"]');
        if (previewBtn) {
          previewBtn.addEventListener("click", () => {
            openPreview({
              id: file.file_id,
              name: file.original_name,
              mime: file.mime_type,
              sha256: file.sha256,
              viewUrl: `/api/shared-files/${encodeURIComponent(file.file_id)}/view`,
              downloadUrl: `/api/shared-files/${encodeURIComponent(file.file_id)}/download`,
              canDownload,
              subtitle: `Shared by ${file.shared_by_email} · ${canDownload ? "View & Download" : "View-Only Guard"}`,
            });
          });
        }

        const dlBtn = row.querySelector('[data-action="download"]');
        if (dlBtn) {
          dlBtn.addEventListener("click", () => {
            window.location.href = `/api/shared-files/${encodeURIComponent(file.file_id)}/download`;
          });
        }

        listEl.appendChild(row);
      });
    } catch (err) {
      listEl.innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
    }
  }

  document.getElementById("refreshSharedBtn").addEventListener("click", () => {
    loadSharedFiles();
    loadProfile();
  });

  // ==========================================
  // SECURE FILE PREVIEW MODAL
  // ==========================================

  async function openPreview({ name, mime, sha256, viewUrl, downloadUrl, canDownload, subtitle }) {
    document.getElementById("previewModalTitle").textContent = name;
    document.getElementById("previewSubtitle").textContent = subtitle;
    document.getElementById("previewHashBadge").textContent = sha256
      ? `SHA-256: ${sha256.slice(0, 16)}…`
      : "SHA-256: —";

    const actions = document.getElementById("previewActions");
    actions.innerHTML = canDownload
      ? `<a href="${downloadUrl}" class="btn btn-primary btn-sm">Download Original</a>`
      : `<span class="badge badge-amber">View-Only Mode · Download Disabled</span>`;

    const stage = document.getElementById("previewStage");
    stage.innerHTML = `<p style="color: var(--text-secondary);">Loading preview…</p>`;
    openModal("previewModal");

    const mimeLower = String(mime || "").toLowerCase();
    const ext = getFileExtension(name).toLowerCase();

    if (mimeLower.startsWith("image/")) {
      stage.innerHTML = `<img src="${viewUrl}" alt="${escapeHtml(name)}" />`;
    } else if (mimeLower === "application/pdf" || ext === "pdf") {
      stage.innerHTML = `<iframe src="${viewUrl}" title="${escapeHtml(name)}"></iframe>`;
    } else if (mimeLower.startsWith("video/")) {
      stage.innerHTML = `<video src="${viewUrl}" controls ${canDownload ? "" : 'controlsList="nodownload"'} style="max-width:100%; max-height:60vh;"></video>`;
    } else if (mimeLower.startsWith("audio/")) {
      stage.innerHTML = `<audio src="${viewUrl}" controls ${canDownload ? "" : 'controlsList="nodownload"'}></audio>`;
    } else if (
      mimeLower.startsWith("text/") ||
      ["json", "md", "js", "ts", "css", "html", "csv", "xml", "yml", "yaml", "txt", "log"].includes(ext)
    ) {
      try {
        const res = await fetch(viewUrl);
        if (!res.ok) throw new Error("Could not load preview");
        const text = await res.text();
        const pre = document.createElement("pre");
        pre.textContent = text.slice(0, 80000);
        stage.innerHTML = "";
        stage.appendChild(pre);
      } catch (err) {
        stage.innerHTML = `<p style="color:#fda4af;">${escapeHtml(err.message)}</p>`;
      }
    } else {
      stage.innerHTML = `
        <div style="text-align:center; padding: 24px;">
          <p style="color: var(--text-primary); font-weight: 600; margin-bottom: 6px;">Inline preview unavailable for this file format</p>
          <p style="color: var(--text-secondary); font-size: 0.86rem;">
            ${canDownload ? "Use Download Original below to open it locally." : "This file is shared as View-Only and cannot be downloaded."}
          </p>
        </div>
      `;
    }
  }

  // ==========================================
  // TAMPER-EVIDENT AUDIT LEDGER
  // ==========================================

  function actionBadgeClass(action) {
    if (action.includes("DELETE") || action.includes("FAILED") || action.includes("DENIED") || action.includes("REVOKED")) {
      return "badge-crimson";
    }
    if (action.includes("SHARE")) return "badge-cyan";
    if (action.includes("UPLOAD") || action.includes("SUCCESS") || action.includes("REGISTERED")) {
      return "badge-emerald";
    }
    return "badge-slate";
  }

  async function loadAuditLedger() {
    const timeline = document.getElementById("auditTimeline");
    try {
      const res = await fetch("/api/audit");
      if (res.status === 401) return (window.location.href = "/login.html");

      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Unable to load audit ledger");

      state.auditEntries = data.entries || [];
      renderVerificationBanner(data.verification);

      if (!state.auditEntries.length) {
        timeline.innerHTML = `<div class="empty-state">No audit events recorded yet.</div>`;
        return;
      }

      timeline.innerHTML = "";
      state.auditEntries.forEach((entry, idx) => {
        const el = document.createElement("div");
        el.className = "audit-entry";
        el.style.animationDelay = `${Math.min(idx * 0.03, 0.3)}s`;
        el.innerHTML = `
          <div>
            <div class="audit-top">
              <span class="badge ${actionBadgeClass(entry.action)}">${escapeHtml(entry.action)}</span>
              <strong style="font-size: 0.86rem;">${escapeHtml(entry.user_email)}</strong>
              <span style="font-size: 0.78rem; color: var(--text-muted);">${formatTime(entry.time)}</span>
            </div>
            <div class="audit-details">${escapeHtml(entry.details || "Security event recorded")}</div>
            <div class="audit-hashes">
              <span>prev: ${escapeHtml(entry.previous_hash.slice(0, 12))}…</span>
              <span>hash: ${escapeHtml(entry.entry_hash.slice(0, 12))}…</span>
            </div>
          </div>
          <div class="mono" style="font-size: 0.76rem; color: var(--text-muted);">#${entry.id}</div>
        `;
        timeline.appendChild(el);
      });
    } catch (err) {
      timeline.innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
    }
  }

  function renderVerificationBanner(v) {
    if (!v) return;
    const banner = document.getElementById("chainBanner");
    const title = document.getElementById("chainBannerTitle");
    const desc = document.getElementById("chainBannerDesc");
    const headHash = document.getElementById("chainHeadHash");

    banner.classList.toggle("broken", !v.valid);
    if (v.valid) {
      title.textContent = `Cryptographic Chain Validated (${v.verifiedEntries}/${v.totalEntries} blocks)`;
      desc.textContent = "Every audit block's SHA-256 digest matches its predecessor back to the genesis hash.";
      headHash.className = "badge badge-emerald mono";
    } else {
      title.textContent = `Chain Tampering Detected at Block #${v.brokenAtId}`;
      desc.textContent = v.reason || "Hash mismatch detected.";
      headHash.className = "badge badge-crimson mono";
    }
    headHash.textContent = `HEAD: ${v.latestHash.slice(0, 14)}…`;
  }

  document.getElementById("verifyChainBtn").addEventListener("click", async () => {
    const btn = document.getElementById("verifyChainBtn");
    btn.disabled = true;
    btn.textContent = "Verifying Chain…";

    try {
      const res = await fetch("/api/audit/verify");
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Verification failed");

      // Animated wave down audit entries
      const rows = Array.from(document.querySelectorAll(".audit-entry"));
      rows.slice(0, 14).forEach((row, idx) => {
        setTimeout(() => {
          row.classList.add("verifying");
          setTimeout(() => row.classList.remove("verifying"), 380);
        }, idx * 55);
      });

      renderVerificationBanner(data.verification);
      toast(
        data.verification.valid
          ? `Verified ${data.verification.totalEntries} immutable audit blocks!`
          : "Audit integrity warning detected!",
        data.verification.valid ? "success" : "error"
      );
    } catch (err) {
      toast(err.message, "error");
    } finally {
      btn.disabled = false;
      btn.textContent = "Verify Hash Chain Integrity";
    }
  });

  // ==========================================
  // LOGOUT
  // ==========================================

  document.getElementById("logoutBtn").addEventListener("click", async () => {
    try {
      await fetch("/api/logout", {
        method: "POST",
        headers: { Accept: "application/json" },
      });
    } finally {
      window.location.href = "/login.html";
    }
  });

  // ==========================================
  // INITIALIZE DASHBOARD
  // ==========================================

  Promise.all([loadProfile(), loadFiles()]);
})();
