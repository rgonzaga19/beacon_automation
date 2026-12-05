const $ = (id) => document.getElementById(id);
const usersBody = $("usersBody");
const searchInput = $("searchInput");
const summary = $("summary");
const errorNode = $("error");
const previousBtn = $("previousBtn");
const nextBtn = $("nextBtn");
const pageLabel = $("pageLabel");
const deleteDialog = $("deleteDialog");
const deleteEmailInput = $("deleteEmailInput");
const confirmDeleteBtn = $("confirmDeleteBtn");
const deleteTargetEmail = $("deleteTargetEmail");
const drawer = $("drawer");
const scrim = $("scrim");
const drawerBody = $("drawerBody");

const state = {
  page: 1,
  pages: 1,
  perPage: 25,
  total: 0,
  stats: null,
  q: "",
  users: [],
  filter: "all",
  sort: { key: null, dir: "asc" },
  selectedId: null,
  loaded: false,
  loadedAt: null,
  autoTimer: null,
};
let reqSeq = 0;
let pendingDeleteUser = null;
let liveOnlineUserIds = null;
let searchTimer = null;

/* ---------- helpers ---------- */
function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}
function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}
function relTime(value) {
  if (!value) return "";
  const t = new Date(value).getTime();
  if (Number.isNaN(t)) return "";
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return "just now";
  if (s < 0) return "just now";
  const steps = [[60, 1, "m"], [3600, 60, "m"], [86400, 3600, "h"], [2592000, 86400, "d"], [31536000, 2592000, "mo"]];
  for (const [limit, div, label] of steps) {
    if (s < limit) return `${Math.max(1, Math.floor(s / div))}${label} ago`;
  }
  return `${Math.floor(s / 31536000)}y ago`;
}
function displayName(u) { return u.display_name || u.profile_name || "Name not set"; }
function initials(u) {
  const src = (u.display_name || u.profile_name || u.email || "?").trim();
  const parts = src.split(/[\s@._-]+/).filter(Boolean);
  return ((parts[0]?.[0] || "?") + (parts[1]?.[0] || "")).toUpperCase();
}
function avatar(u, large = false) {
  let h = 0;
  for (const c of String(u.email || u.id)) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `<span class="avatar${large ? " lg" : ""}" style="background:hsl(${h} 60% 50% / .22)">${escapeHtml(initials(u))}</span>`;
}
const roleLabel = (r) => ({ admin: "Admin", subscriber: "Subscriber", member: "Member" })[r] || r || "—";
const isOnline = (u) => (liveOnlineUserIds ? liveOnlineUserIds.has(Number(u.id)) : Boolean(u.is_online));
const isPending = (u) => u.upgrade_request && u.upgrade_request.status === "pending";

function toast(message, type = "success") {
  const node = document.createElement("div");
  node.className = `toast ${type === "error" ? "error" : ""}`;
  node.textContent = message;
  $("toasts").appendChild(node);
  setTimeout(() => node.remove(), type === "error" ? 6000 : 3500);
}
function showError(message) { errorNode.textContent = message; errorNode.style.display = "block"; }
function hideError() { errorNode.style.display = "none"; }

function confirmAction({ title, message, okText = "Confirm", danger = false }) {
  return new Promise((resolve) => {
    const dlg = $("confirmDialog");
    $("confirmTitle").textContent = title;
    $("confirmMessage").textContent = message;
    const ok = $("confirmOk");
    ok.textContent = okText;
    ok.className = `btn ${danger ? "danger-fill" : "primary"}`;
    let result = false;
    const onSubmit = (e) => { e.preventDefault(); result = true; dlg.close(); };
    const onCancel = () => dlg.close();
    const onClose = () => {
      $("confirmForm").removeEventListener("submit", onSubmit);
      $("confirmCancel").removeEventListener("click", onCancel);
      dlg.removeEventListener("close", onClose);
      resolve(result);
    };
    $("confirmForm").addEventListener("submit", onSubmit);
    $("confirmCancel").addEventListener("click", onCancel);
    dlg.addEventListener("close", onClose);
    dlg.showModal();
  });
}

/* ---------- derived data ---------- */
const FILTERS = [
  ["all", "All", () => true],
  ["online", "Online", (u) => isOnline(u)],
  ["offline", "Offline", (u) => !isOnline(u)],
  ["admin", "Admins", (u) => u.role === "admin"],
  ["subscriber", "Subscribers", (u) => u.role === "subscriber"],
  ["member", "Members", (u) => u.role === "member"],
  ["beacon", "Beacon connected", (u) => u.beacon_connected],
  ["inactive", "Inactive", (u) => !u.is_active],
  ["pending", "Pending requests", isPending],
];
const SORTERS = {
  user: (u) => displayName(u).toLowerCase(),
  presence: (u) => (isOnline(u) ? 0 : 1),
  role: (u) => ({ admin: 0, subscriber: 1, member: 2 })[u.role] ?? 3,
  beacon: (u) => (u.beacon_connected ? 0 : 1),
  created_at: (u) => new Date(u.created_at).getTime() || 0,
  updated_at: (u) => new Date(u.updated_at).getTime() || 0,
};
function visibleUsers() {
  const f = FILTERS.find((x) => x[0] === state.filter) || FILTERS[0];
  let list = state.users.filter(f[2]);
  const { key, dir } = state.sort;
  if (key && SORTERS[key]) {
    const get = SORTERS[key];
    list = [...list].sort((a, b) => {
      const x = get(a), y = get(b);
      return (x < y ? -1 : x > y ? 1 : 0) * (dir === "asc" ? 1 : -1);
    });
  }
  return list;
}

/* ---------- rendering ---------- */
function renderStats() {
  const counts = state.stats?.counts;
  const onlineCount = liveOnlineUserIds
    ? liveOnlineUserIds.size
    : (counts?.online ?? state.users.filter(isOnline).length);
  const total = counts?.all ?? state.total;
  const admins = counts?.admin ?? state.users.filter((u) => u.role === "admin").length;
  const beaconConnected = counts?.beacon ?? state.users.filter((u) => u.beacon_connected).length;
  const pending = counts?.pending ?? state.users.filter(isPending).length;
  const cards = [
    ["all", "Total accounts", total, "across all accounts"],
    ["online", "Online now", onlineCount, liveOnlineUserIds ? "live" : "all accounts"],
    ["admin", "Admins", admins, "all accounts"],
    ["beacon", "Beacon connected", beaconConnected, "all accounts"],
    ["pending", "Pending requests", pending, pending ? "needs review" : "all clear"],
  ];
  $("stats").innerHTML = cards.map(([key, label, value, hint]) =>
    `<button type="button" class="stat ${state.filter === key && key !== "all" ? "active" : ""} ${key === "pending" && pending ? "attention" : ""}" data-filter="${key}">
      <span class="label">${label}</span><span class="value">${value}</span><span class="hint">${hint}</span></button>`).join("");
}

function filterCount(key, test) {
  const counts = state.stats?.counts;
  if (key === "online" && liveOnlineUserIds) return liveOnlineUserIds.size;
  if (key === "offline" && liveOnlineUserIds && counts) {
    return Math.max(0, counts.all - liveOnlineUserIds.size);
  }
  return counts?.[key] ?? state.users.filter(test).length;
}

function renderChips() {
  $("chips").innerHTML = FILTERS.map(([key, label, test]) => {
    const count = filterCount(key, test);
    return `<button type="button" class="chip ${state.filter === key ? "active" : ""}" data-filter="${key}" role="tab" aria-selected="${state.filter === key}">${label}<span class="count">${count}</span></button>`;
  }).join("");
}

function renderQueue() {
  const pending = state.stats?.pending_requests || state.users.filter(isPending).map((u) => ({
    id: u.upgrade_request.id,
    user_id: u.id,
    display_name: displayName(u),
    email: u.email,
  }));
  const badge = $("queueCount");
  badge.hidden = !pending.length;
  badge.textContent = pending.length;
  $("queue").innerHTML = pending.length
    ? pending.map((request) => {
      const canOpen = state.users.some((u) => String(u.id) === String(request.user_id));
      return `<div class="queue-item">
        <div class="who" ${canOpen ? `data-open="${request.user_id}"` : ""}>${avatar({ id: request.user_id, email: request.email })}<div class="identity"><strong>${escapeHtml(request.display_name || "Name not set")}</strong><span>${escapeHtml(request.email)}</span></div></div>
        <div class="actions">
          <button class="btn sm good accept-request-btn" type="button" data-request-id="${request.id}">Accept</button>
          <button class="btn sm bad decline-request-btn" type="button" data-request-id="${request.id}">Decline</button>
        </div></div>`;
    }).join("")
    : '<div class="queue-empty">No pending requests 🎉</div>';
}

function requestCell(u) {
  const r = u.upgrade_request;
  if (!r) return '<span class="pill">—</span>';
  const cls = r.status === "pending" ? "warn" : r.status === "accepted" ? "good" : "bad";
  const actions = r.status === "pending"
    ? `<div class="request-actions"><button class="btn sm good accept-request-btn" type="button" data-request-id="${r.id}">Accept</button><button class="btn sm bad decline-request-btn" type="button" data-request-id="${r.id}">Decline</button></div>`
    : "";
  return `<span class="pill ${cls}">${escapeHtml(r.status)}</span>${actions}`;
}

function dateCell(value) {
  return `<span class="date" title="${escapeHtml(formatDate(value))}">${escapeHtml(formatDate(value))}<small>${escapeHtml(relTime(value))}</small></span>`;
}

function renderTable() {
  const list = visibleUsers();
  if (!state.loaded) return;
  if (!list.length) {
    const filtered = state.filter !== "all";
    usersBody.innerHTML = `<tr><td colspan="9" class="empty"><strong>${filtered ? "No users in this view" : "No users match this search."}</strong>${filtered ? '<button class="btn sm" type="button" id="clearFilterBtn">Clear filter</button>' : "Try a different name or email."}</td></tr>`;
    return;
  }
  usersBody.innerHTML = list.map((u) => {
    const on = isOnline(u);
    return `<tr data-id="${u.id}" class="${String(u.id) === String(state.selectedId) ? "selected" : ""}">
      <td><div class="user-cell">${avatar(u)}<div class="identity"><strong>${escapeHtml(displayName(u))}</strong><span>${escapeHtml(u.email)}</span></div></div></td>
      <td><span class="pill online-status ${on ? "good" : ""}" data-user-id="${u.id}"><span class="dot"></span><span class="txt">${on ? "Online" : "Offline"}</span></span></td>
      <td><span class="pill ${u.is_active ? "good" : "bad"}">${u.is_active ? "Active" : "Inactive"}</span></td>
      <td><select class="role-select" data-user-id="${u.id}" aria-label="Role for ${escapeHtml(u.email)}" ${u.can_change_role ? "" : "disabled"}>
        ${["admin", "subscriber", "member"].map((r) => `<option value="${r}" ${u.role === r ? "selected" : ""}>${roleLabel(r)}</option>`).join("")}
      </select></td>
      <td><span class="pill ${u.beacon_connected ? "good" : ""}">${u.beacon_connected ? `Connected · ${escapeHtml(u.beacon_server || "Beacon")}` : "Not connected"}</span></td>
      <td>${dateCell(u.created_at)}</td>
      <td>${dateCell(u.updated_at)}</td>
      <td class="upgrade-request-cell">${requestCell(u)}</td>
      <td><div class="row-actions">
        <button class="btn sm details-btn" type="button" data-user-id="${u.id}">Details</button>
        <button class="btn sm bad delete-user-btn" type="button" data-user-id="${u.id}" data-user-email="${escapeHtml(u.email)}" ${u.can_delete ? "" : "disabled"} title="${u.can_delete ? "Delete this account" : "You cannot delete your own account or the last active administrator."}">Delete</button>
      </div></td>
    </tr>`;
  }).join("");
}

function renderSortHeaders() {
  document.querySelectorAll("th.sortable").forEach((th) => {
    const active = state.sort.key === th.dataset.sort;
    th.classList.toggle("sorted", active);
    th.querySelector(".arrow").textContent = active ? (state.sort.dir === "asc" ? "↑" : "↓") : "↕";
  });
}

function renderPager() {
  const shown = visibleUsers().length;
  const start = state.total ? (state.page - 1) * state.perPage + 1 : 0;
  const end = (state.page - 1) * state.perPage + state.users.length;
  summary.textContent = state.loaded
    ? `Showing ${shown === state.users.length ? `${start}–${end}` : `${shown} of ${state.users.length} loaded`} · ${state.total} account${state.total === 1 ? "" : "s"}`
    : "Loading users…";
  pageLabel.textContent = `Page ${state.page} of ${state.pages}`;
  previousBtn.disabled = state.page <= 1;
  nextBtn.disabled = state.page >= state.pages;
  $("syncedLabel").textContent = state.loadedAt ? `Synced ${state.loadedAt.toLocaleTimeString(undefined, { timeStyle: "short" })}` : "Not synced yet";
}

function renderDrawer() {
  const u = state.users.find((x) => String(x.id) === String(state.selectedId));
  if (!u) { drawerBody.innerHTML = '<div class="empty"><strong>User not on this page</strong>Reload or search to find them again.</div>'; return; }
  const on = isOnline(u);
  const r = u.upgrade_request;
  drawerBody.innerHTML = `
    <div class="profile">${avatar(u, true)}<div><h3>${escapeHtml(displayName(u))}</h3><div class="email">${escapeHtml(u.email)}</div></div></div>
    <div class="profile-pills">
      <span class="pill ${on ? "good" : ""}"><span class="dot"></span>${on ? "Online" : "Offline"}</span>
      <span class="pill ${u.is_active ? "good" : "bad"}">${u.is_active ? "Active" : "Inactive"}</span>
      <span class="pill ${u.beacon_connected ? "good" : ""}">${u.beacon_connected ? "Beacon connected" : "No Beacon"}</span>
    </div>
    <div class="profile-pills"><button class="btn sm" type="button" id="copyEmailBtn">Copy email</button></div>
    <div class="section-title">Role</div>
    <select class="role-select drawer-role" style="width:100%;min-height:38px" data-user-id="${u.id}" ${u.can_change_role ? "" : "disabled"}>
      ${["admin", "subscriber", "member"].map((x) => `<option value="${x}" ${u.role === x ? "selected" : ""}>${roleLabel(x)}</option>`).join("")}
    </select>
    ${u.can_change_role ? "" : '<p class="privacy-note" style="margin-top:6px">You can’t change this account’s role.</p>'}
    <div class="section-title">Account</div>
    <div class="kv">
      <div class="k">User ID</div><div class="v">${escapeHtml(u.id)}</div>
      <div class="k">Beacon server</div><div class="v">${u.beacon_connected ? escapeHtml(u.beacon_server || "Beacon") : "Not connected"}</div>
      <div class="k">Joined</div><div class="v">${escapeHtml(formatDate(u.created_at))}<br><small>${escapeHtml(relTime(u.created_at))}</small></div>
      <div class="k">Last updated</div><div class="v">${escapeHtml(formatDate(u.updated_at))}<br><small>${escapeHtml(relTime(u.updated_at))}</small></div>
    </div>
    <div class="section-title">Upgrade request</div>
    ${r ? `<span class="pill ${r.status === "pending" ? "warn" : r.status === "accepted" ? "good" : "bad"}">${escapeHtml(r.status)}</span>
      ${r.status === "pending" ? `<div class="request-actions"><button class="btn sm good accept-request-btn" type="button" data-request-id="${r.id}">Accept</button><button class="btn sm bad decline-request-btn" type="button" data-request-id="${r.id}">Decline</button></div>` : ""}`
      : '<span class="privacy-note">No request from this user.</span>'}
    <div class="danger-zone">
      <div class="section-title" style="margin-top:0">Danger zone</div>
      <p>Deleting removes the app account, saved settings, and automation job history. Beacon records are not affected.</p>
      <button class="btn bad delete-user-btn" type="button" data-user-id="${u.id}" data-user-email="${escapeHtml(u.email)}" ${u.can_delete ? "" : "disabled"}>Delete account…</button>
    </div>`;
}

function render() {
  renderStats();
  renderChips();
  renderQueue();
  renderSortHeaders();
  renderTable();
  renderPager();
  if (state.selectedId != null && drawer.classList.contains("open")) renderDrawer();
}

/* ---------- data ---------- */
function setBusy(on) { $("toolbar").classList.toggle("busy", on); }
function showSkeleton() {
  usersBody.innerHTML = Array.from({ length: 6 }, () => `<tr class="skeleton">${'<td><i></i></td>'.repeat(9)}</tr>`).join("");
}

async function loadUsers({ silent = false } = {}) {
  const seq = ++reqSeq;
  setBusy(true);
  hideError();
  if (!silent && !state.loaded) showSkeleton();
  try {
    const params = new URLSearchParams({ page: String(state.page), per_page: String(state.perPage), q: state.q });
    const response = await fetch(`${API_BASE}/api/admin/users?${params}`);
    const payload = await response.json();
    if (seq !== reqSeq) return;
    if (!response.ok) throw new Error(payload.error || "Could not load user accounts.");
    state.users = payload.users || [];
    state.total = payload.total ?? state.users.length;
    state.pages = payload.pages || 1;
    state.page = payload.page || state.page;
    state.loaded = true;
    state.loadedAt = new Date();
    if (!state.users.length && state.page > 1) { state.page -= 1; return loadUsers({ silent }); }
    render();
    await loadOverview();
  } catch (error) {
    if (seq !== reqSeq) return;
    showError(error.message || String(error));
    if (!state.loaded) {
      usersBody.innerHTML = '<tr><td colspan="9" class="empty"><strong>User directory unavailable</strong>Check your connection and press Refresh.</td></tr>';
      summary.textContent = "Could not load users";
    }
  } finally {
    if (seq === reqSeq) setBusy(false);
  }
}

let statsReqSeq = 0;
async function loadOverview() {
  const seq = ++statsReqSeq;
  try {
    const stats = await api("/api/admin/users/stats");
    if (seq !== statsReqSeq) return;
    state.stats = stats;
    renderStats();
    renderChips();
    renderQueue();
  } catch (error) {
    if (seq !== statsReqSeq) return;
    showError(error.message || String(error));
  }
}

async function api(path, options) {
  const response = await fetch(`${API_BASE}${path}`, options);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || "Request failed.");
  return payload;
}

async function changeRole(userId, role) {
  const user = state.users.find((u) => String(u.id) === String(userId));
  const ok = await confirmAction({
    title: "Change role",
    message: role === "admin"
      ? `Promote ${user?.email || "this account"} to Admin? Admins can manage other user roles.`
      : `Change ${user?.email || "this account"} to ${roleLabel(role)}?`,
    okText: role === "admin" ? "Promote to Admin" : "Change role",
  });
  if (!ok) { render(); return; }
  try {
    await api(`/api/admin/users/${encodeURIComponent(userId)}/role`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ role }),
    });
    await loadUsers({ silent: true });
    toast(`Role updated to ${roleLabel(role)}.`);
  } catch (error) {
    await loadUsers({ silent: true });
    toast(error.message || String(error), "error");
  }
}

async function reviewUpgradeRequest(requestId, decision) {
  const action = decision === "accepted" ? "accept" : "decline";
  const ok = await confirmAction({
    title: `${action === "accept" ? "Accept" : "Decline"} request`,
    message: `Are you sure you want to ${action} this access request?`,
    okText: action === "accept" ? "Accept" : "Decline",
    danger: action === "decline",
  });
  if (!ok) return;
  try {
    await api(`/api/admin/upgrade-requests/${encodeURIComponent(requestId)}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ decision }),
    });
    await loadUsers({ silent: true });
    toast(`Upgrade request ${decision}.`);
  } catch (error) {
    await loadUsers({ silent: true });
    toast(error.message || String(error), "error");
  }
}

/* ---------- drawer ---------- */
function openDrawer(id) {
  state.selectedId = id;
  renderDrawer();
  drawer.classList.add("open");
  scrim.classList.add("open");
  drawer.setAttribute("aria-hidden", "false");
  usersBody.querySelectorAll("tr").forEach((tr) => tr.classList.toggle("selected", tr.dataset.id === String(id)));
  $("closeDrawerBtn").focus();
}
function closeDrawer() {
  drawer.classList.remove("open");
  scrim.classList.remove("open");
  drawer.setAttribute("aria-hidden", "true");
  state.selectedId = null;
  usersBody.querySelectorAll("tr.selected").forEach((tr) => tr.classList.remove("selected"));
}

/* ---------- delete ---------- */
function startDelete(id, email) {
  pendingDeleteUser = { id, email };
  deleteTargetEmail.textContent = email;
  deleteEmailInput.value = "";
  confirmDeleteBtn.disabled = true;
  deleteDialog.showModal();
  deleteEmailInput.focus();
}
deleteEmailInput.addEventListener("input", () => {
  confirmDeleteBtn.disabled = !pendingDeleteUser
    || deleteEmailInput.value.trim().toLowerCase() !== pendingDeleteUser.email.toLowerCase();
});
$("cancelDeleteBtn").addEventListener("click", () => { deleteDialog.close(); pendingDeleteUser = null; });
$("deleteForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!pendingDeleteUser || confirmDeleteBtn.disabled) return;
  confirmDeleteBtn.disabled = true;
  confirmDeleteBtn.textContent = "Deleting…";
  try {
    await api(`/api/admin/users/${encodeURIComponent(pendingDeleteUser.id)}`, { method: "DELETE" });
    deleteDialog.close();
    pendingDeleteUser = null;
    closeDrawer();
    await loadUsers({ silent: true });
    toast("User account deleted.");
  } catch (error) {
    deleteDialog.close();
    pendingDeleteUser = null;
    await loadUsers({ silent: true });
    toast(error.message || String(error), "error");
  } finally {
    confirmDeleteBtn.textContent = "Delete account";
  }
});

/* ---------- export ---------- */
function csvCell(v) {
  let s = String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
}
function exportCsv() {
  const rows = visibleUsers();
  if (!rows.length) { toast("Nothing to export.", "error"); return; }
  const head = ["Name", "Email", "Role", "Active", "Online", "Beacon", "Beacon server", "Joined", "Updated", "Upgrade request"];
  const lines = [head, ...rows.map((u) => [displayName(u), u.email, u.role, u.is_active ? "yes" : "no", isOnline(u) ? "yes" : "no", u.beacon_connected ? "yes" : "no", u.beacon_server || "", u.created_at || "", u.updated_at || "", u.upgrade_request?.status || ""])]
    .map((r) => r.map(csvCell).join(",")).join("\n");
  const url = URL.createObjectURL(new Blob([lines], { type: "text/csv;charset=utf-8" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: `users-page-${state.page}.csv` });
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
  toast(`Exported ${rows.length} user${rows.length === 1 ? "" : "s"}.`);
}

/* ---------- live presence ---------- */
function updateOnlineStatuses(users = []) {
  liveOnlineUserIds = new Set(users.map((user) => Number(user.id)));
  if (state.filter === "online" || state.filter === "offline" || state.sort.key === "presence") { render(); return; }
  usersBody.querySelectorAll(".online-status").forEach((status) => {
    const on = liveOnlineUserIds.has(Number(status.dataset.userId));
    status.classList.toggle("good", on);
    status.querySelector(".txt").textContent = on ? "Online" : "Offline";
  });
  renderStats();
  renderChips();
  if (drawer.classList.contains("open")) renderDrawer();
}

/* ---------- events ---------- */
searchInput.addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { state.q = searchInput.value.trim(); state.page = 1; loadUsers({ silent: true }); }, 300);
});
searchInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") { clearTimeout(searchTimer); state.q = searchInput.value.trim(); state.page = 1; loadUsers({ silent: true }); }
});
$("refreshBtn").addEventListener("click", () => loadUsers({ silent: true }));
$("exportBtn").addEventListener("click", exportCsv);
$("perPageSelect").addEventListener("change", (e) => { state.perPage = Number(e.target.value); state.page = 1; loadUsers({ silent: true }); });
previousBtn.addEventListener("click", () => { if (state.page > 1) { state.page -= 1; loadUsers({ silent: true }); } });
nextBtn.addEventListener("click", () => { if (state.page < state.pages) { state.page += 1; loadUsers({ silent: true }); } });

$("densityBtn").addEventListener("click", (e) => {
  const on = e.currentTarget.getAttribute("aria-pressed") !== "true";
  e.currentTarget.setAttribute("aria-pressed", String(on));
  $("usersTable").classList.toggle("compact", on);
  try { localStorage.setItem("users.compact", on ? "1" : "0"); } catch (_) {}
});
$("autoBtn").addEventListener("click", (e) => {
  const on = e.currentTarget.getAttribute("aria-pressed") !== "true";
  e.currentTarget.setAttribute("aria-pressed", String(on));
  clearInterval(state.autoTimer);
  if (on) { state.autoTimer = setInterval(() => { if (!document.hidden) loadUsers({ silent: true }); }, 30000); toast("Auto-refresh on (every 30s)."); }
  else toast("Auto-refresh off.");
});

function setFilter(key) {
  state.filter = state.filter === key && key !== "all" ? "all" : key;
  render();
}
$("chips").addEventListener("click", (e) => { const b = e.target.closest("[data-filter]"); if (b) setFilter(b.dataset.filter); });
$("stats").addEventListener("click", (e) => { const b = e.target.closest("[data-filter]"); if (b) setFilter(b.dataset.filter); });

document.querySelector("thead").addEventListener("click", (e) => {
  const th = e.target.closest("th.sortable");
  if (!th) return;
  const key = th.dataset.sort;
  if (state.sort.key !== key) state.sort = { key, dir: "asc" };
  else if (state.sort.dir === "asc") state.sort.dir = "desc";
  else state.sort = { key: null, dir: "asc" };
  render();
});

function handleActionClicks(event) {
  const review = event.target.closest(".accept-request-btn, .decline-request-btn");
  if (review) {
    reviewUpgradeRequest(review.dataset.requestId, review.classList.contains("accept-request-btn") ? "accepted" : "declined");
    return true;
  }
  const del = event.target.closest(".delete-user-btn");
  if (del) { if (!del.disabled) startDelete(del.dataset.userId, del.dataset.userEmail); return true; }
  return false;
}

usersBody.addEventListener("click", (event) => {
  if (event.target.closest("#clearFilterBtn")) { state.filter = "all"; render(); return; }
  if (event.target.closest(".role-select")) return;
  if (handleActionClicks(event)) return;
  const row = event.target.closest("tr[data-id]");
  if (row) openDrawer(row.dataset.id);
});
usersBody.addEventListener("change", (event) => {
  const select = event.target.closest(".role-select");
  if (select) changeRole(select.dataset.userId, select.value);
});
$("queue").addEventListener("click", (event) => {
  if (handleActionClicks(event)) return;
  const who = event.target.closest("[data-open]");
  if (who) openDrawer(who.dataset.open);
});
drawerBody.addEventListener("click", (event) => {
  if (event.target.closest("#copyEmailBtn")) {
    const u = state.users.find((x) => String(x.id) === String(state.selectedId));
    if (u && navigator.clipboard) navigator.clipboard.writeText(u.email).then(() => toast("Email copied."), () => toast("Could not copy.", "error"));
    return;
  }
  handleActionClicks(event);
});
drawerBody.addEventListener("change", (event) => {
  const select = event.target.closest(".drawer-role");
  if (select) changeRole(select.dataset.userId, select.value);
});
$("closeDrawerBtn").addEventListener("click", closeDrawer);
scrim.addEventListener("click", closeDrawer);
document.addEventListener("keydown", (e) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || "");
  if (e.key === "/" && !typing && !document.querySelector("dialog[open]")) { e.preventDefault(); searchInput.focus(); }
  if (e.key === "Escape" && drawer.classList.contains("open") && !document.querySelector("dialog[open]")) closeDrawer();
});

if (typeof io === "function") {
  const socket = io(window.location.origin, { transports: ["websocket", "polling"] });
  socket.on("dashboard_online_users", (payload) => updateOnlineStatuses(payload?.users || []));
}

try {
  if (localStorage.getItem("users.compact") === "1") {
    $("densityBtn").setAttribute("aria-pressed", "true");
    $("usersTable").classList.add("compact");
  }
} catch (_) {}

loadUsers();