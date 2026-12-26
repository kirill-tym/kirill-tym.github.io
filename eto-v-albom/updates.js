"use strict";

const AlbumRelease = (() => {
  function mountInstallHint() {
    const standalone = navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;
    if (!Album.isAppleMobile() || standalone) return;

    const hint = document.getElementById("install-strip");
    const key = (document.documentElement.dataset.edition === "public" ? "eto-v-albom-public" : "eto-v-albom") + ":install-hint-dismissed";
    try {
      if (localStorage.getItem(key) === "1") return;
    } catch {
      // Keep the hint dismissible even when persistent storage is unavailable.
    }
    document.getElementById("dismiss-install").addEventListener("click", () => {
      hint.hidden = true;
      try { localStorage.setItem(key, "1"); } catch {}
    });
    hint.hidden = false;
  }

  function mount({ canReload, blocked, notice }) {
    const byId = id => document.getElementById(id);
    const version = document.querySelector('meta[name="album-version"]').content;
    const checkButton = byId("check-update");
    const applyButton = byId("apply-update");
    const strip = byId("update-strip");
    const status = byId("release-status");
    const onWeb = location.protocol === "https:";

    byId("release-version").textContent = "Версия " + version;
    if (onWeb) mountInstallHint();
    if (!(onWeb || (location.protocol === "http:" && window.isSecureContext)) || !("serviceWorker" in navigator)) {
      status.textContent = "Автообновления доступны в версии по HTTPS.";
      return;
    }
    const worker = navigator.serviceWorker;

    let registration = null;
    let knownController = worker.controller;
    let waiting = null;
    let activationRequested = null;
    let reloadNeeded = false;
    let reloadStarted = false;
    let mayAutoApply = true;
    let manualApply = false;
    let checking = false;
    let checkedAt = 0;

    function pending() {
      return reloadNeeded || Boolean(waiting && worker.controller);
    }

    function refreshUI() {
      strip.hidden = !pending();
      checkButton.disabled = !registration || checking;
      checkButton.textContent = pending() ? "Установить обновление" : "Проверить обновления";
      if (pending()) status.textContent = "Новая версия готова к установке.";
    }

    function applyIfReady() {
      refreshUI();
      if (!pending() || reloadStarted || document.hidden || !(mayAutoApply || manualApply)) return;
      if (!canReload()) {
        if (manualApply) {
          manualApply = false;
          status.textContent = blocked?.() || "Заверши запись или сохранение, затем обнови приложение.";
          notice?.(status.textContent);
        }
        return;
      }
      if (reloadNeeded) {
        reloadStarted = true;
        location.reload();
      } else if (waiting !== activationRequested) {
        activationRequested = waiting;
        waiting.postMessage("ACTIVATE_ALBUM_UPDATE");
      }
    }

    function trackWaiting() {
      waiting = registration?.waiting || null;
      applyIfReady();
    }

    async function check(showResult = false) {
      if (!registration || checking || navigator.onLine === false) {
        if (showResult && navigator.onLine === false) status.textContent = "Подключись к интернету для проверки.";
        return;
      }
      if (!showResult && Date.now() - checkedAt < 5000) return;
      checkedAt = Date.now();
      checking = true;
      if (showResult) status.textContent = "Проверяем обновления…";
      refreshUI();
      try {
        await registration.update();
        trackWaiting();
        if (showResult && !pending()) {
          status.textContent = registration.installing ? "Скачиваем новую версию…" : "Версия актуальна.";
        }
      } catch {
        if (showResult) status.textContent = "Проверка сейчас недоступна. Попробуй при следующем открытии.";
      } finally {
        checking = false;
        refreshUI();
      }
    }

    function requestApply() {
      const files = byId("files-dialog");
      if (files.open) files.close();
      manualApply = true;
      applyIfReady();
    }

    function watchInstalling() {
      const installing = registration.installing;
      if (!installing) return;
      installing.addEventListener("statechange", () => {
        if (installing.state === "installed") {
          // The registration's waiting slot can change after this event.
          setTimeout(trackWaiting, 0);
        }
        if (installing.state === "redundant") {
          setTimeout(trackWaiting, 0);
          if (!pending()) status.textContent = "Обновление проверится снова при следующем открытии.";
        }
      });
    }

    function keepEditing() {
      mayAutoApply = false;
    }

    for (const event of ["pointerdown", "keydown", "input"]) document.addEventListener(event, keepEditing, { passive: true });
    applyButton.addEventListener("click", requestApply);
    checkButton.addEventListener("click", () => {
      if (pending()) requestApply();
      else check(true);
    });
    worker.addEventListener("controllerchange", () => {
      const current = worker.controller;
      if (knownController && current && knownController !== current) reloadNeeded = true;
      knownController = current;
      trackWaiting();
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) return;
      mayAutoApply = true;
      trackWaiting();
      check();
    });
    window.addEventListener("online", () => check());
    window.addEventListener("pageshow", event => {
      if (event.persisted) {
        mayAutoApply = true;
        trackWaiting();
        check();
      }
    });

    worker.register("./sw.js", { updateViaCache: "none" }).then(result => {
      registration = result;
      registration.addEventListener("updatefound", watchInstalling);
      checkButton.hidden = false;
      status.textContent = "Проверяем при открытии с интернетом.";
      watchInstalling();
      trackWaiting();
      check();
    }).catch(() => {
      status.textContent = "Автообновление сейчас недоступно.";
    });
  }
  return { mount };
})();
