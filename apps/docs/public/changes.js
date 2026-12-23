/* The What changed page. Reads data.exiledata.dev/changes, so a new patch needs no docs deploy. */
(() => {
  const root = document.getElementById("changes");
  const base = root.dataset.base + "/changes";
  const GAME_NAMES = { poe2: "Path of Exile 2", poe1: "Path of Exile 1" };
  const PAGE = 50;
  const MAX_DETAILS = 25 * 1048576;
  const CELL_PREVIEW_LINES = 14;
  const CELL_PREVIEW_CHARS = 2400;
  const RECORD_PREVIEW_LINES = 36;
  const RECORD_PREVIEW_CHARS = 5000;
  const LARGE_LINES = 6;
  const LARGE_CHARS = 220;
  const INLINE_ARRAY_ITEMS = 5;
  const INLINE_PRIM_ITEMS = 16;
  const DIFF_CONTEXT = 3;
  const DIFF_PAGE_ROWS = 500;
  const MAX_MYERS_D = 1200;
  const MAX_MARKS = 5000;
  const KEY_FIELDS = ["id", "ids", "metadata_id", "name", "key", "stat", "hash"];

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
      else if (k === "html") node.innerHTML = v;
      else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v === true ? "" : v);
    }
    for (const c of children.flat()) if (c != null && c !== false) node.append(c);
    return node;
  };

  const esc = (s) =>
    s.replace(/[&<>]/g, (c) => (c === "&" ? "&amp;" : c === "<" ? "&lt;" : "&gt;"));
  const count = (n) => new Intl.NumberFormat().format(n);
  const size = (bytes) =>
    bytes >= 1048576
      ? (bytes / 1048576).toFixed(1) + " MB"
      : Math.max(1, Math.round(bytes / 1024)) + " KB";
  const url = (path) =>
    [base, state.game, state.version, ...path.split("/").map(encodeURIComponent)].join("/");
  const message = (text, isError) =>
    el("p", { class: "dl-status" + (isError ? " error" : ""), role: "status", text });
  const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
  const isPrimitive = (v) => v === null || (typeof v !== "object" && typeof v !== "function");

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

  function deepEqual(a, b) {
    if (a === b) return true;
    if (typeof a !== typeof b || a === null || b === null) return false;
    if (Array.isArray(a)) {
      if (!Array.isArray(b) || a.length !== b.length) return false;
      for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], b[i])) return false;
      return true;
    }
    if (typeof a === "object") {
      if (Array.isArray(b)) return false;
      const ka = Object.keys(a);
      const kb = Object.keys(b);
      if (ka.length !== kb.length) return false;
      for (const k of ka) {
        if (!Object.prototype.hasOwnProperty.call(b, k) || !deepEqual(a[k], b[k])) return false;
      }
      return true;
    }
    return false;
  }

  function fieldDiff(from, to, path = "") {
    if (deepEqual(from, to)) return [];
    if (isObject(from) && isObject(to)) {
      const keys = [...new Set([...Object.keys(from), ...Object.keys(to)])];
      return keys.flatMap((k) => {
        const next = path ? path + "." + k : k;
        const hasA = Object.prototype.hasOwnProperty.call(from, k);
        const hasB = Object.prototype.hasOwnProperty.call(to, k);
        if (!hasA) return [{ path: next, to: to[k] }];
        if (!hasB) return [{ path: next, from: from[k] }];
        return fieldDiff(from[k], to[k], next);
      });
    }
    if (
      Array.isArray(from) &&
      Array.isArray(to) &&
      from.length === to.length &&
      from.every(isObject) &&
      to.every(isObject)
    ) {
      return from.flatMap((v, i) => fieldDiff(v, to[i], path + "[" + i + "]"));
    }
    return [{ path, from, to }];
  }

  function itemKeyString(v) {
    if (typeof v === "string") return v;
    if (typeof v === "number" || typeof v === "boolean") return String(v);
    if (Array.isArray(v) && v.length && v.every(isPrimitive)) return v.map(String).join(", ");
    return null;
  }

  function itemLabel(item, key) {
    if (!isObject(item)) return undefined;
    const candidate = item.name || item.display_name;
    return typeof candidate === "string" && candidate && candidate !== key ? candidate : undefined;
  }

  function diffKeyedArray(from, to) {
    if (!Array.isArray(from) || !Array.isArray(to) || (!from.length && !to.length)) return null;
    if (!from.every(isObject) || !to.every(isObject)) return null;

    let keyField = null;
    let mapA = null;
    let mapB = null;
    for (const field of KEY_FIELDS) {
      const a = new Map();
      const b = new Map();
      let ok = true;
      for (const item of from) {
        const k = itemKeyString(item[field]);
        if (k == null || a.has(k)) {
          ok = false;
          break;
        }
        a.set(k, item);
      }
      if (!ok) continue;
      for (const item of to) {
        const k = itemKeyString(item[field]);
        if (k == null || b.has(k)) {
          ok = false;
          break;
        }
        b.set(k, item);
      }
      if (ok) {
        keyField = field;
        mapA = a;
        mapB = b;
        break;
      }
    }
    if (!keyField) return null;

    const changed = [];
    const added = [];
    const removed = [];
    let unchanged = 0;

    for (const [key, itemB] of mapB) {
      if (!mapA.has(key)) {
        added.push({ key, label: itemLabel(itemB, key), value: itemB });
      } else {
        const itemA = mapA.get(key);
        if (deepEqual(itemA, itemB)) unchanged++;
        else {
          changed.push({
            key,
            label: itemLabel(itemB, key) || itemLabel(itemA, key),
            fields: fieldDiff(itemA, itemB),
            from: itemA,
            to: itemB
          });
        }
      }
    }
    for (const [key, itemA] of mapA) {
      if (!mapB.has(key)) removed.push({ key, label: itemLabel(itemA, key), value: itemA });
    }
    return {
      kind: "keyed",
      keyField,
      fromCount: from.length,
      toCount: to.length,
      unchanged,
      changed,
      added,
      removed
    };
  }

  function diffPrimitiveArray(from, to) {
    if (!Array.isArray(from) || !Array.isArray(to) || (!from.length && !to.length)) return null;
    if (!from.every(isPrimitive) || !to.every(isPrimitive)) return null;

    const keyOf = (v) => typeof v + ":" + String(v);
    const countsA = new Map();
    const countsB = new Map();
    for (const v of from) {
      const k = keyOf(v);
      countsA.set(k, (countsA.get(k) || 0) + 1);
    }
    for (const v of to) {
      const k = keyOf(v);
      countsB.set(k, (countsB.get(k) || 0) + 1);
    }

    let unchanged = 0;
    const shared = new Map();
    for (const [k, nA] of countsA) {
      const s = Math.min(nA, countsB.get(k) || 0);
      if (s > 0) {
        unchanged += s;
        shared.set(k, s);
      }
    }
    if (!unchanged && from.length + to.length <= 6) return null;

    const remLeft = new Map(shared);
    const removed = [];
    for (const v of from) {
      const k = keyOf(v);
      const s = remLeft.get(k) || 0;
      if (s > 0) remLeft.set(k, s - 1);
      else removed.push(v);
    }

    const addLeft = new Map(shared);
    const added = [];
    for (const v of to) {
      const k = keyOf(v);
      const s = addLeft.get(k) || 0;
      if (s > 0) addLeft.set(k, s - 1);
      else added.push(v);
    }

    return {
      kind: "primitive",
      fromCount: from.length,
      toCount: to.length,
      unchanged,
      added,
      removed
    };
  }

  function analyzeArrayDiff(from, to) {
    return diffKeyedArray(from, to) || diffPrimitiveArray(from, to);
  }

  function formatValue(value) {
    return typeof value === "string" ? value : JSON.stringify(value, null, 2);
  }

  function highlightLine(line, isJson) {
    if (isJson && window.jsonViewer && window.jsonViewer.highlight) {
      return window.jsonViewer.highlight(line, [], -1);
    }
    return esc(line);
  }

  function highlightBlock(text, isJson) {
    if (!isJson || !window.jsonViewer || !window.jsonViewer.highlight) return esc(text);
    const lines = text.split("\n");
    let html = "";
    for (let i = 0; i < lines.length; i++) {
      if (i) html += "\n";
      html += window.jsonViewer.highlight(lines[i], [], -1);
    }
    return html;
  }

  function previewSlice(text, maxLines, maxChars) {
    let lines = 1;
    let cut = -1;
    for (let i = 0; i < text.length; i++) {
      if (text.charCodeAt(i) === 10) {
        lines++;
        if (cut === -1 && lines > maxLines) cut = i;
      }
      if (cut === -1 && i >= maxChars) {
        const nl = text.lastIndexOf("\n", maxChars);
        cut = nl > 0 ? nl : maxChars;
      }
    }
    if (cut === -1) return { shown: text, truncated: false, totalLines: lines, hiddenLines: 0 };
    const shown = text.slice(0, cut);
    const shownLines = shown.split("\n").length;
    return {
      shown,
      truncated: true,
      totalLines: lines,
      hiddenLines: Math.max(0, lines - shownLines)
    };
  }

  function isLargeValue(value) {
    if (value === undefined) return false;
    const text = formatValue(value);
    if (text.length > LARGE_CHARS) return true;
    let lines = 1;
    for (let i = 0; i < text.length; i++) {
      if (text.charCodeAt(i) === 10 && ++lines > LARGE_LINES) return true;
    }
    return false;
  }

  function isLargeField(field) {
    return (
      ("from" in field && isLargeValue(field.from)) || ("to" in field && isLargeValue(field.to))
    );
  }

  /* Myers O((N+M)D) line diff after common prefix/suffix trimming. */
  function diffLines(a, b) {
    let pre = 0;
    while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
    let suf = 0;
    while (
      suf < a.length - pre &&
      suf < b.length - pre &&
      a[a.length - 1 - suf] === b[b.length - 1 - suf]
    ) {
      suf++;
    }

    const ops = [];
    for (let i = 0; i < pre; i++) {
      ops.push({ type: "same", oldLine: i + 1, newLine: i + 1, text: a[i] });
    }

    const midA = a.slice(pre, a.length - suf);
    const midB = b.slice(pre, b.length - suf);
    const n = midA.length;
    const m = midB.length;

    if (n === 0) {
      for (let j = 0; j < m; j++) {
        ops.push({ type: "add", oldLine: null, newLine: pre + j + 1, text: midB[j] });
      }
    } else if (m === 0) {
      for (let i = 0; i < n; i++) {
        ops.push({ type: "del", oldLine: pre + i + 1, newLine: null, text: midA[i] });
      }
    } else {
      const maxD = Math.min(MAX_MYERS_D, n + m);
      const offset = maxD;
      const v = new Int32Array(2 * maxD + 1);
      const trace = [];
      let found = -1;

      for (let d = 0; d <= maxD; d++) {
        trace.push(v.slice());
        for (let k = -d; k <= d; k += 2) {
          let x;
          if (k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])) {
            x = v[offset + k + 1];
          } else {
            x = v[offset + k - 1] + 1;
          }
          let y = x - k;
          while (x < n && y < m && midA[x] === midB[y]) {
            x++;
            y++;
          }
          v[offset + k] = x;
          if (x >= n && y >= m) {
            found = d;
            break;
          }
        }
        if (found !== -1) break;
      }

      if (found === -1) {
        for (let i = 0; i < n; i++) {
          ops.push({ type: "del", oldLine: pre + i + 1, newLine: null, text: midA[i] });
        }
        for (let j = 0; j < m; j++) {
          ops.push({ type: "add", oldLine: null, newLine: pre + j + 1, text: midB[j] });
        }
      } else {
        const midOps = [];
        let x = n;
        let y = m;
        for (let d = found; d > 0; d--) {
          const prevV = trace[d];
          const k = x - y;
          let prevK;
          if (k === -d || (k !== d && prevV[offset + k - 1] < prevV[offset + k + 1])) {
            prevK = k + 1;
          } else {
            prevK = k - 1;
          }
          const prevX = prevV[offset + prevK];
          const prevY = prevX - prevK;
          while (x > prevX && y > prevY) {
            x--;
            y--;
            midOps.push({
              type: "same",
              oldLine: pre + x + 1,
              newLine: pre + y + 1,
              text: midA[x]
            });
          }
          if (x === prevX) {
            y--;
            midOps.push({ type: "add", oldLine: null, newLine: pre + y + 1, text: midB[y] });
          } else {
            x--;
            midOps.push({ type: "del", oldLine: pre + x + 1, newLine: null, text: midA[x] });
          }
        }
        while (x > 0 && y > 0) {
          x--;
          y--;
          midOps.push({ type: "same", oldLine: pre + x + 1, newLine: pre + y + 1, text: midA[x] });
        }
        for (let i = midOps.length - 1; i >= 0; i--) ops.push(midOps[i]);
      }
    }

    for (let i = 0; i < suf; i++) {
      const ai = a.length - suf + i;
      const bi = b.length - suf + i;
      ops.push({ type: "same", oldLine: ai + 1, newLine: bi + 1, text: a[ai] });
    }
    return ops;
  }

  function buildHunks(ops, context = DIFF_CONTEXT) {
    const chunks = [];
    let i = 0;
    while (i < ops.length) {
      if (ops[i].type !== "same") {
        chunks.push({ type: "op", op: ops[i] });
        i++;
        continue;
      }
      const start = i;
      while (i < ops.length && ops[i].type === "same") i++;
      const run = ops.slice(start, i);
      const atStart = start === 0;
      const atEnd = i === ops.length;
      const keepHead = atStart ? 0 : context;
      const keepTail = atEnd ? 0 : context;
      if (run.length <= keepHead + keepTail + 5) {
        for (const op of run) chunks.push({ type: "op", op });
      } else {
        for (let k = 0; k < keepHead; k++) chunks.push({ type: "op", op: run[k] });
        chunks.push({ type: "fold", lines: run.slice(keepHead, run.length - keepTail) });
        for (let k = run.length - keepTail; k < run.length; k++) {
          chunks.push({ type: "op", op: run[k] });
        }
      }
    }
    return chunks;
  }

  function buildSideBySideRows(ops) {
    const rows = [];
    let i = 0;
    while (i < ops.length) {
      if (ops[i].type === "same") {
        rows.push({ type: "same", left: ops[i], right: ops[i] });
        i++;
        continue;
      }
      const dels = [];
      const adds = [];
      while (i < ops.length && ops[i].type !== "same") {
        if (ops[i].type === "del") dels.push(ops[i]);
        else adds.push(ops[i]);
        i++;
      }
      const len = Math.max(dels.length, adds.length);
      for (let k = 0; k < len; k++) {
        rows.push({ type: "diff", left: dels[k] || null, right: adds[k] || null });
      }
    }

    const chunks = [];
    i = 0;
    while (i < rows.length) {
      if (rows[i].type !== "same") {
        chunks.push({ type: "row", row: rows[i] });
        i++;
        continue;
      }
      const start = i;
      while (i < rows.length && rows[i].type === "same") i++;
      const run = rows.slice(start, i);
      const keepHead = start === 0 ? 0 : DIFF_CONTEXT;
      const keepTail = i === rows.length ? 0 : DIFF_CONTEXT;
      if (run.length <= keepHead + keepTail + 5) {
        for (const row of run) chunks.push({ type: "row", row });
      } else {
        for (let k = 0; k < keepHead; k++) chunks.push({ type: "row", row: run[k] });
        chunks.push({ type: "fold", rows: run.slice(keepHead, run.length - keepTail) });
        for (let k = run.length - keepTail; k < run.length; k++) {
          chunks.push({ type: "row", row: run[k] });
        }
      }
    }
    return chunks;
  }

  function copyButton(getText, label = "Copy") {
    const btn = el("button", { type: "button", class: "btn", text: label });
    btn.addEventListener("click", async () => {
      try {
        await window.navigator.clipboard.writeText(getText());
        btn.textContent = "Copied";
        setTimeout(() => {
          if (btn.isConnected) btn.textContent = label;
        }, 1500);
      } catch {
        btn.textContent = "Copy failed";
      }
    });
    return btn;
  }

  function openJsonViewer(options) {
    if (!window.jsonViewer) return;
    window.jsonViewer.open(options);
  }

  function recordTitle(record) {
    return record.label || record.key || "Value";
  }

  function openSingleJson(title, meta, value, links = []) {
    openJsonViewer({
      text: formatValue(value),
      title,
      meta,
      copy: true,
      links
    });
  }

  /* Full-viewport diff modal, styled with the same .jv frame as json-viewer.js. */
  let modal = null;
  let modalState = null;

  function clearFindMarks(container) {
    const existing = container.querySelectorAll("mark[data-ch-find]");
    for (const mark of existing) {
      const parent = mark.parentNode;
      if (!parent) continue;
      parent.replaceChild(document.createTextNode(mark.textContent || ""), mark);
      parent.normalize();
    }
  }

  function applyModalFind(reveal) {
    if (!modal || !modalState) return;
    clearFindMarks(modal.body);
    modalState.marks = [];
    modalState.cur = -1;
    const raw = modal.find.value;
    if (!raw) {
      modal.count.textContent = "";
      return;
    }
    const query = raw.toLowerCase();
    const walker = document.createTreeWalker(modal.body, window.NodeFilter.SHOW_TEXT);
    const nodes = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.nodeValue || !node.nodeValue.toLowerCase().includes(query)) continue;
      if (node.parentElement && node.parentElement.closest("button, .ch-ln")) continue;
      nodes.push(node);
    }

    const marks = [];
    let capped = false;
    for (const node of nodes) {
      if (marks.length >= MAX_MARKS) {
        capped = true;
        break;
      }
      const text = node.nodeValue;
      const lower = text.toLowerCase();
      let pos = 0;
      let idx = lower.indexOf(query, pos);
      if (idx === -1) continue;
      const frag = document.createDocumentFragment();
      while (idx !== -1) {
        if (idx > pos) frag.append(document.createTextNode(text.slice(pos, idx)));
        const mark = document.createElement("mark");
        mark.dataset.chFind = "1";
        mark.textContent = text.slice(idx, idx + raw.length);
        frag.append(mark);
        marks.push(mark);
        pos = idx + raw.length;
        if (marks.length >= MAX_MARKS) {
          capped = true;
          break;
        }
        idx = lower.indexOf(query, pos);
      }
      if (pos < text.length) frag.append(document.createTextNode(text.slice(pos)));
      node.parentNode.replaceChild(frag, node);
    }

    modalState.marks = marks;
    modalState.capped = capped;
    if (marks.length) {
      modalState.cur = 0;
      updateModalMark(reveal);
    } else {
      modal.count.textContent = "No matches";
    }
  }

  function updateModalMark(scroll) {
    if (!modal || !modalState || !modalState.marks.length) return;
    const prev = modal.body.querySelector("mark.cur");
    if (prev) prev.classList.remove("cur");
    const mark = modalState.marks[modalState.cur];
    mark.classList.add("cur");
    // Open any collapsed <details> containing the active match so it is visible.
    let p = mark.parentElement;
    while (p && p !== modal.body) {
      if (p.tagName === "DETAILS" && !p.open) p.open = true;
      p = p.parentElement;
    }
    if (scroll) mark.scrollIntoView({ block: "center", inline: "nearest" });
    modal.count.textContent =
      count(modalState.cur + 1) +
      " of " +
      count(modalState.marks.length) +
      (modalState.capped ? "+" : "");
  }

  function stepModalFind(dir) {
    if (!modalState || !modalState.marks.length) return;
    const n = modalState.marks.length;
    modalState.cur = (modalState.cur + dir + n) % n;
    updateModalMark(true);
  }

  function ensureModal() {
    if (modal) return modal;
    const dialog = el("dialog", { class: "jv ch-modal", "aria-labelledby": "ch-modal-title" });
    dialog.innerHTML =
      '<div class="jv-bar">' +
      '<div class="jv-head"><p class="jv-title" id="ch-modal-title"></p><p class="jv-meta"></p></div>' +
      '<div class="dl-seg ch-modal-modes" role="group" aria-label="View mode"></div>' +
      '<div class="jv-find">' +
      '<input type="search" placeholder="Find" aria-label="Find in diff" spellcheck="false" autocomplete="off" />' +
      '<span class="jv-count" aria-live="polite"></span>' +
      '<button type="button" class="jv-step jv-prev" aria-label="Previous match" title="Previous match (Shift+Enter)"></button>' +
      '<button type="button" class="jv-step jv-next" aria-label="Next match" title="Next match (Enter)"></button>' +
      "</div>" +
      '<div class="jv-actions"></div>' +
      '<button type="button" class="btn jv-close">Close</button>' +
      "</div>" +
      '<div class="ch-modal-body" tabindex="0" role="region" aria-label="Diff preview"></div>';
    document.body.append(dialog);

    const q = (s) => dialog.querySelector(s);
    modal = {
      dialog,
      title: q(".jv-title"),
      meta: q(".jv-meta"),
      modes: q(".ch-modal-modes"),
      find: q(".jv-find input"),
      count: q(".jv-count"),
      actions: q(".jv-actions"),
      body: q(".ch-modal-body")
    };

    let timer = 0;
    const runFind = () => {
      clearTimeout(timer);
      timer = 0;
      applyModalFind(true);
    };

    q(".jv-close").addEventListener("click", () => dialog.close());
    q(".jv-prev").addEventListener("click", () => stepModalFind(-1));
    q(".jv-next").addEventListener("click", () => stepModalFind(1));
    modal.find.addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(runFind, 150);
    });
    modal.find.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        if (timer) runFind();
        else stepModalFind(e.shiftKey ? -1 : 1);
      } else if (e.key === "Escape" && modal.find.value) {
        e.preventDefault();
        e.stopPropagation();
        modal.find.value = "";
        runFind();
      }
    });
    dialog.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        modal.find.focus();
        modal.find.select();
      }
    });
    dialog.addEventListener("click", (e) => {
      if (e.target === dialog) dialog.close();
    });
    dialog.addEventListener("close", () => {
      clearTimeout(timer);
      modal.body.replaceChildren();
      modalState = null;
    });
    return modal;
  }

  function renderUnifiedLine(op, isJson) {
    const sign = op.type === "add" ? "+" : op.type === "del" ? "\u2212" : " ";
    return el(
      "div",
      { class: "ch-dl ch-dl-" + op.type },
      el("span", { class: "ch-ln", text: op.oldLine == null ? "" : String(op.oldLine) }),
      el("span", { class: "ch-ln", text: op.newLine == null ? "" : String(op.newLine) }),
      el("span", { class: "ch-sign", text: sign }),
      el("span", { class: "ch-code", html: highlightLine(op.text, isJson) || " " })
    );
  }

  function renderUnifiedDiff(ms) {
    if (!ms.ops) {
      ms.ops = diffLines(ms.beforeText.split("\n"), ms.afterText.split("\n"));
    }
    const chunks = buildHunks(ms.ops);
    const wrap = el("div", { class: "ch-udiff" });
    let shown = 0;
    const more = el("button", { type: "button", class: "btn sm ch-more-btn" });

    const renderMore = () => {
      const frag = document.createDocumentFragment();
      const end = Math.min(chunks.length, shown + DIFF_PAGE_ROWS);
      for (let i = shown; i < end; i++) {
        const chunk = chunks[i];
        if (chunk.type === "op") {
          frag.append(renderUnifiedLine(chunk.op, ms.isJson));
        } else {
          const foldBtn = el("button", {
            type: "button",
            class: "ch-hunk",
            text:
              "Show " +
              count(chunk.lines.length) +
              (chunk.lines.length === 1 ? " unchanged line" : " unchanged lines")
          });
          foldBtn.addEventListener("click", () => {
            const expanded = document.createDocumentFragment();
            for (const op of chunk.lines) expanded.append(renderUnifiedLine(op, ms.isJson));
            foldBtn.replaceWith(expanded);
            if (modal.find.value) applyModalFind(false);
          });
          frag.append(foldBtn);
        }
      }
      wrap.append(frag);
      shown = end;
      more.hidden = shown >= chunks.length;
      if (!more.hidden) {
        more.textContent =
          "Show " + count(Math.min(DIFF_PAGE_ROWS, chunks.length - shown)) + " more lines";
      }
      if (modal.find.value) applyModalFind(false);
    };

    more.addEventListener("click", renderMore);
    renderMore();
    return el("div", { class: "ch-diff-wrap" }, wrap, more);
  }

  function renderSbsRow(row, isJson) {
    const leftCls = row.left ? (row.left.type === "del" ? "ch-sbs-del" : "") : "ch-sbs-empty";
    const rightCls = row.right ? (row.right.type === "add" ? "ch-sbs-add" : "") : "ch-sbs-empty";
    return el(
      "div",
      { class: "ch-sbs-row" },
      el(
        "div",
        { class: "ch-sbs-cell " + leftCls },
        el("span", {
          class: "ch-ln",
          text: row.left && row.left.oldLine != null ? String(row.left.oldLine) : ""
        }),
        el("span", {
          class: "ch-code",
          html: row.left ? highlightLine(row.left.text, isJson) || " " : ""
        })
      ),
      el(
        "div",
        { class: "ch-sbs-cell " + rightCls },
        el("span", {
          class: "ch-ln",
          text: row.right && row.right.newLine != null ? String(row.right.newLine) : ""
        }),
        el("span", {
          class: "ch-code",
          html: row.right ? highlightLine(row.right.text, isJson) || " " : ""
        })
      )
    );
  }

  function renderSideBySide(ms) {
    if (!ms.ops) {
      ms.ops = diffLines(ms.beforeText.split("\n"), ms.afterText.split("\n"));
    }
    const chunks = buildSideBySideRows(ms.ops);
    const head = el(
      "div",
      { class: "ch-sbs-head" },
      el("div", { text: "Before" }),
      el("div", { text: "After" })
    );
    const grid = el("div", { class: "ch-sbs" }, head);
    let shown = 0;
    const more = el("button", { type: "button", class: "btn sm ch-more-btn" });

    const renderMore = () => {
      const frag = document.createDocumentFragment();
      const end = Math.min(chunks.length, shown + DIFF_PAGE_ROWS);
      for (let i = shown; i < end; i++) {
        const chunk = chunks[i];
        if (chunk.type === "row") {
          frag.append(renderSbsRow(chunk.row, ms.isJson));
        } else {
          const foldBtn = el("button", {
            type: "button",
            class: "ch-hunk",
            text:
              "Show " +
              count(chunk.rows.length) +
              (chunk.rows.length === 1 ? " unchanged line" : " unchanged lines")
          });
          foldBtn.addEventListener("click", () => {
            const expanded = document.createDocumentFragment();
            for (const row of chunk.rows) expanded.append(renderSbsRow(row, ms.isJson));
            foldBtn.replaceWith(expanded);
            if (modal.find.value) applyModalFind(false);
          });
          frag.append(foldBtn);
        }
      }
      grid.append(frag);
      shown = end;
      more.hidden = shown >= chunks.length;
      if (!more.hidden) {
        more.textContent =
          "Show " + count(Math.min(DIFF_PAGE_ROWS, chunks.length - shown)) + " more rows";
      }
      if (modal.find.value) applyModalFind(false);
    };

    more.addEventListener("click", renderMore);
    renderMore();
    return el("div", { class: "ch-diff-wrap" }, grid, more);
  }

  function renderKeyedArrayModal(ms) {
    const diff = ms.arrayDiff;
    const kinds = [
      ["changed", "Changed", diff.changed.length],
      ["added", "Added", diff.added.length],
      ["removed", "Removed", diff.removed.length]
    ].filter(([, , n]) => n > 0);
    const body = el("div", { class: "ch-structured" });
    let activeKind = "all";

    const renderList = () => {
      const sections = [];
      if (activeKind === "all" || activeKind === "changed") {
        sections.push(
          section("Changed", diff.changed, (item) =>
            changedRecord(item, { path: ms.title }, { nested: true })
          )
        );
      }
      if (activeKind === "all" || activeKind === "added") {
        sections.push(
          section("Added", diff.added, (item) =>
            wholeRecord(item, "add", { path: ms.title }, { openByDefault: diff.added.length <= 10 })
          )
        );
      }
      if (activeKind === "all" || activeKind === "removed") {
        sections.push(
          section("Removed", diff.removed, (item) =>
            wholeRecord(
              item,
              "del",
              { path: ms.title },
              { openByDefault: diff.removed.length <= 10 }
            )
          )
        );
      }
      body.replaceChildren(...sections.filter(Boolean));
      if (modal.find.value) applyModalFind(false);
    };

    const bar = el("div", { class: "ch-bar ch-modal-subbar" });
    if (kinds.length > 1) {
      const total = diff.changed.length + diff.added.length + diff.removed.length;
      const seg = el(
        "div",
        { class: "dl-seg", role: "group", "aria-label": "Filter changes" },
        [
          ["all", "All (" + count(total) + ")"],
          ...kinds.map(([id, label, n]) => [id, label + " (" + count(n) + ")"])
        ].map(([id, text]) =>
          el("button", {
            type: "button",
            "aria-pressed": String(id === activeKind),
            text,
            onclick: () => {
              activeKind = id;
              for (const b of seg.children) {
                b.setAttribute("aria-pressed", String(b.dataset.kind === id));
              }
              renderList();
            },
            "data-kind": id
          })
        )
      );
      bar.append(seg);
    }
    if (diff.unchanged > 0) {
      bar.append(
        el("span", {
          class: "ch-unchanged",
          text:
            count(diff.unchanged) +
            (diff.unchanged === 1 ? " unchanged item hidden" : " unchanged items hidden")
        })
      );
    }

    renderList();
    return el("div", { class: "ch-modal-pad" }, bar.childNodes.length ? bar : null, body);
  }

  function renderPrimitiveArrayModal(ms) {
    const diff = ms.arrayDiff;
    const list = el("div", { class: "ch-prim-list" });
    for (const v of diff.removed) {
      list.append(
        el(
          "div",
          { class: "ch-dl ch-dl-del" },
          el("span", { class: "ch-sign", text: "\u2212" }),
          el("span", { class: "ch-code", html: highlightLine(JSON.stringify(v), true) })
        )
      );
    }
    for (const v of diff.added) {
      list.append(
        el(
          "div",
          { class: "ch-dl ch-dl-add" },
          el("span", { class: "ch-sign", text: "+" }),
          el("span", { class: "ch-code", html: highlightLine(JSON.stringify(v), true) })
        )
      );
    }
    const note = diff.unchanged
      ? el("p", {
          class: "ch-unchanged ch-prim-note",
          text:
            count(diff.unchanged) +
            (diff.unchanged === 1 ? " unchanged item hidden" : " unchanged items hidden")
        })
      : null;
    return el("div", { class: "ch-modal-pad" }, note, list);
  }

  function renderModalMode() {
    const m = modal;
    const ms = modalState;
    if (!m || !ms) return;
    for (const btn of m.modes.children) {
      btn.setAttribute("aria-pressed", String(btn.dataset.mode === ms.mode));
    }
    m.body.scrollTop = 0;
    if (ms.mode === "sbs") {
      m.body.replaceChildren(renderSideBySide(ms));
    } else if (ms.arrayDiff && ms.arrayDiff.kind === "keyed") {
      m.body.replaceChildren(renderKeyedArrayModal(ms));
    } else if (ms.arrayDiff && ms.arrayDiff.kind === "primitive") {
      m.body.replaceChildren(renderPrimitiveArrayModal(ms));
    } else {
      m.body.replaceChildren(renderUnifiedDiff(ms));
    }
    if (m.find.value) applyModalFind(false);
  }

  function openDiffModal({ file, record, field, arrayDiff, initialMode = "changes" }) {
    const hasFrom = "from" in field;
    const hasTo = "to" in field;
    const title = [recordTitle(record), field.path].filter(Boolean).join(" \u00b7 ") || file.path;

    // Single-side field: open directly in jsonViewer for instant virtualized browsing.
    if (hasFrom !== hasTo) {
      const side = hasTo ? "After" : "Before";
      openSingleJson(title, file.path + " \u00b7 " + side, hasTo ? field.to : field.from);
      return;
    }

    const m = ensureModal();
    const beforeText = formatValue(field.from);
    const afterText = formatValue(field.to);
    const isJson = typeof field.from !== "string" || typeof field.to !== "string";
    const metaParts = [file.path];
    if (arrayDiff) {
      metaParts.push(count(arrayDiff.fromCount) + " \u2192 " + count(arrayDiff.toCount) + " items");
      const summary = [
        arrayDiff.changed && arrayDiff.changed.length
          ? count(arrayDiff.changed.length) + " changed"
          : null,
        arrayDiff.added.length ? count(arrayDiff.added.length) + " added" : null,
        arrayDiff.removed.length ? count(arrayDiff.removed.length) + " removed" : null
      ].filter(Boolean);
      if (summary.length) metaParts.push(summary.join(", "));
    } else {
      metaParts.push(
        "Before " + count(beforeText.split("\n").length) + " lines",
        "After " + count(afterText.split("\n").length) + " lines"
      );
    }

    modalState = {
      title,
      file,
      record,
      field,
      arrayDiff: arrayDiff || null,
      beforeText,
      afterText,
      isJson,
      mode: initialMode,
      ops: null,
      marks: [],
      cur: -1,
      capped: false
    };

    m.title.textContent = title;
    m.meta.textContent = metaParts.join(" \u00b7 ");
    m.find.value = "";
    m.count.textContent = "";

    m.modes.replaceChildren(
      ...[
        ["changes", "Changes"],
        ["sbs", "Side by side"]
      ].map(([mode, label]) =>
        el("button", {
          type: "button",
          "data-mode": mode,
          "aria-pressed": String(mode === modalState.mode),
          text: label,
          onclick: () => {
            if (!modalState || modalState.mode === mode) return;
            modalState.mode = mode;
            renderModalMode();
          }
        })
      )
    );

    m.actions.replaceChildren(
      el("button", {
        type: "button",
        class: "btn",
        text: "Before JSON",
        onclick: () => openSingleJson(title + " (Before)", file.path, field.from)
      }),
      el("button", {
        type: "button",
        class: "btn",
        text: "After JSON",
        onclick: () => openSingleJson(title + " (After)", file.path, field.to)
      }),
      copyButton(() => afterText, "Copy after")
    );

    if (!m.dialog.open) m.dialog.showModal();
    renderModalMode();
    m.body.focus({ focusVisible: false });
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

  function previewBlock(value, style, { maxLines, maxChars, onExpand }) {
    const text = formatValue(value);
    const isJson = typeof value !== "string";
    const slice = previewSlice(text, maxLines, maxChars);
    const pre = el("pre", {
      class: "ch-value " + style,
      tabindex: "0",
      html: highlightBlock(slice.shown, isJson)
    });
    if (!slice.truncated) return pre;
    const moreText =
      slice.hiddenLines > 0
        ? "\u2026 " + count(slice.hiddenLines) + " more lines \u2014 Larger view"
        : "\u2026 truncated \u2014 Larger view";
    return el(
      "div",
      { class: "ch-val-wrap" },
      pre,
      el("button", {
        type: "button",
        class: "ch-trunc",
        text: moreText,
        onclick: onExpand
      })
    );
  }

  const cell = (field, side, style, onExpand) =>
    el(
      "td",
      { "data-side": side === "from" ? "Before" : "After" },
      side in field
        ? previewBlock(field[side], style, {
            maxLines: CELL_PREVIEW_LINES,
            maxChars: CELL_PREVIEW_CHARS,
            onExpand
          })
        : el("span", { class: "ch-none", text: "Not set" })
    );

  const heading = (record) => [
    el("span", { class: "ch-label", text: record.label || record.key || "Value" }),
    record.label ? el("span", { class: "ch-key", text: record.key }) : null
  ];

  function compactScalar(v) {
    if (v === undefined) return "Not set";
    const s = typeof v === "string" ? v : JSON.stringify(v);
    return s.length > 72 ? s.slice(0, 69) + "\u2026" : s;
  }

  function inlineKeyedArrayCell(file, record, field, diff, openLarger) {
    const totalChanges = diff.changed.length + diff.added.length + diff.removed.length;
    const items = [];
    for (const item of diff.changed) items.push({ kind: "mod", item });
    for (const item of diff.added) items.push({ kind: "add", item });
    for (const item of diff.removed) items.push({ kind: "del", item });

    const list = el(
      "ul",
      { class: "ch-arr-list" },
      items.slice(0, INLINE_ARRAY_ITEMS).map(({ kind, item }) => {
        const sign = kind === "add" ? "+" : kind === "del" ? "\u2212" : "~";
        const detail =
          kind === "mod"
            ? item.fields
                .slice(0, 2)
                .map((f) => {
                  const p = f.path || "value";
                  if (!("from" in f)) return p + ": + " + compactScalar(f.to);
                  if (!("to" in f)) return p + ": \u2212 " + compactScalar(f.from);
                  return p + ": " + compactScalar(f.from) + " \u2192 " + compactScalar(f.to);
                })
                .join("; ") +
              (item.fields.length > 2 ? " (+" + count(item.fields.length - 2) + " more)" : "")
            : null;
        return el(
          "li",
          { class: "ch-arr-item ch-arr-" + kind },
          el("span", { class: "ch-arr-sign", text: sign }),
          el("span", { class: "ch-arr-key", text: item.key }),
          item.label ? el("span", { class: "ch-arr-label", text: item.label }) : null,
          detail ? el("span", { class: "ch-arr-detail", text: detail }) : null
        );
      })
    );

    const head = el(
      "div",
      { class: "ch-arr-head" },
      el("span", {
        class: "ch-arr-counts",
        text: count(diff.fromCount) + " \u2192 " + count(diff.toCount) + " items"
      }),
      el(
        "span",
        { class: "ch-totals" },
        diff.changed.length
          ? el("span", { class: "ch-mod", text: count(diff.changed.length) + " changed" })
          : null,
        diff.added.length
          ? el("span", { class: "ch-add", text: count(diff.added.length) + " added" })
          : null,
        diff.removed.length
          ? el("span", { class: "ch-del", text: count(diff.removed.length) + " removed" })
          : null,
        diff.unchanged
          ? el("span", { class: "ch-unchanged", text: count(diff.unchanged) + " unchanged" })
          : null
      ),
      el("button", {
        type: "button",
        class: "btn ch-expand-btn",
        text: "Larger view",
        onclick: openLarger
      })
    );

    const more =
      totalChanges > INLINE_ARRAY_ITEMS
        ? el("button", {
            type: "button",
            class: "ch-trunc",
            text: "Show all " + count(totalChanges) + " changes in larger view",
            onclick: openLarger
          })
        : null;

    return el(
      "td",
      { colspan: "2", class: "ch-span" },
      el("div", { class: "ch-array" }, head, list, more)
    );
  }

  function inlinePrimitiveArrayCell(diff, openLarger) {
    const entries = [
      ...diff.removed.map((v) => ({ kind: "del", v })),
      ...diff.added.map((v) => ({ kind: "add", v }))
    ];
    const head = el(
      "div",
      { class: "ch-arr-head" },
      el("span", {
        class: "ch-arr-counts",
        text: count(diff.fromCount) + " \u2192 " + count(diff.toCount) + " items"
      }),
      el(
        "span",
        { class: "ch-totals" },
        diff.added.length
          ? el("span", { class: "ch-add", text: count(diff.added.length) + " added" })
          : null,
        diff.removed.length
          ? el("span", { class: "ch-del", text: count(diff.removed.length) + " removed" })
          : null,
        diff.unchanged
          ? el("span", { class: "ch-unchanged", text: count(diff.unchanged) + " unchanged" })
          : null
      ),
      entries.length > INLINE_PRIM_ITEMS || diff.fromCount + diff.toCount > 12
        ? el("button", {
            type: "button",
            class: "btn ch-expand-btn",
            text: "Larger view",
            onclick: openLarger
          })
        : null
    );
    const chips = el(
      "div",
      { class: "ch-chips" },
      entries.slice(0, INLINE_PRIM_ITEMS).map(({ kind, v }) =>
        el("span", {
          class: "ch-chip ch-chip-" + kind,
          text: (kind === "add" ? "+ " : "\u2212 ") + String(v)
        })
      )
    );
    const more =
      entries.length > INLINE_PRIM_ITEMS
        ? el("button", {
            type: "button",
            class: "ch-trunc",
            text: "Show all " + count(entries.length) + " changes in larger view",
            onclick: openLarger
          })
        : null;
    return el(
      "td",
      { colspan: "2", class: "ch-span" },
      el("div", { class: "ch-array" }, head, chips, more)
    );
  }

  function changedRecord(record, file, options = {}) {
    return el(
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
            record.fields.map((f) => {
              const arrayDiff =
                !options.nested && "from" in f && "to" in f ? analyzeArrayDiff(f.from, f.to) : null;
              const openLarger = () => openDiffModal({ file, record, field: f, arrayDiff });
              if (arrayDiff && arrayDiff.kind === "keyed") {
                return el(
                  "tr",
                  {},
                  el("td", { class: "ch-path", text: f.path || "Value" }),
                  inlineKeyedArrayCell(file, record, f, arrayDiff, openLarger)
                );
              }
              if (arrayDiff && arrayDiff.kind === "primitive") {
                return el(
                  "tr",
                  {},
                  el("td", { class: "ch-path", text: f.path || "Value" }),
                  inlinePrimitiveArrayCell(arrayDiff, openLarger)
                );
              }
              const large = isLargeField(f);
              const pathCell = el(
                "td",
                { class: "ch-path" },
                el("div", { text: f.path || "Value" }),
                large
                  ? el("button", {
                      type: "button",
                      class: "btn ch-field-btn",
                      text: options.nested ? "Full JSON" : "Larger view",
                      onclick: openLarger
                    })
                  : null
              );
              return el(
                "tr",
                {},
                pathCell,
                cell(f, "from", "del", openLarger),
                cell(f, "to", "add", openLarger)
              );
            })
          )
        )
      )
    );
  }

  function wholeRecord(record, style, file, options = {}) {
    const box = el(
      "details",
      { class: "ch-record", open: Boolean(options.openByDefault) },
      el("summary", { class: "ch-head" }, heading(record))
    );
    const fill = () => {
      const text = formatValue(record.value);
      const totalLines = text.split("\n").length;
      const openLarger = () =>
        openSingleJson(
          recordTitle(record),
          file.path + " \u00b7 " + (style === "add" ? "Added" : "Removed"),
          record.value
        );
      const bar = el(
        "div",
        { class: "ch-rec-bar" },
        el("span", {
          class: "ch-rec-meta",
          text: count(totalLines) + (totalLines === 1 ? " line" : " lines")
        }),
        el(
          "div",
          { class: "ch-rec-actions" },
          el("button", {
            type: "button",
            class: "btn",
            text: "Larger view",
            onclick: openLarger
          }),
          copyButton(() => text)
        )
      );
      box.append(
        el(
          "div",
          { class: "ch-rec-body" },
          bar,
          previewBlock(record.value, style, {
            maxLines: RECORD_PREVIEW_LINES,
            maxChars: RECORD_PREVIEW_CHARS,
            onExpand: openLarger
          })
        )
      );
    };
    if (options.openByDefault) fill();
    else box.addEventListener("toggle", fill, { once: true });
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
    const downloadHref = address + "?download";
    const downloadLink = el("a", {
      class: "btn",
      href: downloadHref,
      text: "Download (" + size(file.bytes) + ")"
    });

    if (file.bytes > MAX_DETAILS) {
      box.replaceChildren(
        el(
          "div",
          { class: "dl-status" },
          el("p", { text: "Too large to expand inline (" + size(file.bytes) + ")." }),
          el(
            "div",
            { class: "ch-bar-actions" },
            el("button", {
              type: "button",
              class: "btn",
              text: "Preview raw JSON",
              onclick: () =>
                openJsonViewer({
                  src: address,
                  title: file.path,
                  meta: (GAME_NAMES[state.game] || state.game) + " " + state.version,
                  bytes: file.bytes,
                  links: [{ text: "Download (" + size(file.bytes) + ")", href: downloadHref }]
                })
            }),
            downloadLink
          )
        )
      );
      return;
    }

    try {
      const diff = await load(address);
      const fileMatches = !query || matches(query, file.path, file.description);
      const pick = (records) =>
        fileMatches ? records : records.filter((r) => matches(query, r.key, r.label));
      const changed = pick(diff.changed);
      const added = pick(diff.added);
      const removed = pick(diff.removed);

      const kinds = [
        ["changed", "Changed", changed.length],
        ["added", "Added", added.length],
        ["removed", "Removed", removed.length]
      ].filter(([, , n]) => n > 0);
      let activeKind = "all";
      const content = el("div", {});

      const renderSections = () => {
        content.replaceChildren(
          ...[
            activeKind === "all" || activeKind === "changed"
              ? section("Changed", changed, (r) => changedRecord(r, file))
              : null,
            activeKind === "all" || activeKind === "added"
              ? section("Added", added, (r) => wholeRecord(r, "add", file))
              : null,
            activeKind === "all" || activeKind === "removed"
              ? section("Removed", removed, (r) => wholeRecord(r, "del", file))
              : null
          ].filter(Boolean)
        );
      };

      const filterSeg =
        kinds.length > 1
          ? el(
              "div",
              { class: "dl-seg", role: "group", "aria-label": "Filter change type" },
              [
                ["all", "All (" + count(changed.length + added.length + removed.length) + ")"],
                ...kinds.map(([id, label, n]) => [id, label + " (" + count(n) + ")"])
              ].map(([id, text]) =>
                el("button", {
                  type: "button",
                  "data-kind": id,
                  "aria-pressed": String(id === activeKind),
                  text,
                  onclick: () => {
                    activeKind = id;
                    for (const b of filterSeg.children) {
                      b.setAttribute("aria-pressed", String(b.dataset.kind === id));
                    }
                    renderSections();
                  }
                })
              )
            )
          : null;

      const previewJsonBtn = el("button", {
        type: "button",
        class: "btn",
        text: "Preview JSON",
        onclick: () =>
          openJsonViewer({
            text: JSON.stringify(diff, null, 2),
            title: file.path,
            meta: (GAME_NAMES[state.game] || state.game) + " " + state.version + " diff",
            copy: true,
            links: [{ text: "Download (" + size(file.bytes) + ")", href: downloadHref }]
          })
      });

      const bar = el(
        "div",
        { class: "ch-bar" },
        filterSeg,
        el("div", { class: "ch-bar-actions" }, previewJsonBtn, downloadLink)
      );

      renderSections();
      box.replaceChildren(bar, content);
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
        file.bytes >= 50 * 1024
          ? el("span", { class: "ch-file-size", text: size(file.bytes) })
          : null,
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
