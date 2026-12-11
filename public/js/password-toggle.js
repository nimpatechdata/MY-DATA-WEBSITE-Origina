// Adds a show/hide eye button to every password field inside the given root (default: the page).
// Call window.NimpatechPasswordToggle.enhance(element) for forms added after page load.
(function () {
  const EYE = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="2"/></svg>';
  const EYE_OFF = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M17.94 17.94A10.94 10.94 0 0 1 12 19C5 19 1 12 1 12a18.5 18.5 0 0 1 5.06-5.94M9.9 4.24A10.9 10.9 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19M1 1l22 22" fill="none" stroke="currentColor" stroke-width="2"/></svg>';

  function enhanceInput(input) {
    if (input.dataset.pwToggle === "on" || input.type !== "password") return;
    input.dataset.pwToggle = "on";

    const wrap = document.createElement("span");
    wrap.className = "pw-wrap";
    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);

    const button = document.createElement("button");
    button.type = "button";
    button.className = "pw-toggle";
    button.setAttribute("aria-label", "Show password");
    button.setAttribute("aria-pressed", "false");
    button.innerHTML = EYE;
    button.addEventListener("click", () => {
      const showing = input.type === "text";
      input.type = showing ? "password" : "text";
      button.setAttribute("aria-pressed", String(!showing));
      button.setAttribute("aria-label", showing ? "Show password" : "Hide password");
      button.innerHTML = showing ? EYE : EYE_OFF;
      input.focus({ preventScroll: true });
    });
    wrap.appendChild(button);
  }

  function enhance(root = document) {
    root.querySelectorAll('input[type="password"]').forEach(enhanceInput);
  }

  window.NimpatechPasswordToggle = { enhance };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => enhance());
  else enhance();
})();
