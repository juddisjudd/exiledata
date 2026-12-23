/* The What changed page. Reads data.exiledata.dev/changes, so a new patch needs no docs deploy. */
(() => {
  const root = document.getElementById("changes");
  const base = root.dataset.base + "/changes";
  const GAME_NAMES = { poe2: "Path of Exile 2", poe1: "Path of Exile 1" };
  const PAGE = 50;
  const MAX_TEXT = 20000;
  const MAX_DETAILS = 25 * 1048576;
  const params = new URLSearchParams(location.search);
  const state = {
    index: null,
    game: params.get("game"),
    version: params.get("version"),
    query: ""
  };
  const cache = new Map();
  let renders = 0;

  const el = (tag, props = {}, ...children) => {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === "class") node.className = v;
      else if (k === "text") node.textContent = v;
      else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v === true ? "" : v);
    }
    for (const c of children.flat()) if (c != null && c !== false) node.append(c);
    return node;
  };
  const count = (n) => new Intl.NumberFormat().format(n);
  const size = (bytes) =>
    bytes >= 1048576
      ? (bytes / 1048576).toFixed(1) + " MB"
      : Math.max(1, Math.round(bytes / 1024)) + " KB";
  const url = (path) =>
    [base, state.game, state.version, ...path.split("/").map(encodeURIComponent)].join("/");
  const message = (text, isError) =>
    el("p", { class: "dl-status" + (isError ? " error" : ""), role: "status", text });

  function load(address) {
    if (!cache.has(address)) {
      const loading = fetch(address).then((r) => {
        if (!r.ok) throw new Error(address + " " + r.status);
        return r.json();
      });
      loading.catch(() => cache.delete(address));
      cache.set(address, loading);
    }
    return cache.get(address);
  }

  const totals = (c) =>
    el(
      "span",
      { class: "ch-totals" },
      [
        ["added", "add"],
        ["removed", "del"],
        ["changed", "mod"]
      ].map(([kind, style]) =>
        c[kind] ? el("span", { class: "ch-" + style, text: count(c[kind]) + " " + kind }) : null
      )
    );

  function valueText(value) {
    const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
    return text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) + "\n\u2026" : text;
  }

  const cell = (field, side, style) =>
    el(
      "td",
      { "data-side": side === "from" ? "Before" : "After" },
      side in field
        ? el("pre", { class: "ch-value " + style, tabindex: "0", text: valueText(field[side]) })
        : el("span", { class: "ch-none", text: "Not set" })
    );

  const heading = (record) => [
    el("span", { class: "ch-label", text: record.label || record.key || "Value" }),
    record.label ? el("span", { class: "ch-key", text: record.key }) : null
  ];

  const changedRecord = (record) =>
    el(
      "div",
      { class: "ch-record" },
      el("p", { class: "ch-head" }, heading(record)),
      el(
        "div",
        { class: "table" },
        el(
          "table",
          { class: "ch-fields" },
          el(
            "thead",
            {},
            el(
              "tr",
              {},
              ["Field", "Before", "After"].map((text) => el("th", { scope: "col", text }))
            )
          ),
          el(
            "tbody",
            {},
            record.fields.map((f) =>
              el(
                "tr",
                {},
                el("td", { class: "ch-path", text: f.path || "Value" }),
                cell(f, "from", "del"),
                cell(f, "to", "add")
              )
            )
          )
        )
      )
    );

  function wholeRecord(record, style) {
    const box = el(
      "details",
      { class: "ch-record" },
      el("summary", { class: "ch-head" }, heading(record))
    );
    box.addEventListener(
      "toggle",
      () =>
        box.append(
          el("pre", { class: "ch-value " + style, tabindex: "0", text: valueText(record.value) })
        ),
      { once: true }
    );
    return box;
  }

  function section(title, records, render) {
    if (!records.length) return null;
    const list = el("div", {});
    const more = el("button", { type: "button", class: "btn sm" });
    let shown = 0;
    const showMore = () => {
      list.append(...records.slice(shown, shown + PAGE).map(render));
      shown = Math.min(shown + PAGE, records.length);
      more.hidden = shown === records.length;
      more.textContent = "Show " + count(Math.min(PAGE, records.length - shown)) + " more";
    };
    more.addEventListener("click", showMore);
    showMore();
    return el(
      "section",
      { class: "ch-section" },
      el("p", { class: "ch-kind", text: title + " (" + count(records.length) + ")" }),
      list,
      more
    );
  }

  const matches = (query, ...texts) => texts.some((t) => t && t.toLowerCase().includes(query));

  async function fillFile(file, box, query) {
    box.replaceChildren(message("Loading\u2026"));
    const address = url(file.details);
    const raw = el("a", { href: address, text: "Open as JSON (" + size(file.bytes) + ")" });
    if (file.bytes > MAX_DETAILS) {
      box.replaceChildren(el("p", { class: "dl-status" }, "Too large to show here. ", raw));
      return;
    }
    try {
      const diff = await load(address);
      const fileMatches = !query || matches(query, file.path, file.description);
      const pick = (records) =>
        fileMatches ? records : records.filter((r) => matches(query, r.key, r.label));
      box.replaceChildren(
        ...[
          section("Changed", pick(diff.changed), changedRecord),
          section("Added", pick(diff.added), (r) => wholeRecord(r, "add")),
          section("Removed", pick(diff.removed), (r) => wholeRecord(r, "del")),
          el("p", { class: "ch-raw" }, raw)
        ].filter(Boolean)
      );
    } catch {
      box.replaceChildren(message("These changes could not be loaded. Close and try again.", true));
    }
  }

  function group(file, query, open) {
    const box = el("div", { class: "ch-body" });
    const details = el(
      "details",
      { class: "dl-group" },
      el(
        "summary",
        {},
        el("span", { class: "dl-group-title", text: file.path }),
        file.status === "changed"
          ? null
          : el("span", { class: "dl-group-count", text: "File " + file.status }),
        totals(file),
        file.description ? el("span", { class: "dl-desc", text: file.description }) : null
      ),
      box
    );
    details.addEventListener("toggle", () => {
      if (details.open) fillFile(file, box, query);
    });
    if (open) details.open = true;
    return details;
  }

  async function renderFiles(changes, box) {
    const query = state.query.trim().toLowerCase();
    let files = changes.files;
    if (query) {
      const records = await load(url("records.json"));
      if (query !== state.query.trim().toLowerCase()) return;
      const found = new Set();
      for (const [file, , key, label] of records) if (matches(query, key, label)) found.add(file);
      files = files.filter((f, i) => found.has(i) || matches(query, f.path, f.description));
    }
    box.replaceChildren(
      ...(files.length
        ? files.map((f) => group(f, query, files.length === 1))
        : [message("Nothing matches \u201c" + state.query + "\u201d.")])
    );
  }

  function show(game, version) {
    state.game = game;
    state.version = version;
    state.query = "";
    return render();
  }

  function noChanges(entries, entry) {
    const earlier = entries.slice(entries.indexOf(entry) + 1).find((e) => e.files);
    return el(
      "div",
      { class: "dl-status", role: "status" },
      el("p", { text: "No data changes since " + entry.from + "." }),
      earlier
        ? el("button", {
            type: "button",
            class: "btn",
            text: "Show " + earlier.to + ", the last patch with changes",
            onclick: () => show(state.game, earlier.to)
          })
        : null
    );
  }

  async function render() {
    const turn = ++renders;
    const games = Object.keys(state.index.games)
      .filter((g) => state.index.games[g].length)
      .sort()
      .reverse();
    if (!games.includes(state.game)) state.game = games[0];
    const entries = state.index.games[state.game];
    const entry = entries.find((e) => e.to === state.version) || entries[0];
    state.version = entry.to;
    history.replaceState(
      null,
      "",
      location.pathname +
        "?" +
        new URLSearchParams({ game: state.game, version: state.version }) +
        location.hash
    );

    const box = el("div", { class: "dl-files" });
    const changes = entry.files ? load(url("changes.json")) : null;
    const failed = () =>
      box.replaceChildren(message("The changes could not be loaded. Reload the page.", true));
    let timer;
    const search = el("input", {
      type: "search",
      class: "dl-search",
      placeholder: "Search files and records",
      "aria-label": "Search files and records",
      oninput: (e) => {
        state.query = e.target.value;
        clearTimeout(timer);
        timer = setTimeout(() => changes.then((c) => renderFiles(c, box)).catch(failed), 200);
      }
    });

    root.replaceChildren(
      el(
        "div",
        { class: "dl-controls" },
        el(
          "div",
          { class: "dl-seg", role: "group", "aria-label": "Game" },
          games.map((g) =>
            el("button", {
              type: "button",
              "aria-pressed": String(g === state.game),
              text: GAME_NAMES[g] || g,
              onclick: () => show(g, null)
            })
          )
        ),
        el(
          "label",
          { class: "dl-patch" },
          el("span", { class: "label", text: "Patch" }),
          el(
            "select",
            { onchange: (e) => show(state.game, e.target.value) },
            entries.map((e) =>
              el("option", {
                value: e.to,
                selected: e === entry,
                text: e.to + (e.files ? "" : " (no changes)")
              })
            )
          )
        ),
        entry.files ? search : null
      ),
      entry.files
        ? el(
            "div",
            { class: "dl-summary" },
            el(
              "div",
              {},
              el("p", { class: "dl-title", text: entry.from + " to " + entry.to }),
              el("p", {
                class: "dl-meta",
                text: count(entry.files) + (entry.files === 1 ? " file" : " files")
              })
            ),
            totals(entry)
          )
        : "",
      entry.files && entry.toolsChanged
        ? el(
            "p",
            { class: "dl-notice" },
            el("strong", { text: "Some of these may not be game changes." }),
            "The export tools were updated between these two patches."
          )
        : "",
      box
    );

    if (!changes) {
      box.replaceChildren(noChanges(entries, entry));
      return;
    }
    box.replaceChildren(message("Loading\u2026"));
    try {
      const loaded = await changes;
      if (turn === renders) await renderFiles(loaded, box);
    } catch {
      failed();
    }
  }

  root.replaceChildren(message("Loading\u2026"));
  fetch(base + "/index.json")
    .then((r) => {
      if (r.status === 404) return { games: {} };
      if (!r.ok) throw new Error("index " + r.status);
      return r.json();
    })
    .then((index) => {
      if (!Object.values(index.games).some((entries) => entries.length)) {
        root.replaceChildren(message("No patches have been compared yet."));
        return;
      }
      state.index = index;
      return render();
    })
    .catch(() =>
      root.replaceChildren(
        message("The list of patches could not be loaded. Reload the page.", true)
      )
    );
})();
