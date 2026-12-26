"use strict";

// Drafts stay in this browser and never enter a card, shared album or backup.
const TextDrafts = (() => {
  const prefix = (document.documentElement.dataset.edition === "public"
    ? "eto-v-albom-public" : "eto-v-albom") + ":sheet-drafts-v1:";
  const copy = sheet => ({ ...sheet, ...(sheet.margins && { margins: { ...sheet.margins } }),
    ...(sheet.runs && { runs: sheet.runs.map(run => ({ ...run })) }) });

  function mount({ get, load }) {
    const records = new Map();
    let scope, original, active, pending, timer, syncTimer;
    let available = true;
    const button = (label, action, cls = "text-button") => {
      const el = document.createElement("button");
      el.type = "button";
      el.className = cls;
      el.textContent = label;
      el.onclick = action;
      return el;
    };
    const toggle = button("Черновики", toggleList);
    toggle.id = "text-drafts";
    toggle.setAttribute("aria-expanded", "false");
    toggle.setAttribute("aria-controls", "text-draft-list");
    get("clear").before(toggle);
    const panel = document.createElement("div");
    panel.id = "text-draft-list";
    const warning = document.createElement("div");
    warning.id = "text-draft-warning";
    warning.setAttribute("role", "status");
    const recover = button("Вернуть правки", () => {
      const item = items()[0];
      if (item) select(item);
    });
    recover.id = "text-draft-recover";
    recover.prepend(useIcon("undo"));
    panel.hidden = warning.hidden = recover.hidden = true;
    get("body").before(warning, recover, panel);

    function read() {
      const found = new Map();
      try {
        const store = localStorage;
        for (let i = 0; i < store.length; i++) {
          const key = store.key(i);
          if (!key?.startsWith(prefix)) continue;
          let raw;
          try { raw = JSON.parse(store.getItem(key)); }
          catch (error) { if (error instanceof SyntaxError) continue; throw error; }
          if (typeof raw?.scope !== "string" || !Number.isFinite(raw.at) ||
              typeof raw.sheet?.text !== "string" || !raw.sheet.text.trim()) continue;
          // A text that exceeds one printed page must be recoverable in full.
          let sheet = Album.cleanTextSheet(raw.sheet);
          if (!sheet) {
            // Drafts can exceed the single-sheet print limit. Validate their
            // settings separately without clipping marks to a one-letter text.
            const { text, runs, ...settings } = raw.sheet;
            sheet = Album.cleanTextSheet({ ...settings, text: "x" });
            sheet.text = text;
            const marks = Album.cleanRuns(runs, text);
            if (marks.length) sheet.runs = marks;
          }
          found.set(key, { key, scope: raw.scope, at: raw.at, sheet });
        }
        available = true;
      } catch {
        available = false;
        return;
      }
      for (const item of records.values()) {
        if (!item.temporary) continue;
        found.delete(item.previous);
        found.set(item.key, item);
      }
      records.clear();
      for (const [key, item] of found) records.set(key, item);
    }

    function items() {
      return Array.from(records.values()).filter(x => x.scope === scope).sort((a, b) => b.at - a.at);
    }

    function remove(item) {
      const key = item.temporary ? item.previous : item.key;
      try { if (key) localStorage.removeItem(key); }
      catch { available = false; return false; }
      records.delete(item.key);
      return true;
    }

    function flush() {
      clearTimeout(timer);
      if (!scope || !pending) return;
      // Each revision has a unique key. Two tabs starting from the same revision
      // can only retire that specific revision, never the other's new work.
      // A retry on blur/pagehide is the same in-memory revision. Its key is
      // also used to resume the editor after a tour or workspace switch.
      const key = active?.temporary && pending === active.sheet ? active.key : prefix + Album.newId();
      const data = { scope, at: Date.now(), sheet: pending };
      const item = { key, ...data };
      try {
        localStorage.setItem(key, JSON.stringify(data));
        available = true;
        if (active) remove(active);
      } catch {
        item.temporary = true;
        item.previous = active?.temporary ? active.previous : active?.key;
        if (active) records.delete(active.key);
      }
      records.set(key, item);
      active = item;
      pending = null;
      refresh();
    }

    function track(sheet) {
      if (!scope) return;
      hide();
      clearTimeout(timer);
      const previous = active?.sheet || original;
      const changed = sheet.text !== previous.text || JSON.stringify(sheet) !== JSON.stringify(previous);
      pending = changed && sheet.text.trim() ? copy(sheet) : null;
      if (pending) timer = setTimeout(flush, 250);
      recover.hidden = !!pending || !!active || !scope.startsWith("card:") || !items().length;
    }

    function select(item) {
      flush();
      active = item;
      if (!hide()) refresh();
      load(copy(item?.sheet || original));
    }

    function hide() {
      if (panel.hidden) return false;
      panel.hidden = true;
      panel.replaceChildren();
      toggle.setAttribute("aria-expanded", "false");
      refresh();
      return true;
    }

    function toggleList() {
      if (!scope || hide()) return;
      flush();
      read();
      panel.hidden = false;
      toggle.setAttribute("aria-expanded", "true");
      refresh();
    }

    function row(item) {
      const el = document.createElement("div");
      el.className = "sheet-draft-row";
      const title = document.createElement("span"), detail = document.createElement("small");
      title.textContent = Album.shorten(item.sheet.text.trim().replace(/\s+/g, " "),90);
      const date = new Date(item.at).toLocaleString("ru", {
        day: "numeric", month: "short", hour: "2-digit", minute: "2-digit"
      });
      detail.textContent = (item.temporary ? "В этой вкладке · " : "") + date;
      const open = button("", () => select(item), "sheet-draft-open");
      open.append(title, detail);
      if (item.key === active?.key) {
        open.setAttribute("aria-current", "true");
        detail.textContent = "Открыт · " + detail.textContent;
      }
      const discard = button("", () => {
        const cancel = button("Отмена", () => { el.replaceChildren(open, discard); discard.focus(); });
        const confirm = button("Удалить", () => {
          if (!remove(item)) {
            refresh();
            warning.hidden = false;
            warning.textContent = "Не удалось удалить черновик. Проверь доступ к хранилищу.";
            return;
          }
          if (item.key === active?.key) select(null);
          else refresh();
          toggle.focus({ preventScroll: true });
        }, "text-button danger");
        el.replaceChildren("Удалить?", cancel, confirm);
        cancel.focus({ preventScroll: true });
      }, "icon-button");
      discard.append(useIcon("trash"));
      discard.setAttribute("aria-label", "Удалить черновик «" + title.textContent + "»");
      el.append(open, discard);
      return el;
    }

    function refresh() {
      const list = items();
      const editing = scope?.startsWith("card:");
      toggle.textContent = "Черновики" + (list.length ? " · " + list.length : "");
      recover.hidden = !editing || !list.length || !!active || !!pending || !panel.hidden;
      warning.hidden = !scope || (available && !list.some(item => item.temporary));
      warning.textContent = warning.hidden ? ""
        : "Черновик только в этой вкладке. Скопируй текст перед выходом.";
      if (panel.hidden) return;
      const start = button(editing ? "К оригиналу" : "Новый лист", () => select(null));
      start.id = "text-new";
      start.prepend(useIcon(editing ? "undo" : "plus"));
      const note = document.createElement("small");
      note.textContent = "Только в этом браузере";
      const header = document.createElement("div");
      header.append(start, note);
      const rows = document.createElement("div");
      rows.className = "sheet-draft-rows";
      rows.append(...list.map(row));
      panel.replaceChildren(header, rows);
    }

    function begin(card, insert, initial, revision) {
      scope = card ? "card:" + card.id : insert ? "insert" : "new";
      original = copy(initial);
      read();
      active = revision === undefined ? (card ? null : items()[0]) :
        items().find(item => item.key === revision) || null;
      refresh();
      return copy(active?.sheet || original);
    }

    function preserve() {
      // Quota or browser permissions may have changed since the last edit.
      if (!pending && active?.temporary) pending = active.sheet;
      flush();
    }

    function close(saved) {
      clearTimeout(timer);
      clearTimeout(syncTimer);
      if (!saved) preserve();
      else if (active) remove(active);
      const temporary = !saved && active?.temporary;
      scope = active = pending = original = null;
      if (!hide()) refresh();
      return temporary;
    }

    function purge(filter) {
      read();
      let done = available;
      for (const item of records.values()) {
        if (filter(item) && !remove(item)) done = false;
      }
      refresh();
      return done;
    }

    document.addEventListener("visibilitychange", () => { if (document.hidden) preserve(); });
    window.addEventListener("pagehide", preserve);
    window.addEventListener("storage", event => {
      if (!scope || (event.key !== null && !event.key.startsWith(prefix))) return;
      clearTimeout(syncTimer);
      syncTimer = setTimeout(() => { if (scope) { read(); refresh(); } }, 80);
    });

    return { begin, track, flush, close, hide, current:() => active?.key || null, api: {
      has(key) { if (state.practice) return false; read(); return records.has(key); },
      current() { return active?.key || null; },
      documents() {
        if (state.practice) return [];
        flush();
        read();
        return Array.from(records.values())
          .filter(item => item.scope === "new" || item.scope.startsWith("card:"))
          .sort((a,b) => b.at - a.at)
          .map(item => ({ key:item.key, text:item.sheet.text, at:item.at,
            cardId:item.scope === "new" ? null : item.scope.slice(5) }));
      },
      count() { if (state.practice) return 0; read(); return records.size; },
      clear() { return !state.practice && purge(() => true); },
      removeCards(ids) {
        if (state.practice) return false;
        const scopes = new Set(Array.from(ids, id => "card:" + id));
        return purge(item => scopes.has(item.scope));
      }
    } };
  }

  return { mount, copy };
})();
