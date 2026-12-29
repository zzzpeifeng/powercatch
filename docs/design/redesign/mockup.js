(function () {
  const KEY_THEME = "pc-redesign-theme";
  const KEY_ACCENT = "pc-redesign-accent";

  function qs(name) {
    return new URLSearchParams(location.search).get(name);
  }

  function apply() {
    const html = document.documentElement;
    const theme = qs("theme") || localStorage.getItem(KEY_THEME) || "light";
    const accentDefault = html.getAttribute("data-accent-default") || "blue";
    const canSwitchAccent = !!document.querySelector("[data-set-accent]");
    const accent = qs("accent") || (canSwitchAccent ? localStorage.getItem(KEY_ACCENT) : null) || accentDefault;
    html.setAttribute("data-theme", theme === "dark" ? "dark" : "light");
    html.setAttribute("data-accent", accent === "indigo" ? "indigo" : "blue");
    const view = qs("view") === "tree" ? "tree" : "list";
    html.setAttribute("data-view", view);
    localStorage.setItem(KEY_THEME, html.getAttribute("data-theme"));
    if (canSwitchAccent) localStorage.setItem(KEY_ACCENT, html.getAttribute("data-accent"));
    syncSwitcher();
  }

  function setParam(key, value) {
    const url = new URL(location.href);
    url.searchParams.set(key, value);
    history.replaceState(null, "", url);
    apply();
  }

  function syncSwitcher() {
    const theme = document.documentElement.getAttribute("data-theme");
    const accent = document.documentElement.getAttribute("data-accent");
    document.querySelectorAll("[data-set-theme]").forEach((btn) => {
      btn.classList.toggle("is-on", btn.getAttribute("data-set-theme") === theme);
    });
    document.querySelectorAll("[data-set-accent]").forEach((btn) => {
      btn.classList.toggle("is-on", btn.getAttribute("data-set-accent") === accent);
    });
    const view = document.documentElement.getAttribute("data-view") || "list";
    document.querySelectorAll("[data-set-view]").forEach((btn) => {
      btn.classList.toggle("is-on", btn.getAttribute("data-set-view") === view);
    });
  }

  document.addEventListener("click", (e) => {
    const t = e.target.closest("[data-set-theme]");
    if (t) setParam("theme", t.getAttribute("data-set-theme"));
    const a = e.target.closest("[data-set-accent]");
    if (a) setParam("accent", a.getAttribute("data-set-accent"));
    const viewBtn = e.target.closest("[data-set-view]");
    if (viewBtn) setParam("view", viewBtn.getAttribute("data-set-view"));
    const treeToggle = e.target.closest("[data-tree-toggle]");
    if (treeToggle) {
      treeToggle.closest(".tree-block")?.classList.toggle("is-collapsed");
    }
    if (e.target.closest("[data-tree-expand]")) {
      document.querySelectorAll(".tree-block").forEach((el) => el.classList.remove("is-collapsed"));
    }
    if (e.target.closest("[data-tree-collapse]")) {
      document.querySelectorAll(".tree-block").forEach((el) => el.classList.add("is-collapsed"));
    }
    const tab = e.target.closest("[data-tab]");
    if (tab) {
      const group = tab.getAttribute("data-tab-group") || "default";
      document.querySelectorAll(`[data-tab-group="${group}"]`).forEach((el) => el.classList.remove("is-on"));
      tab.classList.add("is-on");
      const panel = tab.getAttribute("data-tab");
      document.querySelectorAll(`[data-panel-group="${group}"]`).forEach((el) => {
        el.hidden = el.getAttribute("data-panel") !== panel;
      });
    }
    const copyBtn = e.target.closest("[data-copy-json]");
    if (copyBtn) {
      const pane = copyBtn.closest(".json-pane");
      const text = pane?.querySelector(".json")?.innerText || "";
      const label = copyBtn.querySelector("[data-copy-label]");
      const done = () => {
        copyBtn.classList.add("is-copied");
        if (label) label.textContent = "已复制";
        window.setTimeout(() => {
          copyBtn.classList.remove("is-copied");
          if (label) label.textContent = "复制";
        }, 1500);
      };
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(text).then(done).catch(done);
      } else {
        done();
      }
    }
    const cmdItem = e.target.closest(".cmd-item");
    if (cmdItem) {
      document.querySelectorAll(".cmd-item").forEach((el) => el.classList.remove("is-on"));
      cmdItem.classList.add("is-on");
    }
  });

  document.addEventListener("input", (e) => {
    if (e.target && e.target.id === "cmd-q") {
      const q = e.target.value.trim().toLowerCase();
      document.querySelectorAll(".cmd-item").forEach((el) => {
        const hay = (el.getAttribute("data-q") || el.textContent || "").toLowerCase();
        el.hidden = q.length > 0 && !hay.includes(q);
      });
      document.querySelectorAll(".cmd-group").forEach((g) => {
        const any = [...g.querySelectorAll(".cmd-item")].some((el) => !el.hidden);
        g.hidden = !any;
      });
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      const pal = document.getElementById("cmd-palette");
      if (pal) pal.classList.add("is-closed");
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      const pal = document.getElementById("cmd-palette");
      if (pal) pal.classList.toggle("is-closed");
    }
  });

  apply();
})();
