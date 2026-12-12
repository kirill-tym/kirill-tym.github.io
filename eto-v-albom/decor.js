"use strict";

// Apply the device's preference before the editor or a QR card is painted.
// It is independent of the document, the print renderer and album backups.
(() => {
  const key = (document.documentElement.dataset.edition === "public" ? "eto-v-albom-public" : "eto-v-albom") + ":decor";
  const sheet = document.getElementById("decor-styles");
  const theme = document.querySelector('meta[name="theme-color"]');
  const decoratedColor = theme.content;
  let enabled = true;
  let control;
  let status;
  let temporary = false;

  function apply(value) {
    enabled = value;
    document.documentElement.dataset.decor = enabled ? "on" : "off";
    sheet.media = enabled ? "screen" : "not all";
    theme.content = document.documentElement.dataset.night === "yes" ? "#211e1c" : enabled ? decoratedColor : "#fcfbf8";
    if (control) control.checked = enabled;
    if (status) status.textContent = temporary
      ? "Браузер не сохранил выбор. Он действует до перезагрузки страницы."
      : "";
  }

  function restore() {
    let value = true;
    try { value = localStorage.getItem(key) !== "off"; } catch {}
    apply(value);
  }

  restore();
  document.addEventListener("DOMContentLoaded", () => {
    control = document.getElementById("show-decor");
    if (!control) return;
    status = document.getElementById("decor-status");
    control.checked = enabled;
    control.addEventListener("change", () => {
      const next = control.checked;
      try {
        if (next) localStorage.removeItem(key);
        else localStorage.setItem(key, "off");
        temporary = false;
      } catch {
        temporary = true;
      }
      apply(next);
    });
  });
  window.addEventListener("storage", event => {
    if (event.key !== key && event.key !== null) return;
    temporary = false;
    restore();
  });
  window.addEventListener("pageshow", event => {
    if (event.persisted && !temporary) restore();
    else if (control) control.checked = enabled;
  });
})();
