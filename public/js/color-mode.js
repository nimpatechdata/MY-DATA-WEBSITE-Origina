// Light / dark mode. Loaded synchronously in <head> so the saved mode applies before first paint.
// Light is the default. The Sun / Moon toggle in the header is added by nav-drawer.js.
(function () {
  const KEY = "nimpatech-mode";
  const saved = (() => {
    try { return localStorage.getItem(KEY); } catch (_) { return null; }
  })();
  const mode = saved === "dark" ? "dark" : "light";
  document.documentElement.dataset.mode = mode;
  document.documentElement.style.colorScheme = mode;

  window.NimpatechColorMode = {
    get() { return document.documentElement.dataset.mode === "dark" ? "dark" : "light"; },
    set(next) {
      const value = next === "dark" ? "dark" : "light";
      document.documentElement.dataset.mode = value;
      document.documentElement.style.colorScheme = value;
      try { localStorage.setItem(KEY, value); } catch (_) {}
      window.dispatchEvent(new CustomEvent("nimpatech:mode-change", { detail: { mode: value } }));
    },
    toggle() { this.set(this.get() === "dark" ? "light" : "dark"); }
  };
})();
