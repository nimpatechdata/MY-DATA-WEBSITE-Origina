// Forgot-password and reset-password pages.
(function () {
  const forgotForm = document.getElementById("forgot-form");
  const resetForm = document.getElementById("reset-form");

  async function post(url, body) {
    const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Something went wrong. Please try again.");
    return data;
  }

  if (forgotForm) {
    forgotForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const message = document.getElementById("forgot-message");
      const button = forgotForm.querySelector("button[type=submit]");
      button.disabled = true;
      message.textContent = "Sending…";
      try {
        const data = await post("/api/customers/forgot-password", { email: forgotForm.elements.email.value });
        message.textContent = data.message;
        message.classList.add("is-success");
      } catch (error) {
        message.textContent = error.message;
        message.classList.remove("is-success");
      } finally {
        button.disabled = false;
      }
    });
  }

  if (resetForm) {
    const invalid = () => { document.getElementById("reset-invalid").hidden = false; };
    const showResetForm = (accessToken) => {
      resetForm.hidden = false;
      resetForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        const message = document.getElementById("reset-message");
        const password = resetForm.elements.password.value;
        if (password !== resetForm.elements.confirm.value) {
          message.textContent = "The two passwords do not match.";
          return;
        }
        const button = resetForm.querySelector("button[type=submit]");
        button.disabled = true;
        message.textContent = "Updating…";
        try {
          const data = await post("/api/customers/reset-password", { accessToken, password });
          message.textContent = `${data.message} Redirecting to sign in…`;
          message.classList.add("is-success");
          resetForm.hidden = true;
          window.history.replaceState(null, "", "/reset-password");
          setTimeout(() => { window.location.href = "/account.html"; }, 1800);
        } catch (error) {
          message.textContent = error.message;
          button.disabled = false;
        }
      });
    };

    const query = new URLSearchParams(window.location.search);
    const tokenHash = query.get("token_hash");
    if (tokenHash) {
      // Emailed link: the server checks the token, then the form appears.
      window.history.replaceState(null, "", "/reset-password");
      post("/api/customers/verify-recovery", { tokenHash })
        .then((data) => showResetForm(data.accessToken))
        .catch(invalid);
    } else {
      // Older links put the token in the URL fragment.
      const params = new URLSearchParams(window.location.hash.replace(/^#/, ""));
      const accessToken = params.get("access_token");
      if (accessToken && params.get("type") === "recovery") showResetForm(accessToken);
      else invalid();
    }
  }
})();
