(function () {
  const authCard = document.getElementById("authCard");
  const alertBox = document.getElementById("authAlert");
  const submitBtn = document.getElementById("submitBtn");

  function showAlert(message, type = "error") {
    alertBox.textContent = message;
    alertBox.className = `alert-banner visible ${
      type === "success" ? "alert-success" : "alert-error"
    }`;
    if (type === "error" && authCard) {
      authCard.classList.remove("shake");
      void authCard.offsetWidth; // trigger reflow for repeat shake
      authCard.classList.add("shake");
    }
  }

  function setLoading(isLoading, defaultLabel) {
    if (!submitBtn) return;
    submitBtn.disabled = isLoading;
    submitBtn.innerHTML = isLoading
      ? `<span class="spinner"></span><span>Authenticating…</span>`
      : `<span class="btn-label">${defaultLabel}</span>`;
  }

  // Toggle password visibility
  document.querySelectorAll("[data-toggle-target]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = document.getElementById(btn.dataset.toggleTarget);
      if (!target) return;
      target.type = target.type === "password" ? "text" : "password";
    });
  });

  // Live password strength meter on register page
  const passwordInput = document.getElementById("password");
  const strengthMeter = document.getElementById("strengthMeter");
  const strengthLabel = document.getElementById("strengthLabel");

  if (passwordInput && strengthMeter && strengthLabel) {
    const bars = strengthMeter.querySelectorAll(".strength-bar");

    passwordInput.addEventListener("input", () => {
      const val = passwordInput.value;
      let score = 0;
      if (val.length >= 8) score++;
      if (/[A-Z]/.test(val) && /[a-z]/.test(val)) score++;
      if (/\d/.test(val)) score++;
      if (/[^A-Za-z0-9]/.test(val)) score++;

      const states = ["", "active-weak", "active-fair", "active-good", "active-strong"];
      const labels = [
        "Use 8+ characters with numbers & symbols",
        "Weak — add uppercase, numbers, or symbols",
        "Fair — getting stronger",
        "Good — solid vault passphrase",
        "Strong — cryptographic grade passphrase",
      ];

      bars.forEach((bar, idx) => {
        bar.className = "strength-bar";
        if (val.length > 0 && idx < score) {
          bar.classList.add(states[score]);
        }
      });

      strengthLabel.textContent = val.length === 0 ? labels[0] : labels[score];
    });
  }

  // Show banner when redirected after registration
  const params = new URLSearchParams(window.location.search);
  if (params.get("registered") === "1" && alertBox) {
    showAlert("Account created! Sign in with your new credentials.", "success");
  }

  // Login form submission
  const loginForm = document.getElementById("loginForm");
  if (loginForm) {
    loginForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const email = loginForm.email.value.trim();
      const password = loginForm.password.value;

      if (!email || !password) {
        return showAlert("Please enter both email and password.");
      }

      setLoading(true, "Sign In to TrustVault");

      try {
        const res = await fetch("/api/login", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({ email, password }),
        });

        const data = await res.json();
        if (!res.ok) {
          showAlert(data.message || "Unable to sign in");
          setLoading(false, "Sign In to TrustVault");
          return;
        }

        showAlert("Vault unlocked! Redirecting…", "success");
        setTimeout(() => {
          window.location.href = data.redirect || "/dashboard.html";
        }, 350);
      } catch (err) {
        showAlert("Network error. Please try again.");
        setLoading(false, "Sign In to TrustVault");
      }
    });
  }

  // Register form submission
  const registerForm = document.getElementById("registerForm");
  if (registerForm) {
    registerForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = registerForm.name.value.trim();
      const organization = registerForm.organization ? registerForm.organization.value.trim() : "";
      const department = registerForm.department ? registerForm.department.value.trim() : "";
      const email = registerForm.email.value.trim();
      const password = registerForm.password.value;

      if (!name || !email || !password) {
        return showAlert("All fields are required.");
      }

      if (password.length < 8) {
        return showAlert("Password must contain at least 8 characters.");
      }

      setLoading(true, "Initialize Vault Account");

      try {
        const res = await fetch("/api/register", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({ name, organization, department, email, password }),
        });

        const data = await res.json();
        if (!res.ok) {
          showAlert(data.message || "Registration failed");
          setLoading(false, "Initialize Vault Account");
          return;
        }

        showAlert("Vault initialized! Redirecting to sign in…", "success");
        setTimeout(() => {
          window.location.href = "/login.html?registered=1";
        }, 650);
      } catch (err) {
        showAlert("Network error. Please try again.");
        setLoading(false, "Initialize Vault Account");
      }
    });
  }
})();
