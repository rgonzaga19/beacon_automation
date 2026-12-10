const $ = (id) => document.getElementById(id);
const pdfFiles = $("pdfFiles");
const orderList = $("documentOrder");
const board = $("groupBoard");
const previewBtn = $("previewBtn");
const downloadBtn = $("downloadBtn");
const clearBtn = $("clearBtn");
const toggleViewerBtn = $("toggleViewer");
const undoBtn = $("undoBtn");
const status = $("status");
const frame = $("viewerFrame");
const ORDER_STORAGE_KEY = "beabots.autoRename.documentOrder.v1";

let uid = 0;
let archiveModulePromise = null;
let previewRevision = 0;
const nextId = () => ++uid;
const state = {
  files: [],          // [{ id, file, name, url }] in natural filename order
  groups: [],         // [{ id, name, folder, fileIds: [] }]
  groupDetails: new Map(), // group names and folders keyed by the first file id
  selectedId: null,
  preview: null,      // server response
  rowFor: new Map(),  // file id -> server preview row
  dragId: null,
  undo: [],
};

/* ---------- helpers ---------- */
function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}
function iconEl(name, size = 14) {
  return BeabotsIcons.create(name, { size, strokeWidth: 2 });
}
function setButtonIcon(button, name, size = 14) {
  const svg = iconEl(name, size);
  const current = button.querySelector("svg");
  if (current) current.replaceWith(svg);
  else button.prepend(svg);
}
function iconBtn(label, iconName, handler, disabled = false) {
  const b = el("button", "icon-btn");
  b.type = "button";
  b.title = label;
  b.setAttribute("aria-label", label);
  b.disabled = disabled;
  b.append(iconEl(iconName));
  b.addEventListener("click", (e) => { e.stopPropagation(); handler(); });
  return b;
}
const fileById = (id) => state.files.find((f) => f.id === id);
const types = () => [...orderList.querySelectorAll(".order-item input")].map((i) => i.value.trim()).filter(Boolean);
const isOk = (row) => row.status.startsWith("OK");

function setStatus(message, isError = false) {
  status.textContent = message;
  status.classList.toggle("error", isError);
}

async function readApiJson(response, requestLabel) {
  const contentType = response.headers.get("content-type") || "";
  if (!contentType.toLowerCase().includes("application/json")) {
    if (!response.ok) {
      throw new Error(`${requestLabel} failed (HTTP ${response.status}); the server returned a non-JSON error response.`);
    }
    throw new Error(`${requestLabel} returned an unexpected response from the server.`);
  }
  return response.json();
}

function arranged() {
  return state.groups.flatMap((g, gi) => g.fileIds.map((id, pos) => ({ id, gi, pos })));
}
function locate(id) {
  for (let gi = 0; gi < state.groups.length; gi += 1) {
    const pos = state.groups[gi].fileIds.indexOf(id);
    if (pos >= 0) return { gi, pos, group: state.groups[gi] };
  }
  return { gi: -1, pos: -1, group: null };
}
function typeFor(gi, pos) {
  if (gi < 0) return "—";
  return types()[pos] || "EXTRA";
}

/* ---------- undo ---------- */
function snapshot() {
  state.undo.push(JSON.stringify({
    fileIds: arranged().map(({ id }) => id),
    groupDetails: [...state.groupDetails.entries()],
  }));
  if (state.undo.length > 50) state.undo.shift();
  undoBtn.disabled = false;
}
function undo() {
  const last = state.undo.pop();
  if (!last) return;
  const data = JSON.parse(last);
  state.groupDetails = new Map(data.groupDetails || []);
  state.groups = [];
  rebuildGroups(data.fileIds);
  undoBtn.disabled = !state.undo.length;
  invalidate();
  renderBoard();
}
undoBtn.addEventListener("click", undo);

function clearUndoHistory() {
  state.undo = [];
  undoBtn.disabled = true;
}

/* ---------- document order chips ---------- */
function currentOrder() {
  return [...orderList.querySelectorAll(".order-item input")].map((input) => input.value.trim());
}
function saveOrder() {
  try { localStorage.setItem(ORDER_STORAGE_KEY, JSON.stringify(currentOrder())); }
  catch (error) { setStatus("Could not save document order in this browser.", true); }
}
function orderChanged() {
  saveOrder();
  rebuildGroups(arranged().map(({ id }) => id));
  invalidate();
  renderBoard();
}
function moveType(item, offset) {
  const items = [...orderList.querySelectorAll(".order-item")];
  const target = items[items.indexOf(item) + offset];
  if (!target) return;
  if (offset < 0) orderList.insertBefore(item, target);
  else orderList.insertBefore(target, item);
  orderChanged();
}
function addDocumentType(value = "") {
  const item = el("label", "order-item");
  const input = el("input");
  input.value = value;
  input.maxLength = 24;
  input.placeholder = "TYPE";
  input.setAttribute("aria-label", "Document type");
  input.addEventListener("input", orderChanged);
  const up = iconBtn("Move document type earlier", "arrow-up", () => moveType(item, -1));
  const down = iconBtn("Move document type later", "arrow-down", () => moveType(item, 1));
  const remove = iconBtn("Remove document type", "x", () => { item.remove(); orderChanged(); });
  item.append(input, up, down, remove);
  orderList.append(item);
}
$("addType").addEventListener("click", () => { addDocumentType(); orderChanged(); });

let savedOrder = null;
try {
  const stored = JSON.parse(localStorage.getItem(ORDER_STORAGE_KEY) || "null");
  if (Array.isArray(stored) && stored.length && stored.length <= 20 && stored.every((v) => typeof v === "string")) savedOrder = stored;
} catch (error) { /* use defaults */ }
(savedOrder || ["CSF", "CF4", "PBEF", "AF"]).forEach((t) => addDocumentType(t));

/* ---------- files & groups ---------- */
function updateFileHint() {
  $("pdfHint").textContent = state.files.length
    ? `${state.files.length} PDF file(s) in the list. Sorted naturally by filename; add more any time.`
    : "Files are sorted naturally by filename.";
}

function loadFiles(fileList) {
  const incoming = [...fileList];
  const seenNames = new Set(state.files.map((file) => file.name.toLowerCase()));
  const duplicates = [];
  incoming.forEach((file) => {
    const name = file.name.toLowerCase();
    if (seenNames.has(name)) duplicates.push(file.name);
    else seenNames.add(name);
  });
  if (duplicates.length) {
    throw new Error(`Cannot add duplicate PDF filename(s): ${[...new Set(duplicates)].join(", ")}.`);
  }

  const previousSelectedId = state.selectedId;
  const additions = incoming.map((file) => ({ id: nextId(), file, name: file.name, url: URL.createObjectURL(file) }));
  state.files = [...state.files, ...additions]
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
  state.selectedId = previousSelectedId;
  clearUndoHistory();
  updateFileHint();
  rebuildGroups(state.files.map((file) => file.id));
  invalidate();
  renderBoard();
  const firstFileId = state.selectedId ?? state.groups[0]?.fileIds[0];
  if (state.selectedId == null && firstFileId != null) {
    if ($("viewer").hidden) toggleViewerBtn.click();
    selectFile(firstFileId, { skipViewerScroll: true });
  }
  revealFileInGroupBoard(additions[0]?.id);
}

async function pdfsFromSelection(fileList) {
  const selected = [...fileList];
  const pdfs = selected.filter((file) => /\.pdf$/i.test(file.name));
  const archives = selected.filter((file) => /\.(?:rar|zip)$/i.test(file.name));
  const ignored = selected.length - pdfs.length - archives.length;

  for (const archiveFile of archives) {
    if (!archiveModulePromise) {
      const moduleUrl = new URL("vendor/libarchive/libarchive.js", document.baseURI);
      archiveModulePromise = import(moduleUrl.href).then(({ Archive }) => {
        Archive.init({ workerUrl: new URL("./worker-bundle.js", moduleUrl) });
        return Archive;
      });
    }

    const Archive = await archiveModulePromise;
    const reader = await Archive.open(archiveFile);
    try {
      if (await reader.hasEncryptedData()) {
        const password = window.prompt(`Enter the password for ${archiveFile.name}:`);
        if (password === null || password === "") throw new Error(`Password required to open ${archiveFile.name}.`);
        await reader.usePassword(password);
      }
      const entries = await reader.getFilesArray();
      const pdfEntries = entries.filter(({ file }) => file && /\.pdf$/i.test(file.name || ""));
      if (!pdfEntries.length) throw new Error(`No PDF files were found in ${archiveFile.name}.`);

      for (const entry of pdfEntries) {
        const compressed = entry.file;
        const extracted = await compressed.extract();
        const relativeName = `${entry.path || ""}${compressed.name}`.replaceAll("/", " - ").replaceAll("\\", " - ").replace(/\s*-\s*$/, "");
        const archiveLabel = archiveFile.name.replace(/\.(?:rar|zip)$/i, "");
        pdfs.push(new File([extracted], `${archiveLabel} - ${relativeName}`, {
          type: "application/pdf",
          lastModified: extracted.lastModified,
        }));
      }
    } finally {
      await reader.close();
    }
  }

  if (!pdfs.length) throw new Error("Choose PDF files or ZIP/RAR archives containing PDFs.");
  if (ignored) setStatus(`${ignored} unsupported file(s) were skipped.`, true);
  return pdfs;
}

async function handleFileSelection(fileList) {
  if (!fileList || !fileList.length) return;
  const previousCount = state.files.length;
  try {
    setStatus("Adding PDFs and reading selected ZIP/RAR archives...");
    const pdfs = await pdfsFromSelection(fileList);
    loadFiles(pdfs);
    setStatus(`Added ${state.files.length - previousCount} PDF(s). ${state.files.length} total.`);
  } catch (error) {
    setStatus(error.message || "Could not read the selected archive.", true);
  } finally {
    pdfFiles.value = "";
  }
}

function rebuildGroups(fileIds) {
  const previousByLeader = new Map();
  state.groups.forEach((group) => {
    const leaderId = group.fileIds[0];
    if (leaderId == null) return;
    state.groupDetails.set(leaderId, { name: group.name, folder: group.folder });
    previousByLeader.set(leaderId, group);
  });

  const size = groupSize();
  state.groups = [];
  for (let i = 0; i < fileIds.length; i += size) {
    const ids = fileIds.slice(i, i + size);
    const previous = previousByLeader.get(ids[0]);
    const details = state.groupDetails.get(ids[0]) || { name: "", folder: "" };
    state.groups.push({
      id: previous ? previous.id : nextId(),
      name: details.name,
      folder: details.folder,
      fileIds: ids,
    });
  }
}

function saveGroupDetails(group) {
  const leaderId = group.fileIds[0];
  if (leaderId != null) state.groupDetails.set(leaderId, { name: group.name, folder: group.folder });
}

const groupSize = () => Math.max(1, types().length);

function reorderFile(id, targetIndex) {
  const fileIds = arranged().map(({ id: fileId }) => fileId);
  const from = fileIds.indexOf(id);
  if (from < 0) return;

  fileIds.splice(from, 1);
  const to = Math.max(0, Math.min(targetIndex, fileIds.length));
  if (from === to) return;

  snapshot();
  fileIds.splice(to, 0, id);
  rebuildGroups(fileIds);
  invalidate();
  renderBoard();
}

function duplicateFile(id) {
  const source = fileById(id);
  if (!source) return;
  const fileIds = arranged().map(({ id: fileId }) => fileId);
  const sourceIndex = fileIds.indexOf(id);
  if (sourceIndex < 0) return;

  const usedNames = new Set(state.files.map((file) => file.name.toLowerCase()));
  const extensionIndex = source.name.lastIndexOf(".");
  const stem = extensionIndex > 0 ? source.name.slice(0, extensionIndex) : source.name;
  const extension = extensionIndex > 0 ? source.name.slice(extensionIndex) : "";
  let copyNumber = 1;
  let copyName = "";
  do {
    copyName = `${stem} (copy ${copyNumber})${extension}`;
    copyNumber += 1;
  } while (usedNames.has(copyName.toLowerCase()));

  const copy = new File([source.file], copyName, {
    type: source.file.type || "application/pdf",
    lastModified: source.file.lastModified,
  });
  const copyEntry = { id: nextId(), file: copy, name: copyName, url: URL.createObjectURL(copy) };
  state.files.push(copyEntry);
  let insertIndex = sourceIndex + 1;
  const copyPrefix = `${stem} (copy `.toLowerCase();
  for (let index = sourceIndex + 1; index < fileIds.length; index += 1) {
    const candidate = fileById(fileIds[index]).name.toLowerCase();
    if (candidate.startsWith(copyPrefix) && candidate.endsWith(extension.toLowerCase())) insertIndex = index + 1;
  }
  fileIds.splice(insertIndex, 0, copyEntry.id);
  state.selectedId = copyEntry.id;
  clearUndoHistory();
  updateFileHint();
  rebuildGroups(fileIds);
  invalidate();
  renderBoard();
  setStatus(`Duplicated as ${copyName}.`);
}

function removeFile(id) {
  const removed = fileById(id);
  if (!removed) return;
  const fileIds = arranged().map(({ id: fileId }) => fileId);
  const removedIndex = fileIds.indexOf(id);
  if (removedIndex < 0) return;

  const { group } = locate(id);
  if (group && group.fileIds[0] === id && group.fileIds.length > 1) {
    state.groupDetails.set(group.fileIds[1], { name: group.name, folder: group.folder });
  }
  fileIds.splice(removedIndex, 1);
  state.files = state.files.filter((file) => file.id !== id);
  state.groupDetails.delete(id);
  URL.revokeObjectURL(removed.url);
  updateFileHint();
  if (state.selectedId === id) {
    state.selectedId = fileIds[Math.min(removedIndex, fileIds.length - 1)] ?? null;
  }

  clearUndoHistory();
  rebuildGroups(fileIds);
  if (state.selectedId == null) {
    frame.removeAttribute("src");
    delete frame.dataset.id;
  }
  invalidate();
  renderBoard();
  setStatus(`Removed ${removed.name}.`);
}

pdfFiles.addEventListener("change", () => { handleFileSelection(pdfFiles.files); });
const dropzone = $("dropzone");
["dragenter", "dragover"].forEach((evt) => dropzone.addEventListener(evt, (e) => {
  if (e.dataTransfer && [...e.dataTransfer.types].includes("Files")) { e.preventDefault(); dropzone.classList.add("dragover"); }
}));
["dragleave", "drop"].forEach((evt) => dropzone.addEventListener(evt, () => dropzone.classList.remove("dragover")));
dropzone.addEventListener("drop", (e) => {
  if (!e.dataTransfer || !e.dataTransfer.files.length) return;
  e.preventDefault();
  handleFileSelection(e.dataTransfer.files);
});

$("copyNamesToFolders").addEventListener("click", () => {
  snapshot();
  state.groups.forEach((g) => {
    g.folder = g.name;
    saveGroupDetails(g);
  });
  invalidate();
  renderBoard();
});
$("pasteGroupNames").addEventListener("click", async () => {
  if (!state.groups.length) return setStatus("Choose PDFs first so the page can create filename fields.", true);
  try {
    const text = await navigator.clipboard.readText();
    const names = text.replace(/^\uFEFF/, "").split(/\r?\n/).map((n) => n.trim()).filter(Boolean);
    if (names.length !== state.groups.length) {
      return setStatus(`Copied ${names.length} name(s), but there are ${state.groups.length} group(s). Copy one name per group.`, true);
    }
    snapshot();
    state.groups.forEach((g, i) => {
      g.name = names[i];
      saveGroupDetails(g);
    });
    invalidate();
    renderBoard();
    setStatus(`Pasted ${names.length} name(s) into the groups.`);
  } catch (error) {
    setStatus("Clipboard access was blocked. Allow clipboard permission and try again.", true);
  }
});

/* ---------- board rendering ---------- */
function groupStatus(g) {
  const t = types();
  const n = g.fileIds.length;
  if (!t.length) return { cls: "warn", text: "Add document types" };
  if (n === t.length) return { cls: "ok", text: `${n}/${t.length} complete` };
  if (n < t.length) return { cls: "warn", text: `${n}/${t.length} · missing ${t.slice(n).join(", ")}` };
  return { cls: "warn", text: `${n}/${t.length} · ${n - t.length} extra` };
}

function renderGroupReview(group, container) {
  container.replaceChildren();
  container.hidden = !state.preview;
  if (!state.preview) return;

  const rows = group.fileIds.map((id) => state.rowFor.get(id)).filter(Boolean);
  const ready = rows.length === group.fileIds.length && rows.length > 0 && rows.every(isOk);
  container.append(el("span", `group-review-status ${ready ? "ok" : "warning"}`, ready ? "Ready" : "Review needed"));
}

function refreshGroupReviews() {
  state.groups.forEach((group) => {
    const container = board.querySelector(`.group-card[data-group="${group.id}"] .group-review`);
    if (container) renderGroupReview(group, container);
  });
}

function fileRow(id, gi, pos) {
  const f = fileById(id);
  const type = typeFor(gi, pos);
  const li = el("li", "file-row");
  li.draggable = true;
  li.tabIndex = 0;
  li.dataset.id = id;
  li.setAttribute("aria-label", `${f.name}, ${type}. Use the Up and Down arrow keys to reorder.`);
  if (id === state.selectedId) li.classList.add("selected");
  li.addEventListener("keydown", (e) => {
    if (e.target !== li) return;
    const delta = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
    if (!delta) return;
    const index = arranged().findIndex((item) => item.id === id);
    const target = index + delta;
    if (target < 0 || target >= state.files.length) return;
    e.preventDefault();
    reorderFile(id, target);
    board.querySelector(`.file-row[data-id="${id}"]`)?.focus();
  });

  const grip = el("span", "grip");
  grip.setAttribute("aria-hidden", "true");
  grip.append(iconEl("grip-vertical"));
  const badge = el("span", "type-badge" + (type === "EXTRA" ? " extra" : ""), type);
  const name = el("button", "file-name", f.name);
  name.type = "button";
  name.title = `Preview ${f.name}`;
  name.addEventListener("click", () => selectFile(id));
  const duplicate = iconBtn(`Duplicate ${f.name}`, "copy", () => duplicateFile(id));
  const remove = iconBtn(`Remove ${f.name}`, "trash-2", () => removeFile(id));

  li.append(grip, badge, name, duplicate, remove);
  return li;
}

function groupCard(group, gi) {
  const card = el("section", "group-card");
  card.dataset.group = group.id;
  const head = el("div", "gc-head");
  const title = el("strong", "", `Group ${gi + 1}`);
  head.append(title);
  const st = groupStatus(group);
  head.append(el("span", `pill ${st.cls}`, st.text));

  const review = el("span", "group-review");
  renderGroupReview(group, review);
  head.append(review);
  card.append(head);

  const fields = el("div", "gc-fields");
  const name = el("input", "group-name");
  name.placeholder = "Patient / file name (required)";
  name.setAttribute("aria-label", `Group ${gi + 1} filename`);
  name.value = group.name;
  name.addEventListener("input", () => { group.name = name.value; saveGroupDetails(group); invalidate(); });
  const folder = el("input", "group-folder");
  folder.placeholder = "Folder name (optional)";
  folder.setAttribute("aria-label", `Group ${gi + 1} folder name`);
  folder.value = group.folder;
  folder.addEventListener("input", () => { group.folder = folder.value; saveGroupDetails(group); invalidate(); });
  fields.append(name, folder);
  card.append(fields);

  const ids = group.fileIds;
  const ul = el("ul", "file-list");
  ids.forEach((id, pos) => ul.append(fileRow(id, gi, pos)));
  if (!ids.length) ul.append(el("li", "drop-hint", "Drop here to reorder"));
  card.append(ul);
  return card;
}

function renderBoard() {
  board.classList.toggle("is-empty", !state.files.length);
  board.replaceChildren();
  if (!state.files.length) {
    board.append(el("p", "empty", "Choose PDFs to create groups based on your document order."));
  } else {
    state.groups.forEach((g, gi) => board.append(groupCard(g, gi)));
  }
  renderCounts();
  updateViewer();
}

function revealFileInGroupBoard(id) {
  if (id == null) return;
  requestAnimationFrame(() => {
    const row = board.querySelector(`.file-row[data-id="${id}"]`);
    row?.scrollIntoView({ block: "center", inline: "nearest", behavior: "smooth" });
  });
}

function renderCounts() {
  $("statFiles").textContent = state.files.length;
  $("statGroups").textContent = state.groups.length;
}

/* ---------- drag & drop ---------- */
function clearDropMarks() {
  board.querySelectorAll(".drop-target,.drop-before,.drop-end").forEach((n) => n.classList.remove("drop-target", "drop-before", "drop-end"));
}
function dropIndex(card, y) {
  const rows = [...card.querySelectorAll(".file-row:not(.dragging)")];
  for (let i = 0; i < rows.length; i += 1) {
    const r = rows[i].getBoundingClientRect();
    if (y < r.top + r.height / 2) return { index: i, ref: rows[i] };
  }
  return { index: rows.length, ref: null };
}
let dragPointerX = null;
let dragPointerY = null;
let dragScrollFrame = 0;
const DRAG_SCROLL_EDGE = 120;

function autoScrollWhileDragging() {
  if (state.dragId == null || dragPointerX == null || dragPointerY == null) {
    dragScrollFrame = 0;
    return;
  }
  const workspace = board.closest(".workspace");
  const workspaceBounds = workspace?.getBoundingClientRect();
  const pointerOverWorkspace = workspaceBounds
    && dragPointerX >= workspaceBounds.left
    && dragPointerX <= workspaceBounds.right
    && dragPointerY >= workspaceBounds.top
    && dragPointerY <= workspaceBounds.bottom;
  const workspaceCanScroll = workspace
    && workspace.scrollHeight > workspace.clientHeight
    && getComputedStyle(workspace).overflowY !== "visible";
  const scrollWorkspace = workspaceCanScroll && pointerOverWorkspace;
  const scroller = scrollWorkspace ? workspace : document.scrollingElement;
  const top = scrollWorkspace ? workspaceBounds.top : 0;
  const bottom = scrollWorkspace ? workspaceBounds.bottom : window.innerHeight;
  const edge = Math.min(DRAG_SCROLL_EDGE, (bottom - top) / 2);
  const distanceFromTop = dragPointerY - top;
  const distanceFromBottom = bottom - dragPointerY;
  if (distanceFromTop < edge) {
    const speed = Math.ceil(2 + ((edge - distanceFromTop) / edge) * 14);
    scroller.scrollTop -= speed;
  } else if (distanceFromBottom < edge) {
    const speed = Math.ceil(2 + ((edge - distanceFromBottom) / edge) * 14);
    scroller.scrollTop += speed;
  }
  dragScrollFrame = requestAnimationFrame(autoScrollWhileDragging);
}

function stopDragAutoScroll() {
  dragPointerX = null;
  dragPointerY = null;
  if (dragScrollFrame) cancelAnimationFrame(dragScrollFrame);
  dragScrollFrame = 0;
}

document.addEventListener("dragover", (e) => {
  if (state.dragId == null) return;
  dragPointerX = e.clientX;
  dragPointerY = e.clientY;
  if (!dragScrollFrame) dragScrollFrame = requestAnimationFrame(autoScrollWhileDragging);
});

board.addEventListener("dragstart", (e) => {
  const row = e.target.closest(".file-row");
  if (!row) return;
  state.dragId = Number(row.dataset.id);
  dragPointerX = e.clientX;
  dragPointerY = e.clientY;
  if (!dragScrollFrame) dragScrollFrame = requestAnimationFrame(autoScrollWhileDragging);
  e.dataTransfer.effectAllowed = "move";
  e.dataTransfer.setData("text/plain", row.dataset.id);
  requestAnimationFrame(() => row.classList.add("dragging"));
});
board.addEventListener("dragend", () => {
  state.dragId = null;
  stopDragAutoScroll();
  clearDropMarks();
  board.querySelectorAll(".dragging").forEach((r) => r.classList.remove("dragging"));
});
board.addEventListener("dragover", (e) => {
  if (state.dragId == null) return;
  const card = e.target.closest(".group-card");
  if (!card) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = "move";
  clearDropMarks();
  card.classList.add("drop-target");
  const { ref } = dropIndex(card, e.clientY);
  if (ref) ref.classList.add("drop-before");
  else card.querySelector(".file-list").classList.add("drop-end");
});
board.addEventListener("drop", (e) => {
  if (state.dragId == null) return;
  const card = e.target.closest(".group-card");
  if (!card) return;
  e.preventDefault();
  const { index } = dropIndex(card, e.clientY);
  const targetGi = state.groups.findIndex((group) => String(group.id) === card.dataset.group);
  if (targetGi < 0) return;
  const id = state.dragId;
  const source = locate(id);
  const groupStart = state.groups.slice(0, targetGi).reduce((total, group) => total + group.fileIds.length, 0);
  const startAfterRemoval = groupStart - (source.gi >= 0 && source.gi < targetGi ? 1 : 0);
  state.dragId = null;
  stopDragAutoScroll();
  reorderFile(id, startAfterRemoval + index);
  revealFileInGroupBoard(id);
});

/* ---------- viewer ---------- */
function selectFile(id, opts = {}) {
  state.selectedId = id;
  document.querySelectorAll(".file-row").forEach((n) => n.classList.toggle("selected", Number(n.dataset.id) === id));
  if (opts.reveal) {
    const row = board.querySelector(`.file-row[data-id="${id}"]`);
    if (row) row.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
  updateViewer();
  if (!opts.skipViewerScroll && window.matchMedia("(max-width: 1100px)").matches) {
    $("viewer").scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
}

function updateViewer() {
  const f = fileById(state.selectedId);
  const info = $("viewerInfo");
  if (!f) {
    frame.hidden = true;
    $("viewerEmpty").hidden = false;
    info.hidden = true;
    $("viewerPos").textContent = "Select a PDF to preview it.";
    return;
  }
  if (frame.dataset.id !== String(f.id)) {
    frame.src = `${f.url}#toolbar=1&navpanes=0&view=FitH`;
    frame.dataset.id = f.id;
  }
  frame.hidden = false;
  $("viewerEmpty").hidden = true;
  info.hidden = false;
  const loc = locate(f.id);
  const type = typeFor(loc.gi, loc.pos);
  $("viName").textContent = f.name;
  const badge = $("viType");
  badge.textContent = type;
  badge.classList.toggle("extra", type === "EXTRA");
  $("viGroup").textContent = loc.group ? `Group ${loc.gi + 1}${loc.group.name ? ` – ${loc.group.name}` : ""}` : "Group unavailable";
  const list = arranged();
  $("viewerPos").textContent = `File ${list.findIndex((x) => x.id === f.id) + 1} of ${list.length}`;
}

function step(delta) {
  const list = arranged();
  if (!list.length) return;
  const idx = list.findIndex((x) => x.id === state.selectedId);
  const next = idx < 0 ? list[0] : list[(idx + delta + list.length) % list.length];
  selectFile(next.id, { reveal: true });
}
$("prevFile").addEventListener("click", () => step(-1));
$("nextFile").addEventListener("click", () => step(1));
const expandViewerBtn = $("expandViewer");
toggleViewerBtn.addEventListener("click", () => {
  const hidden = !$("viewer").hidden;
  $("viewer").hidden = hidden;
  $("viewer").closest(".layout").classList.toggle("viewer-hidden", hidden);
  toggleViewerBtn.setAttribute("aria-expanded", String(!hidden));
  const label = hidden ? "Show Preview" : "Hide Preview";
  toggleViewerBtn.dataset.tip = label;
  toggleViewerBtn.title = label;
  toggleViewerBtn.setAttribute("aria-label", label);
  setButtonIcon(toggleViewerBtn, hidden ? "eye" : "eye-off");
  if (hidden) setViewerExpanded(false);
});
$("closeViewer").addEventListener("click", () => toggleViewerBtn.click());
function setViewerExpanded(expanded) {
  $("viewer").classList.toggle("expanded", expanded);
  expandViewerBtn.setAttribute("aria-expanded", String(expanded));
  expandViewerBtn.setAttribute("aria-label", expanded ? "Restore document preview size" : "Expand document preview");
  $("expandViewerLabel").textContent = expanded ? "Shrink" : "Expand";
  setButtonIcon(expandViewerBtn, expanded ? "minimize-2" : "maximize-2");
}
expandViewerBtn.addEventListener("click", () => setViewerExpanded(!$("viewer").classList.contains("expanded")));
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && $("viewer").classList.contains("expanded")) {
    setViewerExpanded(false);
    expandViewerBtn.focus();
    return;
  }
  if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
  if (e.key === "ArrowLeft") { step(-1); e.preventDefault(); }
  else if (e.key === "ArrowRight") { step(1); e.preventDefault(); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { undo(); e.preventDefault(); }
});

/* ---------- preview (server) ---------- */
function invalidate() {
  previewRevision += 1;
  if (state.preview) {
    state.preview = null;
    state.rowFor = new Map();
    $("summary").textContent = "Arrangement changed — run Analyze and preview again.";
  }
  refreshGroupReviews();
  updateDownloadState();
}

function updateSummary() {
  if (!state.preview) return;
  const rows = state.preview.rows;
  const safe = rows.filter(isOk).length;
  $("summary").textContent = `${state.preview.pdf_count} PDF(s) · ${state.preview.group_count} group(s) · ${safe} safe rename(s)`;
}

function updateDownloadState() {
  const safeCount = state.preview ? state.preview.rows.filter(isOk).length : 0;
  downloadBtn.disabled = !state.preview || safeCount === 0;
}

function makeForm() {
  if (!state.files.length) throw new Error("Choose at least one PDF file.");
  const order = types();
  const inputs = orderList.querySelectorAll(".order-item input");
  if (!order.length || order.length !== inputs.length) throw new Error("Enter a document type in each order item.");
  if (new Set(order.map((v) => v.toUpperCase())).size !== order.length) throw new Error("Document types must be unique.");
  if (state.groups.some((g) => !g.name.trim())) throw new Error("Enter a name for every PDF group.");

  // Files are sent in the arranged order so every group is a contiguous range.
  const flat = arranged();
  const form = new FormData();
  flat.forEach(({ id }) => { const f = fileById(id); form.append("pdfs", f.file, f.name); });
  form.append("document_order", order.join(","));
  let cursor = 1;
  const groups = state.groups.map((g) => {
    const start = cursor;
    cursor += g.fileIds.length;
    return { name: g.name, folder: g.folder, start, end: cursor - 1 };
  });
  const assignments = [];
  state.groups.forEach((g, gi) => g.fileIds.forEach(() => assignments.push(gi)));
  form.append("groups", JSON.stringify(groups));
  form.append("assignments", JSON.stringify(assignments));
  form.append("sequence", JSON.stringify(flat.map(({ id }) => fileById(id).name)));
  return form;
}

previewBtn.addEventListener("click", async () => {
  saveOrder();
  invalidate();
  const requestRevision = previewRevision;
  previewBtn.disabled = true;
  setStatus("Analyzing PDFs and group names...");
  try {
    const flat = arranged();
    const form = makeForm();
    const response = await fetch("/api/auto-rename/preview", { method: "POST", body: form });
    const data = await readApiJson(response, "Preview request");
    if (requestRevision !== previewRevision) {
      if (state.files.length) setStatus("Analysis results were discarded because the arrangement changed. Analyze again.", true);
      return;
    }
    if (!response.ok) throw new Error(data.error || "Preview failed.");

    const sameLength = data.rows.length === flat.length;
    const reordered = sameLength && data.rows.some((r, i) => r.old !== fileById(flat[i].id).name);
    state.preview = data;
    state.rowFor = new Map();
    data.rows.forEach((row, i) => {
      const f = sameLength && !reordered ? fileById(flat[i].id) : state.files.find((x) => x.name === row.old);
      if (f) state.rowFor.set(f.id, row);
    });
    refreshGroupReviews();
    updateSummary();
    updateDownloadState();
    const safeCount = data.rows.filter(isOk).length;
    setStatus(safeCount ? "Analysis ready. Check each group's status before downloading." : "No safe rename candidates. Resolve the preview warnings first.", !safeCount);
    $("stepGroups").querySelector(".section-heading").scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (error) {
    setStatus(error.message, true);
  } finally {
    previewBtn.disabled = false;
  }
});

/* ---------- clear / download ---------- */
function clearAll() {
  previewRevision += 1;
  state.files.forEach((f) => URL.revokeObjectURL(f.url));
  pdfFiles.value = "";
  Object.assign(state, { files: [], groups: [], groupDetails: new Map(), selectedId: null, preview: null, rowFor: new Map(), undo: [] });
  undoBtn.disabled = true;
  frame.removeAttribute("src");
  delete frame.dataset.id;
  updateFileHint();
  $("summary").textContent = "Analyze to see proposed filenames and review each group.";
  renderBoard();
  updateDownloadState();
  setStatus("Choose files to get started.");
}
clearBtn.addEventListener("click", clearAll);

function saveGeneratedFile(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return filename;
}

downloadBtn.addEventListener("click", async () => {
  if (downloadBtn.disabled || !state.preview) return;
  downloadBtn.disabled = true;
  $("renameGeneratingModal").showModal();
  setStatus("Creating renamed PDF archive...");
  try {
    const response = await fetch("/api/auto-rename/run", { method: "POST", body: makeForm() });
    if (!response.ok) {
      const data = await readApiJson(response, "Download request");
      throw new Error(data.error || "Could not create the renamed archive.");
    }
    const saved = saveGeneratedFile(await response.blob(), "Renamed_PDFs.zip");
    setStatus(`ZIP saved: ${saved}. The selected originals remain unchanged.`);
  } catch (error) {
    setStatus(error.message, true);
  } finally {
    $("renameGeneratingModal").close();
    updateDownloadState();
  }
});

renderBoard();
