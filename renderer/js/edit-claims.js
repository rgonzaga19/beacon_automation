const lookupForm = document.getElementById("lookupForm");
const transmittalInput = document.getElementById("transmittalInput");
const lookupButton = document.getElementById("lookupButton");
const summary = document.getElementById("summary");
const claimsBody = document.getElementById("claimsBody");
const claimsSort = document.getElementById("claimsSort");
const selectAllClaims = document.getElementById("selectAllClaims");
const selectionHeaderLabel = document.getElementById("selectionHeaderLabel");
const selectionHeaderCount = document.getElementById("selectionHeaderCount");
const selectedCount = document.getElementById("selectedCount");
const stopAutomationButton = document.getElementById("stopAutomationButton");
const resubmitAllButton = document.getElementById("resubmitAllButton");
const batchActionButtons = Array.from(document.querySelectorAll(".page-toolbar .solid-btn"))
  .filter((button) => button !== stopAutomationButton);
const claimEditor = document.getElementById("claimEditor");
const editorPatientNameText = document.getElementById("editorPatientNameText");
const editorTransmittal = document.getElementById("editorTransmittal");
const editorTransmittalRemarks = document.getElementById("editorTransmittalRemarks");
const editorTransmittalRemarksCard = document.getElementById("editorTransmittalRemarksCard");
const editorAdmissionDate = document.getElementById("editorAdmissionDate");
const editorDischargeDate = document.getElementById("editorDischargeDate");
const transmitAllButton = document.getElementById("transmitAllButton");
const transmitAllStatus = document.getElementById("transmitAllStatus");
window.BeabotsIcons?.hydrate(document);
const validateAllButton = document.getElementById("validateAllButton");
const finalizeAllButton = document.getElementById("finalizeAllButton");
let activeEditClaim = null;
let courseInWardRowIndex = 0;
let editorDirty = false;
let editorLoading = false;
let editorLoaded = false;
let batchStopRequested = false;
window.addEventListener("message", (event) => {
  if (event.origin !== window.location.origin || event.source !== window.parent || event.data?.type !== "workspace-claim-search") return;
  const query = String(event.data.query || "").trim();
  if (!query) return;
  transmittalInput.value = query;
  lookupForm.requestSubmit();
});

function patientSurname(name) {
  const normalized = String(name || "").trim().replace(/\s+/g, " ");
  if (!normalized) return "";
  if (normalized.includes(",")) return normalized.split(",", 1)[0].trim();
  const parts = normalized.split(" ");
  if (parts.length < 2) return parts[0];
  if (["JR", "JR.", "SR", "SR.", "II", "III", "IV"].includes(parts.at(-1).toUpperCase())) parts.pop();
  return parts.at(-1);
}

function sortClaimRows() {
  const direction = claimsSort.value;
  const rows = Array.from(claimsBody.querySelectorAll("tr[data-claim-row]"));
  if (!direction) {
    rows.sort((a, b) => Number(a.dataset.originalOrder) - Number(b.dataset.originalOrder));
  } else {
    const multiplier = direction === "surname-desc" ? -1 : 1;
    rows.sort((a, b) => multiplier * a.dataset.patientSurname.localeCompare(b.dataset.patientSurname, undefined, { sensitivity: "base" })
      || Number(a.dataset.originalOrder) - Number(b.dataset.originalOrder));
  }
  rows.forEach((row) => claimsBody.append(row));
}

claimsSort.addEventListener("change", sortClaimRows);

function setToolbarLoading(button, loading) {
  button.classList.toggle("is-loading", loading);
  if (loading) button.setAttribute("aria-busy", "true");
  else button.removeAttribute("aria-busy");
}

function setEditorButtonLabel(button, label) {
  const labelElement = button.querySelector("[data-button-label]") || button.querySelector("span");
  if (labelElement) labelElement.textContent = label;
  else button.textContent = label;
}

function updateSelectionControls() {
  const rows = Array.from(claimsBody.querySelectorAll("tr[data-claim-row]"));
  const selectedRows = rows.filter((row) => row.classList.contains("selected"));
  selectedCount.textContent = String(selectedRows.length);
  selectAllClaims.checked = rows.length > 0 && selectedRows.length === rows.length;
  selectAllClaims.indeterminate = selectedRows.length > 0 && selectedRows.length < rows.length;
  selectAllClaims.disabled = rows.length === 0;
  selectionHeaderLabel.textContent = selectAllClaims.checked ? "All selected" : "Select all";
  selectionHeaderCount.textContent = `${selectedRows.length} selected`;
  batchActionButtons.forEach((button) => {
    button.disabled = selectedRows.length === 0;
  });
  validateAllButton.disabled = !getClaimsForEligibilityValidation().length;
  finalizeAllButton.disabled = !getClaimsForBatchFinalization().length;
  transmitAllButton.disabled = !areTransmittalGroupsComplete(getReadyTransmittalGroups().groups);
  resubmitAllButton.disabled = !areSelectedRowsResubmittable(selectedRows);
}

selectAllClaims.addEventListener("change", () => {
  const selected = selectAllClaims.checked;
  claimsBody.querySelectorAll("tr[data-claim-row]").forEach((row) => {
    row.classList.toggle("selected", selected);
    row.setAttribute("aria-selected", String(selected));
    row.querySelector(".selection-checkbox").checked = selected;
  });
  updateSelectionControls();
});

function lockClaimsToolbar(activeButton) {
  const buttons = Array.from(document.querySelectorAll(".page-toolbar button"));
  const previousStates = buttons.map((button) => button.disabled);
  buttons.forEach((button) => { button.disabled = true; });
  batchStopRequested = false;
  stopAutomationButton.hidden = false;
  stopAutomationButton.disabled = false;
  activeButton?.setAttribute("aria-busy", "true");
  return () => {
    buttons.forEach((button, index) => { button.disabled = previousStates[index]; });
    stopAutomationButton.disabled = true;
    stopAutomationButton.hidden = true;
    batchStopRequested = false;
  };
}

stopAutomationButton.addEventListener("click", () => {
  if (stopAutomationButton.disabled) return;
  batchStopRequested = true;
  stopAutomationButton.disabled = true;
  setTransmitAllStatus("Stop requested. The current Beacon action will finish before the batch stops.");
});

const EDIT_ICON_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';
const TRANSMIT_ICON_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/></svg>';
const TRANSMITTED_ICON_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
const COPY_ICON_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
const CHECK_ICON_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';

function renderCourseInWardRows(entries = []) {
  const container = document.getElementById("courseInWardRows");
  container.replaceChildren();
  if (!entries.length) {
    const empty = document.createElement("p");
    empty.className = "course-ward-empty";
    empty.textContent = "No Course in the Ward entries found.";
    container.append(empty);
    return;
  }
  entries.forEach((entry) => addCourseInWardRow(entry));
}

function addCourseInWardRow(entry = {}) {
  const container = document.getElementById("courseInWardRows");
  container.querySelector(".course-ward-empty")?.remove();
  const row = document.createElement("div");
  row.className = "course-ward-row";
  const fieldId = ++courseInWardRowIndex;
  const dateField = document.createElement("div");
  dateField.className = "course-ward-field";
  const dateLabel = document.createElement("label");
  dateLabel.textContent = "Date";
  const date = document.createElement("input");
  date.type = "date";
  date.value = entry.date || "";
  date.dataset.courseDate = "";
  dateLabel.htmlFor = `courseDate${fieldId}`;
  date.id = dateLabel.htmlFor;
  dateField.append(dateLabel, date);
  const orderField = document.createElement("div");
  orderField.className = "course-ward-field";
  const orderLabel = document.createElement("label");
  orderLabel.textContent = "Course Entry";
  const order = document.createElement("textarea");
  order.rows = 3;
  order.value = entry.order || "";
  order.placeholder = "Course in the Ward entry";
  order.dataset.courseOrder = "";
  orderLabel.htmlFor = `courseOrder${fieldId}`;
  order.id = orderLabel.htmlFor;
  orderField.append(orderLabel, order);
  const remove = document.createElement("button");
  remove.className = "cyber-btn danger course-ward-remove icon-labeled-button";
  remove.type = "button";
  remove.setAttribute("aria-label", "Remove course entry");
  remove.title = "Remove course entry";
  const removeIcon = document.createElement("i");
  removeIcon.dataset.lucide = "trash-2";
  removeIcon.dataset.iconSize = "15";
  removeIcon.setAttribute("aria-hidden", "true");
  remove.append(removeIcon);
  remove.addEventListener("click", () => {
    row.remove();
    if (!container.children.length) renderCourseInWardRows();
  });
  if (entry.id != null) row.dataset.courseId = entry.id;
  row.append(dateField, orderField, remove);
  window.BeabotsIcons?.hydrate(row);
  container.append(row);
}

function readCourseInWardRows() {
  return Array.from(document.querySelectorAll("#courseInWardRows .course-ward-row")).map((row) => ({
    id: row.dataset.courseId || null,
    date: row.querySelector("[data-course-date]").value,
    order: row.querySelector("[data-course-order]").value,
  }));
}

function statusClass(status) {
  const normalized = String(status || "").trim().toUpperCase();
  return ({
    DRAFT: "status-draft",
    TRANSMITTING: "status-transmitting",
    TRANSMITTED: "status-transmitted",
    "TRANSMIT ERROR": "status-transmit-error",
    COMPLETE: "status-complete",
    "ON QUEUE": "status-on-queue",
  })[normalized] || "";
}

function showMessage(message, error = false) {
  claimsBody.replaceChildren();
  const row = document.createElement("tr");
  const cell = document.createElement("td");
  cell.colSpan = 9;
  cell.className = `message${error ? " error" : ""}`;
  cell.textContent = message;
  row.append(cell);
  claimsBody.append(row);
  updateSelectionControls();
}

lookupForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const searchValue = transmittalInput.value.trim();
  const admissionFrom = document.getElementById("admissionFrom").value;
  const admissionTo = document.getElementById("admissionTo").value;
  const dateMode = !searchValue && Boolean(admissionFrom || admissionTo);
  if (!searchValue && !dateMode) {
    showMessage("Enter a transmittal number, a patient name, or at least one date filter.", true);
    return;
  }
  const isPatientSearch = !dateMode && /[a-z]/i.test(searchValue);
  const numbers = searchValue.split(/\s+/).filter(Boolean);
  const searchParams = new URLSearchParams(dateMode
    ? {
        ...(admissionFrom ? { admission_from: admissionFrom } : {}),
        ...(admissionTo ? { admission_to: admissionTo } : {}),
      }
    : isPatientSearch
      ? { patient: searchValue }
      : { transmittal: numbers.join(" ") });
  const searchId = dateMode
    ? (window.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`)
    : "";
  if (searchId) searchParams.set("search_id", searchId);
  let progressPoll = null;

  lookupButton.disabled = true;
  lookupButton.classList.add("is-loading");
  lookupButton.setAttribute("aria-busy", "true");
  claimsSort.disabled = true;
  claimsSort.value = "";
  summary.hidden = true;
  showMessage(dateMode
    ? "Searching Beacon claims by admission date range..."
    : isPatientSearch
      ? `Searching Beacon claims for patient name "${searchValue}"...`
      : `Searching Beacon for ${numbers.length} transmittal${numbers.length === 1 ? "" : "s"}...`);
  if (searchId) {
    progressPoll = window.setInterval(async () => {
      try {
        const progressResponse = await fetch(`${API_BASE}/api/beacon/finalize-claims/progress/${encodeURIComponent(searchId)}`);
        if (!progressResponse.ok) return;
        const progress = await progressResponse.json();
        if (progress.message) showMessage(progress.message);
        if (progress.done) {
          window.clearInterval(progressPoll);
          progressPoll = null;
        }
      } catch (_) {
        // Keep the main lookup request running if a progress poll fails.
      }
    }, 1000);
  }
  try {
    const response = await fetch(`${API_BASE}/api/beacon/finalize-claims?${searchParams}`);
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Unable to look up these transmittals.");
    if (!result.transmittals.length) {
      showMessage(dateMode
        ? "No claims were found in that date range."
        : isPatientSearch
          ? `No claims were found for patient name "${searchValue}".`
          : `No matching transmittals were found: ${result.not_found.join(", ")}`);
      return;
    }

    summary.hidden = false;
    summary.replaceChildren();
    [["Transmittals Found", result.transmittals.length], ["Claims", result.claims.length], ...(result.not_found.length ? [["Not Found", result.not_found.join(", ")]] : [])].forEach(([label, value]) => {
      const item = document.createElement("span");
      const strong = document.createElement("strong");
      strong.textContent = `${label}: `;
      item.append(strong, document.createTextNode(String(value)));
      summary.append(item);
    });

    if (!result.claims.length) {
      showMessage("The matching transmittals have no claims.");
      return;
    }
    claimsBody.replaceChildren();
    selectAllClaims.checked = false;
    selectAllClaims.indeterminate = false;
    result.claims.forEach((claim) => {
      const row = document.createElement("tr");
      row.dataset.claimRow = "";
      row.dataset.originalOrder = String(claimsBody.children.length);
      row.dataset.patientSurname = patientSurname(claim.patient_name);
      row.dataset.transmittalId = claim.transmittal_id || "";
      row.dataset.claimId = claim.claim_id || "";
      row.tabIndex = 0;
      row.setAttribute("aria-selected", "false");
      const actionCell = document.createElement("td");
      const selectionCheckbox = document.createElement("input");
      selectionCheckbox.className = "selection-checkbox";
      selectionCheckbox.type = "checkbox";
      selectionCheckbox.setAttribute("aria-label", `Select claim for ${claim.patient_name || "transmittal " + claim.transmittal_number}`);
      actionCell.append(selectionCheckbox);
      const transmittalStatus = String(claim.transmittal_status || "").trim().toUpperCase();
      const canEditClaim = ["DRAFT", "TRANSMIT ERROR"].includes(transmittalStatus);
      const canTransmitClaim = transmittalStatus === "DRAFT";
      if (claim.transmittal_id && claim.claim_id && (canEditClaim || canTransmitClaim)) {
        const actionButtons = document.createElement("div");
        actionButtons.className = "claims-row-actions";
        if (canEditClaim) {
          const editButton = document.createElement("button");
          editButton.className = "cyber-btn icon-btn";
          editButton.type = "button";
          editButton.innerHTML = EDIT_ICON_SVG;
          editButton.title = "Edit";
          editButton.dataset.transmittalId = claim.transmittal_id;
          editButton.dataset.claimId = claim.claim_id;
          editButton.dataset.action = "edit-claim";
          editButton.setAttribute("aria-label", `Edit claim for ${claim.patient_name || "transmittal " + claim.transmittal_number}`);
          actionButtons.append(editButton);
        }
        if (canTransmitClaim) {
          const transmitButton = document.createElement("button");
          transmitButton.className = "cyber-btn icon-btn";
          transmitButton.type = "button";
          transmitButton.innerHTML = TRANSMIT_ICON_SVG;
          transmitButton.title = "Transmit";
          transmitButton.dataset.transmittalId = claim.transmittal_id;
          transmitButton.dataset.action = "transmit-claim";
          transmitButton.dataset.state = "ready";
          transmitButton.setAttribute("aria-label", `Transmit ${claim.transmittal_number}`);
          actionButtons.append(transmitButton);
        }
        actionCell.append(actionButtons);
      }
      row.append(actionCell);
      row.dataset.transmittalNumber = claim.transmittal_number || "";
      row.dataset.transmittalClaimCount = String(claim.transmittal_claim_count || "");
      row.dataset.transmittalRemarks = claim.transmittal_remarks || "";
      row.dataset.transmittalStatus = claim.transmittal_status || "";
      [claim.transmittal_number, claim.patient_name, claim.member_name, claim.admission_date, claim.discharge_date, claim.status].forEach((value) => {
        const cell = document.createElement("td");
        cell.textContent = value || "-";
        row.append(cell);
      });
      const claimStatusCell = row.children[6];
      const claimStatus = document.createElement("span");
      claimStatus.className = `claim-status ${statusClass(claim.status)}`;
      const claimStatusDot = document.createElement("i");
      claimStatusDot.className = "status-dot";
      claimStatus.append(claimStatusDot, document.createTextNode(claim.status || "-"));
      claimStatusCell.replaceChildren(claimStatus);
      const transmittalCell = row.children[1];
      if (transmittalCell && claim.transmittal_number) {
        const copyButton = document.createElement("button");
        copyButton.className = "cyber-btn icon-btn cell-copy-btn";
        copyButton.type = "button";
        copyButton.innerHTML = COPY_ICON_SVG;
        copyButton.title = "Copy transmittal";
        copyButton.setAttribute("aria-label", `Copy transmittal ${claim.transmittal_number}`);
        copyButton.addEventListener("click", async (event) => {
          event.stopPropagation();
          let copied = false;
          try {
            await copyTextToClipboard(claim.transmittal_number);
            copied = true;
          } catch (error) {
            copied = false;
          }
          copyButton.innerHTML = copied ? CHECK_ICON_SVG : COPY_ICON_SVG;
          copyButton.title = copied ? "Copied" : "Copy failed";
          setTimeout(() => {
            copyButton.innerHTML = COPY_ICON_SVG;
            copyButton.title = "Copy transmittal";
          }, 1500);
        });
        transmittalCell.append(copyButton);
      }
      const transmittalStatusCell = document.createElement("td");
      const badge = document.createElement("span");
      badge.className = `transmittal-status ${statusClass(claim.transmittal_status)}`;
      const dot = document.createElement("i");
      dot.className = "status-dot";
      badge.append(dot, document.createTextNode(claim.transmittal_status || "-"));
      transmittalStatusCell.append(badge);
      row.append(transmittalStatusCell);
      const beaconMessageCell = document.createElement("td");
      beaconMessageCell.className = "beacon-message-cell";
      row.append(beaconMessageCell);
      claimsBody.append(row);
    });
    claimsSort.disabled = false;
    updateSelectionControls();
  } catch (error) {
    showMessage(error.message || "Beacon lookup failed. Try again.", true);
  } finally {
    if (progressPoll) window.clearInterval(progressPoll);
    lookupButton.disabled = false;
    lookupButton.classList.remove("is-loading");
    lookupButton.removeAttribute("aria-busy");
  }
});

async function editorRequest(path, options = {}, isBatchRequest = false) {
  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {}),
  };
  if (isBatchRequest) headers["X-Edit-Claims-Batch"] = "true";
  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Beacon request failed.");
  return result;
}

async function recordEditClaimsBatchHistory(workflow, startedAt, itemCount, failedCount, wasStopped) {
  const status = failedCount > 0
    ? (itemCount > 0 ? "partial" : "failed")
    : wasStopped ? "stopped" : "completed";
  const durationSeconds = Math.min(
    86400,
    Math.max(0, Math.round((performance.now() - startedAt) / 1000)),
  );
  try {
    await editorRequest("/api/dashboard/edit-claims/batch-history", {
      method: "POST",
      body: JSON.stringify({
        workflow,
        status,
        item_count: itemCount,
        duration_seconds: durationSeconds,
      }),
    });
  } catch (error) {
    setTransmitAllStatus(
      `${transmitAllStatus.textContent} Operation history could not be saved: ${error.message}`,
      true,
    );
  }
}

function setEditorMessage(section, message, error = false) {
  const element = document.getElementById(`${section}EditorMessage`);
  if (!element) return;
  element.textContent = message;
  element.classList.toggle("error", error);
}

function setInputValue(id, value) {
  document.getElementById(id).value = value == null ? "" : String(value);
}

function renderSessionDateFields(sessionDates = []) {
  const container = document.getElementById("editSessionDates");
  container.replaceChildren();
  if (!sessionDates.length) {
    const empty = document.createElement("p");
    empty.className = "editor-session-empty";
    empty.textContent = "No CF2 treatment sessions were returned by Beacon.";
    container.appendChild(empty);
    return;
  }

  const groups = new Map();
  sessionDates.forEach((session) => {
    const key = String(session.procedure_index);
    if (!groups.has(key)) {
      groups.set(key, { name: session.procedure_name || "Procedure", sessions: [] });
    }
    groups.get(key).sessions.push(session);
  });

  groups.forEach((group) => {
    const section = document.createElement("section");
    section.className = "editor-session-group";
    const heading = document.createElement("h5");
    heading.textContent = group.name;
    const rows = document.createElement("div");
    rows.className = "editor-session-rows";

    group.sessions.forEach((session, index) => {
      const row = document.createElement("div");
      row.className = "editor-session-row";
      const label = document.createElement("label");
      label.textContent = `Session ${session.session_number || index + 1} date`;
      const input = document.createElement("input");
      input.type = "date";
      input.value = session.date || "";
      input.dataset.sessionDate = "true";
      input.dataset.procedureIndex = String(session.procedure_index);
      input.dataset.sessionIndex = String(session.session_index);
      input.required = true;
      input.id = `editSessionDate${session.procedure_index}_${session.session_index}`;
      label.htmlFor = input.id;
      row.append(label, input);
      rows.appendChild(row);
    });

    section.append(heading, rows);
    container.appendChild(section);
  });
  updateSessionDateBounds();
}

function updateSessionDateBounds() {
  const admissionDate = document.getElementById("editAdmissionDate").value;
  const dischargeDate = document.getElementById("editDischargeDate").value;
  document.querySelectorAll("#editSessionDates [data-session-date]").forEach((input) => {
    input.min = admissionDate;
    input.max = dischargeDate;
  });
}

function sessionDateRangeError() {
  const admissionDate = document.getElementById("editAdmissionDate").value;
  const dischargeDate = document.getElementById("editDischargeDate").value;
  const inputs = Array.from(document.querySelectorAll("#editSessionDates [data-session-date]"));
  for (let index = 0; index < inputs.length; index += 1) {
    const value = inputs[index].value;
    const label = inputs[index].labels?.[0]?.textContent || `Session ${index + 1}`;
    if (!value) return `${label} needs a date.`;
    if (admissionDate && value < admissionDate) {
      return `${label} must be on or after the admission date.`;
    }
    if (dischargeDate && value > dischargeDate) {
      return `${label} must be on or before the discharge date.`;
    }
  }
  return "";
}

function formatEditorDate(value) {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return match ? `${match[2]}/${match[3]}/${match[1]}` : "Not set";
}

function updateEditorClaimContext() {
  if (!activeEditClaim) return;
  const admissionDate = document.getElementById("editAdmissionDate").value;
  const dischargeDate = document.getElementById("editDischargeDate").value;
  editorTransmittal.textContent = `Transmittal ${activeEditClaim.transmittalNumber || "—"}`;
  editorTransmittalRemarks.textContent = activeEditClaim.transmittalRemarks || "";
  editorTransmittalRemarksCard.hidden = !activeEditClaim.transmittalRemarks;
  editorAdmissionDate.textContent = formatEditorDate(admissionDate);
  editorDischargeDate.textContent = formatEditorDate(dischargeDate);
}

function getTransmittalRemarks(transmittalId, claimId) {
  const row = Array.from(claimsBody.querySelectorAll("tr[data-claim-row]")).find((claimRow) =>
    claimRow.dataset.transmittalId === String(transmittalId)
    && claimRow.dataset.claimId === String(claimId));
  return row?.dataset.transmittalRemarks || "";
}

function populateDoctorFields() {
  const selected = document.getElementById("editDoctorSelect").selectedOptions[0];
  if (!selected?.dataset.doctorId) {
    setInputValue("editDoctorAccreditation", "");
    setInputValue("editDoctorSignDate", "");
    return;
  }
  setInputValue("editDoctorAccreditation", selected.dataset.accreditation || "");
  setInputValue("editDoctorSignDate", selected.dataset.signDate || "");
}

const editorViewTitles = {
  cf2: "Change CF2 Dates and Times",
  receivable: "Account Receivable",
  "patient-records": "Access Patient Records",
  doctor: "Change Doctor",
  cf4: "Add CF4 Vitals",
  history: "History of Present Illness & Pertinent Past Medical History",
  course: "Update Course in the Ward",
};

const editorViewIcons = {
  cf2: "calendar-clock",
  receivable: "landmark",
  "patient-records": "file-lock-2",
  doctor: "user-round",
  cf4: "heart-pulse",
  history: "file-text",
  course: "list",
};

function applyEditorView(view) {
  document.querySelector(".editor-content").dataset.view = view;
  const visibleSections = view === "history" ? new Set(["hpi", "pmh"]) : new Set([view]);
  document.querySelectorAll(".editor-section[data-editor-section]").forEach((section) => {
    section.hidden = !visibleSections.has(section.dataset.editorSection);
  });
  document.getElementById("editorTitle").textContent = editorViewTitles[view] || "Edit Draft Claim";
  const sectionIcon = window.BeabotsIcons?.create(editorViewIcons[view] || "file-text", { size: 13 });
  if (sectionIcon) document.getElementById("editorSectionIcon").replaceChildren(sectionIcon);
  document.querySelectorAll("#editorTabs [data-editor-view]").forEach((button) => {
    const active = button.dataset.editorView === view;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
  });
}

document.getElementById("cf2Subtabs").addEventListener("click", (event) => {
  const selectedTab = event.target.closest("[data-cf2-subtab]");
  if (!selectedTab) return;
  document.querySelectorAll("#cf2Subtabs [data-cf2-subtab]").forEach((tab) => {
    const active = tab === selectedTab;
    tab.setAttribute("aria-selected", String(active));
    tab.tabIndex = active ? 0 : -1;
  });
  document.querySelectorAll("[data-cf2-subtab-panel]").forEach((panel) => {
    panel.hidden = panel.dataset.cf2SubtabPanel !== selectedTab.dataset.cf2Subtab;
  });
});

document.getElementById("cf2Subtabs").addEventListener("keydown", (event) => {
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
  const tabs = Array.from(document.querySelectorAll("#cf2Subtabs [data-cf2-subtab]"));
  const selectedIndex = tabs.findIndex((tab) => tab.getAttribute("aria-selected") === "true");
  const direction = event.key === "ArrowRight" ? 1 : -1;
  const nextTab = tabs[(selectedIndex + direction + tabs.length) % tabs.length];
  event.preventDefault();
  nextTab.focus();
  nextTab.click();
});

async function openClaimEditor(transmittalId, claimId, view = "cf2") {
  if (editorLoading) return;
  editorLoading = true;
  editorLoaded = false;
  activeEditClaim = {
    transmittalId,
    claimId,
    view,
    transmittalRemarks: getTransmittalRemarks(transmittalId, claimId),
  };
  editorTransmittalRemarks.textContent = activeEditClaim.transmittalRemarks;
  editorTransmittalRemarksCard.hidden = !activeEditClaim.transmittalRemarks;
  editorDirty = false;
  updateEditorNextButton();
  applyEditorView(view);
  claimEditor.hidden = false;
  editorPatientNameText.textContent = "Loading patient...";
  editorTransmittal.textContent = "Loading transmittal...";
  editorAdmissionDate.textContent = "Loading...";
  editorDischargeDate.textContent = "Loading...";
  ["cf2", "receivable", "patient-records", "doctor", "cf4", "hpi", "pmh", "history", "course"].forEach((section) => setEditorMessage(section, ""));
  try {
    const data = await editorRequest(`/api/beacon/finalize-claims/${transmittalId}/${claimId}/edit`);
    editorPatientNameText.textContent = data.patient_name || "Draft claim";
    activeEditClaim.transmittalNumber = data.transmittal_number;
    activeEditClaim.transmittalRemarks = data.transmittal_remarks ?? activeEditClaim.transmittalRemarks;

    setInputValue("editAdmissionDate", data.cf2.admission_date);
    setInputValue("editAdmissionTime", data.cf2.admission_time);
    setInputValue("editDischargeDate", data.cf2.discharge_date);
    setInputValue("editDischargeTime", data.cf2.discharge_time);
    renderSessionDateFields(data.cf2.session_dates || []);
    updateEditorClaimContext();
    setInputValue("editReceivableName", data.account_receivable.name);
    setInputValue("editReceivableDesignation", data.account_receivable.designation);
    setInputValue("editReceivableNumber", data.account_receivable.number);
    setInputValue("editReceivableDateSigned", data.account_receivable.date_signed);
    setInputValue("editReceivableSignatoriesDateSigned", data.account_receivable.signatories_date_signed);
    setInputValue("editAprConsentType", data.access_patient_records.consent_type_code || "1");
    setInputValue("editAprDate", data.access_patient_records.date || "");
    document.getElementById("editAprDate").required = true;
    setInputValue("editAprRepresentativeName", data.access_patient_records.representative_name || "");
    setInputValue("editAprRepresentativeDateSigned", data.access_patient_records.representative_date_signed);
    setInputValue("editAprRelationship", data.access_patient_records.relationship_code || "S");
    setInputValue("editAprRelationshipOther", data.access_patient_records.relationship_other || "");
    setInputValue("editAprReason", data.access_patient_records.reason_code || "I");
    setInputValue("editAprReasonOther", data.access_patient_records.reason_other || "");
    setInputValue("editAprThumbmarkedBy", data.access_patient_records.thumbmarked_by_code || "P");
    updateAprRepresentativeFields();

    const doctorSelect = document.getElementById("editDoctorSelect");
    doctorSelect.replaceChildren();
    const addOption = (label, doctor = null) => {
      const option = document.createElement("option");
      option.value = doctor?.id ?? "";
      option.textContent = label;
      if (doctor) {
        option.dataset.doctorId = doctor.id;
        option.dataset.accreditation = doctor.accreditation_number;
        option.dataset.signDate = doctor.sign_date;
      }
      doctorSelect.append(option);
    };
    if (data.doctors.length) {
      data.doctors.forEach((doctor) => addOption(`${doctor.fullname || "Doctor"} (${doctor.accreditation_number || "No accreditation number"})`, doctor));
      doctorSelect.selectedIndex = 0;
      populateDoctorFields();
    } else {
      addOption("Add a doctor");
      populateDoctorFields();
    }

    const vitalInputs = {
      vsbpSystolic: "editSystolic", vsbpDiastolic: "editDiastolic", vshr: "editHeartRate",
      vsrr: "editRespiratoryRate", vsTemp: "editTemperature", height: "editHeight", weight: "editWeight",
    };
    Object.entries(vitalInputs).forEach(([key, id]) => setInputValue(id, data.cf4_vitals[key]));
    setInputValue("editHistoryOfPresentIllness", data.cf4_text.history_of_present_illness);
    setInputValue("editPertinentPastMedicalHistory", data.cf4_text.pertinent_past_medical_history);
    renderCourseInWardRows(data.cf4_course_in_ward || []);

    editorLoaded = true;
  } catch (error) {
    editorPatientNameText.textContent = "Draft claim";
    editorTransmittal.textContent = error.message || "Unable to load this draft claim.";
    editorAdmissionDate.textContent = "Not available";
    editorDischargeDate.textContent = "Not available";
  } finally {
    editorLoading = false;
    updateEditorNextButton();
  }
}

function updateAprRepresentativeFields() {
  const consentType = document.getElementById("editAprConsentType").value;
  const isSignatureRepresentative = consentType === "2";
  const isThumbmark = consentType === "3";
  const isRepresentative = isSignatureRepresentative || (isThumbmark && document.getElementById("editAprThumbmarkedBy").value === "R");
  const relationshipIsOther = document.getElementById("editAprRelationship").value === "O";
  const reasonIsOther = document.getElementById("editAprReason").value === "O";
  document.getElementById("editAprThumbmarkFields").hidden = !isThumbmark;
  document.getElementById("editAprRepresentativeFields").hidden = !isRepresentative;
  document.getElementById("editAprSignatureRepresentativeDetails").hidden = !isSignatureRepresentative;
  document.getElementById("editAprRepresentativeName").required = isRepresentative;
  document.getElementById("editAprRelationship").required = isSignatureRepresentative;
  document.getElementById("editAprReason").required = isSignatureRepresentative;
  document.getElementById("editAprRelationshipOtherField").hidden = !isSignatureRepresentative || !relationshipIsOther;
  document.getElementById("editAprReasonOtherField").hidden = !isSignatureRepresentative || !reasonIsOther;
  document.getElementById("editAprRelationshipOther").required = isSignatureRepresentative && relationshipIsOther;
  document.getElementById("editAprReasonOther").required = isSignatureRepresentative && reasonIsOther;
}

document.getElementById("editAprConsentType").addEventListener("change", updateAprRepresentativeFields);
document.getElementById("editAprThumbmarkedBy").addEventListener("change", updateAprRepresentativeFields);
document.getElementById("editAprRelationship").addEventListener("change", updateAprRepresentativeFields);
document.getElementById("editAprReason").addEventListener("change", updateAprRepresentativeFields);

function getNextEditableClaimButton() {
  return getAdjacentEditableClaimButton(1);
}

function getPreviousEditableClaimButton() {
  return getAdjacentEditableClaimButton(-1);
}

function getAdjacentEditableClaimButton(direction) {
  if (!activeEditClaim) return null;
  const buttons = Array.from(claimsBody.querySelectorAll('[data-action="edit-claim"]'));
  const currentIndex = buttons.findIndex((button) =>
    String(button.dataset.transmittalId) === String(activeEditClaim.transmittalId)
    && String(button.dataset.claimId) === String(activeEditClaim.claimId));
  return currentIndex >= 0 ? buttons[currentIndex + direction] || null : null;
}

function updateEditorNextButton() {
  const nextButton = document.getElementById("editorNext");
  const previousButton = document.getElementById("editorPrevious");
  const nextClaim = getNextEditableClaimButton();
  const previousClaim = getPreviousEditableClaimButton();
  const navigationUnavailable = editorLoading || !editorLoaded;
  nextButton.disabled = navigationUnavailable || !nextClaim;
  nextButton.title = navigationUnavailable ? "Wait for the claim to finish loading" : nextClaim ? "Open the next draft claim in the table" : "No more draft claims in the table";
  previousButton.disabled = navigationUnavailable || !previousClaim;
  previousButton.title = navigationUnavailable ? "Wait for the claim to finish loading" : previousClaim ? "Open the previous draft claim in the table" : "No previous draft claims in the table";
}

function navigateClaim(direction) {
  if (editorLoading || !editorLoaded) return;
  const targetButton = direction > 0 ? getNextEditableClaimButton() : getPreviousEditableClaimButton();
  if (!targetButton) return;
  if (editorDirty && !window.confirm("You have unsaved changes. Move to another claim and discard them?")) return;
  const row = targetButton.closest("tr[data-claim-row]");
  selectClaimRow(row);
  openClaimEditor(targetButton.dataset.transmittalId, targetButton.dataset.claimId, activeEditClaim.view);
}

function navigateEditorTab(direction) {
  if (!activeEditClaim || editorLoading) return;
  const tabs = Array.from(document.querySelectorAll("#editorTabs [data-editor-view]"));
  const currentIndex = tabs.findIndex((tab) => tab.dataset.editorView === activeEditClaim.view);
  if (currentIndex < 0 || !tabs.length) return;
  const nextIndex = (currentIndex + direction + tabs.length) % tabs.length;
  activeEditClaim.view = tabs[nextIndex].dataset.editorView;
  applyEditorView(activeEditClaim.view);
}

document.getElementById("editorNext").addEventListener("click", () => navigateClaim(1));
document.getElementById("editorPrevious").addEventListener("click", () => navigateClaim(-1));

document.querySelector(".editor-content").addEventListener("input", () => { editorDirty = true; });
document.querySelector(".editor-content").addEventListener("change", () => { editorDirty = true; });
document.getElementById("editAdmissionDate").addEventListener("change", updateEditorClaimContext);
document.getElementById("editDischargeDate").addEventListener("change", updateEditorClaimContext);
document.getElementById("editAdmissionDate").addEventListener("change", updateSessionDateBounds);
document.getElementById("editDischargeDate").addEventListener("change", updateSessionDateBounds);

function getSelectedClaimIdsForTransmittal(transmittalId) {
  return Array.from(claimsBody.querySelectorAll("tr[data-claim-row].selected"))
    .filter((row) => row.dataset.transmittalId === String(transmittalId))
    .map((row) => row.dataset.claimId)
    .filter(Boolean);
}

async function transmitTransmittal(button, isBatchRequest = false) {
  const transmittalId = button.dataset.transmittalId;
  const row = button.closest("tr[data-claim-row]");
  const claimIds = getSelectedClaimIdsForTransmittal(transmittalId);
  button.disabled = true;
  button.dataset.state = "transmitting";
  button.title = "Transmitting...";
  try {
    const result = await editorRequest(`/api/beacon/finalize-claims/${transmittalId}/transmit`, {
      method: "POST",
      body: JSON.stringify({ claim_ids: claimIds }),
    }, isBatchRequest);
    const details = [result.e_ticket_number && `eTicket ${result.e_ticket_number}`, result.control_number && `TCN ${result.control_number}`].filter(Boolean).join(" | ");
    claimsBody.querySelectorAll("tr[data-claim-row]").forEach((affectedRow) => {
      if (affectedRow.dataset.transmittalId !== String(transmittalId)) return;
      const badge = affectedRow.querySelector(".transmittal-status");
      if (badge) {
        badge.className = `transmittal-status ${statusClass(result.status)}`;
        badge.lastChild.textContent = result.status || "TRANSMITTED";
        if (details) badge.title = details;
      }
      affectedRow.dataset.transmittalStatus = result.status || "TRANSMITTED";
      const affectedButton = affectedRow.querySelector('[data-action="transmit-claim"]');
      if (affectedButton) {
        affectedButton.disabled = true;
        affectedButton.dataset.state = "transmitted";
        affectedButton.innerHTML = TRANSMITTED_ICON_SVG;
        affectedButton.title = "Transmitted";
      }
      setBeaconMessage(affectedRow, `Transmitted successfully.${details ? ` ${details}` : ""}`);
    });
    updateSelectionControls();
    return result;
  } catch (error) {
    button.disabled = false;
    button.dataset.state = "ready";
    button.innerHTML = TRANSMIT_ICON_SVG;
    button.title = error.message || "Transmit";
    setBeaconMessage(row, `Transmit failed: ${error.message}`, true);
    throw error;
  }
}

function setBeaconMessage(row, message, error = false) {
  const cell = row.querySelector(".beacon-message-cell");
  if (!cell) return;
  cell.className = `beacon-message-cell${message ? (error ? " error" : " success") : ""}`;
  cell.textContent = message;
}

claimsBody.addEventListener("click", (event) => {
  const transmitButton = event.target.closest('[data-action="transmit-claim"]');
  if (transmitButton) {
    const row = transmitButton.closest("tr[data-claim-row]");
    const transmittalId = transmitButton.dataset.transmittalId;
    const transmittalRows = Array.from(claimsBody.querySelectorAll("tr[data-claim-row]"))
      .filter((item) => item.dataset.transmittalId === String(transmittalId));
    if (transmittalRows.some((item) => !item.classList.contains("selected"))
      || !areTransmittalGroupsComplete(new Map([[String(transmittalId), transmittalRows]]))) {
      setBeaconMessage(row, "Select every claim in a complete transmittal before submitting it.", true);
      return;
    }
    const transmittalNumber = row.dataset.transmittalNumber;
    showTransmitClaimConfirm(transmittalNumber, () => transmitTransmittal(transmitButton).catch(() => {}));
    return;
  }
  const editButton = event.target.closest('[data-action="edit-claim"]');
  if (editButton) {
    selectClaimRow(editButton.closest("tr[data-claim-row]"));
    openClaimEditor(editButton.dataset.transmittalId, editButton.dataset.claimId);
  }
});

function selectClaimRow(row) {
  claimsBody.querySelectorAll("tr[data-claim-row]").forEach((item) => {
    const isSelected = item === row;
    item.classList.toggle("selected", isSelected);
    item.setAttribute("aria-selected", String(isSelected));
    item.querySelector(".selection-checkbox").checked = isSelected;
  });
  updateSelectionControls();
}

function toggleClaimRowSelection(row) {
  const selected = !row.classList.contains("selected");
  row.classList.toggle("selected", selected);
  row.setAttribute("aria-selected", String(selected));
  row.querySelector(".selection-checkbox").checked = selected;
  updateSelectionControls();
}

claimsBody.addEventListener("change", (event) => {
  const checkbox = event.target.closest(".selection-checkbox");
  if (!checkbox || checkbox === selectAllClaims) return;
  const row = checkbox.closest("tr[data-claim-row]");
  if (!row) return;
  row.classList.toggle("selected", checkbox.checked);
  row.setAttribute("aria-selected", String(checkbox.checked));
  updateSelectionControls();
});

claimsBody.addEventListener("click", (event) => {
  const row = event.target.closest("tr[data-claim-row]");
  if (!row || event.target.closest("button, a, input, select, textarea, [data-action]")) return;
  toggleClaimRowSelection(row);
});

claimsBody.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" && event.key !== " ") return;
  if (event.target.closest("button, input, select, textarea, a")) return;
  const row = event.target.closest("tr[data-claim-row]");
  if (!row) return;
  event.preventDefault();
  toggleClaimRowSelection(row);
});

document.getElementById("editDoctorSelect").addEventListener("change", populateDoctorFields);
document.getElementById("editorClose").addEventListener("click", () => {
  claimEditor.hidden = true;
  activeEditClaim = null;
  document.querySelector(".editor-content").removeAttribute("data-view");
});
document.getElementById("editorTabs").addEventListener("click", (event) => {
  const tab = event.target.closest("[data-editor-view]");
  if (!tab || !activeEditClaim) return;
  activeEditClaim.view = tab.dataset.editorView;
  applyEditorView(activeEditClaim.view);
});
document.addEventListener("keydown", (event) => {
  if (!claimEditor.hidden && event.altKey && !event.ctrlKey && !event.metaKey
      && ["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp"].includes(event.key)) {
    const target = event.target;
    const isEditingField = target instanceof Element
      && target.closest('input, textarea, select, [contenteditable="true"]');
    if (!isEditingField) {
      event.preventDefault();
      if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
        navigateClaim(event.key === "ArrowRight" ? 1 : -1);
      } else {
        navigateEditorTab(event.key === "ArrowDown" ? 1 : -1);
      }
      return;
    }
  }
  if (event.key !== "Escape" || claimEditor.hidden) return;
  document.getElementById("editorClose").click();
});

document.querySelectorAll("[data-save-editor]").forEach((button) => {
  button.addEventListener("click", async () => {
    if (!activeEditClaim) return;
    const section = button.dataset.saveEditor;
    const { transmittalId, claimId } = activeEditClaim;
    const route = `/api/beacon/finalize-claims/${transmittalId}/${claimId}`;
    const payloads = {
      cf2: {
        admission_date: document.getElementById("editAdmissionDate").value,
        admission_time: document.getElementById("editAdmissionTime").value,
        discharge_date: document.getElementById("editDischargeDate").value,
        discharge_time: document.getElementById("editDischargeTime").value,
        session_dates: Array.from(document.querySelectorAll("#editSessionDates [data-session-date]")).map((input) => ({
          procedure_index: input.dataset.procedureIndex,
          session_index: input.dataset.sessionIndex,
          date: input.value,
        })),
      },
      receivable: {
        name: document.getElementById("editReceivableName").value.trim(),
        designation: document.getElementById("editReceivableDesignation").value.trim(),
        number: document.getElementById("editReceivableNumber").value.trim(),
        date_signed: document.getElementById("editReceivableDateSigned").value,
        signatories_date_signed: document.getElementById("editReceivableSignatoriesDateSigned").value,
      },
      doctor: {
        doctor_id: document.getElementById("editDoctorSelect").value,
        accreditation_number: document.getElementById("editDoctorAccreditation").value.trim(),
        sign_date: document.getElementById("editDoctorSignDate").value,
      },
      cf4: {
        vsbpSystolic: document.getElementById("editSystolic").value,
        vsbpDiastolic: document.getElementById("editDiastolic").value,
        vshr: document.getElementById("editHeartRate").value,
        vsrr: document.getElementById("editRespiratoryRate").value,
        vsTemp: document.getElementById("editTemperature").value,
        height: document.getElementById("editHeight").value,
        weight: document.getElementById("editWeight").value,
      },
      history: {
        historyOfPresentIllness: document.getElementById("editHistoryOfPresentIllness").value,
        pertinentPastMedicalHistory: document.getElementById("editPertinentPastMedicalHistory").value,
      },
      "patient-records": {
        consent_type_code: document.getElementById("editAprConsentType").value,
        date: document.getElementById("editAprDate").value,
        representative_name: document.getElementById("editAprRepresentativeName").value.trim(),
        representative_date_signed: document.getElementById("editAprRepresentativeDateSigned").value,
        hci_representative_name: document.getElementById("editReceivableName").value.trim(),
        hci_designation: document.getElementById("editReceivableDesignation").value.trim(),
        relationship_code: document.getElementById("editAprRelationship").value,
        relationship_other: document.getElementById("editAprRelationshipOther").value.trim(),
        reason_code: document.getElementById("editAprReason").value,
        reason_other: document.getElementById("editAprReasonOther").value.trim(),
        thumbmarked_by_code: document.getElementById("editAprThumbmarkedBy").value,
      },
      course: { entries: readCourseInWardRows() },
    };
    if (section === "cf2") {
      const dateRangeError = sessionDateRangeError();
      if (dateRangeError) {
        setEditorMessage(section, dateRangeError, true);
        return;
      }
    }
    button.disabled = true;
    const originalText = button.querySelector("[data-button-label]")?.textContent || button.textContent;
    setEditorButtonLabel(button, "SAVING...");
    setEditorMessage(section, "Saving changes to Beacon...");
    try {
      let saveResult;
      if (section === "history") {
        saveResult = await editorRequest(`${route}/cf4-text`, {
          method: "POST",
          body: JSON.stringify(payloads.history),
        });
      } else {
        const endpoint = section === "cf4" ? "cf4-vitals" : ["hpi", "pmh"].includes(section) ? "cf4-text" : section === "course" ? "course-in-ward" : section;
        saveResult = await editorRequest(`${route}/${endpoint}`, {
          method: "POST",
          body: JSON.stringify(payloads[section]),
        });
      }
      await openClaimEditor(transmittalId, claimId, activeEditClaim.view);
      const message = saveResult?.warning || "Saved to Beacon.";
      setEditorMessage(section, message, Boolean(saveResult?.warning));
    } catch (error) {
      setEditorMessage(section, error.message || "Save failed.", true);
    } finally {
      button.disabled = false;
      setEditorButtonLabel(button, originalText);
    }
  });
});

async function generateEditorFile({ button, section, endpoint, successText }) {
  if (!activeEditClaim) return;
  const { transmittalId, claimId } = activeEditClaim;
  const originalText = button.querySelector("[data-button-label]")?.textContent || button.textContent;
  button.disabled = true;
  setEditorButtonLabel(button, "GENERATING...");
  setEditorMessage(section, "Validating and generating in Beacon...");
  try {
    await editorRequest(`/api/beacon/finalize-claims/${transmittalId}/${claimId}/${endpoint}`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    setEditorMessage(section, successText);
  } catch (error) {
    setEditorMessage(section, error.message || "Beacon generation failed.", true);
  } finally {
    button.disabled = false;
    setEditorButtonLabel(button, originalText);
  }
}

document.getElementById("generateCf4Button").addEventListener("click", (event) => {
  generateEditorFile({
    button: event.currentTarget,
    section: "cf4",
    endpoint: "cf4-generate",
    successText: "CF4 generated in Beacon.",
  });
});

document.getElementById("addCourseInWardRow").addEventListener("click", () => addCourseInWardRow());

function setTransmitAllStatus(message, error = false) {
  transmitAllStatus.textContent = message;
  transmitAllStatus.classList.toggle("error", error);
}

function markRowTransmitted(row, sourceRow) {
  const badge = row.querySelector(".transmittal-status");
  const sourceBadge = sourceRow.querySelector(".transmittal-status");
  if (badge && sourceBadge) {
    badge.className = sourceBadge.className;
    badge.lastChild.textContent = sourceBadge.textContent;
    badge.title = sourceBadge.title;
    row.dataset.transmittalStatus = sourceRow.dataset.transmittalStatus;
  }
  const sourceMessage = sourceRow.querySelector(".beacon-message-cell");
  if (sourceMessage) setBeaconMessage(row, sourceMessage.textContent, sourceMessage.classList.contains("error"));
  const button = row.querySelector('[data-action="transmit-claim"]');
  if (button && button.dataset.state !== "transmitted") {
    button.disabled = true;
    button.dataset.state = "transmitted";
    button.innerHTML = TRANSMITTED_ICON_SVG;
    button.title = "Transmitted";
  }
}

function getReadyTransmittalGroups() {
  const rows = Array.from(claimsBody.querySelectorAll("tr[data-claim-row].selected"));
  const groups = new Map();
  rows.forEach((row) => {
    const button = row.querySelector('[data-action="transmit-claim"]');
    if (!button || button.disabled || button.dataset.state !== "ready") return;
    const transmittalId = button.dataset.transmittalId;
    if (!groups.has(transmittalId)) groups.set(transmittalId, []);
    groups.get(transmittalId).push(row);
  });
  return { rows, groups };
}

function areTransmittalGroupsComplete(groups) {
  return groups.size > 0 && Array.from(groups.values()).every((rows) => {
    const expectedCount = Number(rows[0]?.dataset.transmittalClaimCount);
    const selectedIds = new Set(rows.map((row) => row.dataset.claimId).filter(Boolean));
    return Number.isInteger(expectedCount)
      && expectedCount > 0
      && rows.length === expectedCount
      && selectedIds.size === expectedCount;
  });
}

function getFailedTransmittalGroups() {
  const rows = Array.from(claimsBody.querySelectorAll("tr[data-claim-row].selected"));
  const groups = new Map();
  if (!areSelectedRowsResubmittable(rows)) return { rows, groups };
  rows.forEach((row) => {
    const transmittalId = row.dataset.transmittalId;
    if (!groups.has(transmittalId)) groups.set(transmittalId, []);
    groups.get(transmittalId).push(row);
  });
  return { rows, groups };
}

function areSelectedRowsResubmittable(rows) {
  if (!rows.length || !rows.every((row) =>
    row.dataset.transmittalId
    && String(row.dataset.transmittalStatus || "").trim().toUpperCase() === "TRANSMIT ERROR"
  )) return false;

  const groups = new Map();
  rows.forEach((row) => {
    const transmittalId = row.dataset.transmittalId;
    if (!groups.has(transmittalId)) groups.set(transmittalId, []);
    groups.get(transmittalId).push(row);
  });
  return areTransmittalGroupsComplete(groups);
}

function closeTransmitAllConfirm(onKey) {
  document.removeEventListener("keydown", onKey);
  document.getElementById("modalRoot").innerHTML = "";
}

function showTransmitClaimConfirm(transmittalNumber, onConfirm) {
  const root = document.getElementById("modalRoot");
  root.innerHTML = `
    <div class="modal-overlay">
      <div class="modal-box">
        <h3>Confirm Transmit</h3>
        <p>Transmit transmittal ${String(transmittalNumber || "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]))} to PhilHealth now?\n\nThis action submits the claim for processing and cannot be undone.</p>
        <div class="modal-actions">
          <button class="cyber-btn" id="transmitClaimCancelBtn" type="button">CANCEL</button>
          <button class="cyber-btn danger" id="transmitClaimConfirmBtn" type="button">YES, TRANSMIT</button>
        </div>
      </div>
    </div>`;
  function close() {
    closeTransmitAllConfirm(onKey);
  }
  function onKey(event) {
    if (event.key === "Escape") close();
  }
  document.getElementById("transmitClaimCancelBtn").addEventListener("click", close);
  document.getElementById("transmitClaimConfirmBtn").addEventListener("click", () => {
    close();
    onConfirm();
  });
  root.querySelector(".modal-overlay").addEventListener("click", (event) => {
    if (event.target === event.currentTarget) close();
  });
  document.addEventListener("keydown", onKey);
  document.getElementById("transmitClaimCancelBtn").focus();
}

function showTransmitAllConfirm(transmittalCount, rowCount, onConfirm) {
  const root = document.getElementById("modalRoot");
  root.innerHTML = `
    <div class="modal-overlay">
      <div class="modal-box">
        <h3>Confirm Batch Transmit</h3>
        <p>Transmit ${transmittalCount} draft transmittal${transmittalCount === 1 ? "" : "s"} selected from ${rowCount} selected claim row${rowCount === 1 ? "" : "s"} to PhilHealth now? Every claim in each transmittal must be selected. Beacon submits each transmittal as one unit.</p>
        <div class="modal-actions">
          <button class="cyber-btn" id="transmitAllCancelBtn" type="button">CANCEL</button>
          <button class="cyber-btn danger" id="transmitAllConfirmBtn" type="button">YES, TRANSMIT BATCH</button>
        </div>
      </div>
    </div>`;
  function close() {
    closeTransmitAllConfirm(onKey);
  }
  function onKey(event) {
    if (event.key === "Escape") close();
  }
  document.getElementById("transmitAllCancelBtn").addEventListener("click", close);
  document.getElementById("transmitAllConfirmBtn").addEventListener("click", () => {
    close();
    onConfirm();
  });
  root.querySelector(".modal-overlay").addEventListener("click", (event) => {
    if (event.target === event.currentTarget) close();
  });
  document.addEventListener("keydown", onKey);
  document.getElementById("transmitAllCancelBtn").focus();
}

function showResubmitAllConfirm(transmittalCount, rowCount, onConfirm) {
  const root = document.getElementById("modalRoot");
  root.innerHTML = `
    <div class="modal-overlay">
      <div class="modal-box">
        <h3>Confirm Batch Resubmit</h3>
        <p>Resubmit ${transmittalCount} failed transmittal${transmittalCount === 1 ? "" : "s"} selected from ${rowCount} selected claim row${rowCount === 1 ? "" : "s"}? Every claim in each transmittal must be selected. Beacon submits each transmittal as one unit.</p>
        <div class="modal-actions">
          <button class="cyber-btn" id="resubmitAllCancelBtn" type="button">CANCEL</button>
          <button class="cyber-btn danger" id="resubmitAllConfirmBtn" type="button">YES, RESUBMIT</button>
        </div>
      </div>
    </div>`;
  function close() { closeTransmitAllConfirm(onKey); }
  function onKey(event) { if (event.key === "Escape") close(); }
  document.getElementById("resubmitAllCancelBtn").addEventListener("click", close);
  document.getElementById("resubmitAllConfirmBtn").addEventListener("click", () => {
    close();
    onConfirm();
  });
  root.querySelector(".modal-overlay").addEventListener("click", (event) => {
    if (event.target === event.currentTarget) close();
  });
  document.addEventListener("keydown", onKey);
  document.getElementById("resubmitAllCancelBtn").focus();
}

function getDraftClaimsForSoa() {
  return Array.from(claimsBody.querySelectorAll("tr[data-claim-row].selected"))
    .filter((row) => row.querySelector('[data-action="edit-claim"]')
      && String(row.dataset.transmittalStatus || "").trim().toUpperCase() === "DRAFT");
}

function getClaimsForBatchFinalization() {
  return Array.from(claimsBody.querySelectorAll("tr[data-claim-row].selected"))
    .filter((row) => row.dataset.transmittalId && row.dataset.claimId
      && ["DRAFT", "TRANSMIT ERROR"].includes(String(row.dataset.transmittalStatus || "").trim().toUpperCase()));
}

function getClaimsForEligibilityValidation() {
  return Array.from(claimsBody.querySelectorAll("tr[data-claim-row].selected"))
    .filter((row) => row.dataset.transmittalId && row.dataset.claimId
      && ["DRAFT", "TRANSMIT ERROR"].includes(String(row.dataset.transmittalStatus || "").trim().toUpperCase()));
}

function showDeleteClaimsConfirm(claimCount, onConfirm) {
  const root = document.getElementById("modalRoot");
  root.innerHTML = `
    <div class="modal-overlay">
      <div class="modal-box">
        <h3>Confirm Draft Claim Deletion</h3>
        <p>Permanently delete all documents attached to the ${claimCount} selected draft claim${claimCount === 1 ? "" : "s"} (including generated SOA, CF4, CSF, COE, OTH, and HDA documents), then delete the claims? Afterward, any of their DRAFT transmittals that are empty will also be deleted. This cannot be undone; transmittals containing other claims will be kept.</p>
        <div class="modal-actions">
          <button class="cyber-btn" id="deleteClaimsCancelBtn" type="button">CANCEL</button>
          <button class="cyber-btn danger" id="deleteClaimsConfirmBtn" type="button">YES, DELETE DRAFTS</button>
        </div>
      </div>
    </div>`;
  function close() {
    closeTransmitAllConfirm(onKey);
  }
  function onKey(event) {
    if (event.key === "Escape") close();
  }
  document.getElementById("deleteClaimsCancelBtn").addEventListener("click", close);
  document.getElementById("deleteClaimsConfirmBtn").addEventListener("click", () => {
    close();
    onConfirm();
  });
  root.querySelector(".modal-overlay").addEventListener("click", (event) => {
    if (event.target === event.currentTarget) close();
  });
  document.addEventListener("keydown", onKey);
  document.getElementById("deleteClaimsCancelBtn").focus();
}

async function runDeleteClaims() {
  const rows = getDraftClaimsForSoa();
  if (!rows.length) {
    setTransmitAllStatus("Select at least one draft claim to delete.", true);
    return;
  }

  const button = document.getElementById("deleteClaimsButton");
  const unlockToolbar = lockClaimsToolbar(button);
  const batchStartedAt = performance.now();
  let deleted = 0;
  let failed = 0;
  let deletedTransmittals = 0;
  let keptTransmittals = 0;
  const transmittalMessages = [];
  const transmittals = new Map();
  rows.forEach((row) => {
    const claimAction = row.querySelector('[data-action="edit-claim"]');
    const transmittalId = claimAction.dataset.transmittalId;
    if (!transmittals.has(transmittalId)) {
      transmittals.set(transmittalId, {
        number: row.dataset.transmittalNumber,
        failed: false,
      });
    }
  });
  setToolbarLoading(button, true);
  try {
    for (let index = 0; index < rows.length && !batchStopRequested; index += 1) {
      const row = rows[index];
      const claimAction = row.querySelector('[data-action="edit-claim"]');
      const { transmittalId, claimId } = claimAction.dataset;
      setTransmitAllStatus(`Deleting claim ${index + 1} of ${rows.length}: ${row.dataset.transmittalNumber}...`);
      try {
        await editorRequest(`/api/beacon/finalize-claims/${transmittalId}/${claimId}`, {
          method: "DELETE",
        }, true);
        row.remove();
        deleted += 1;
      } catch (error) {
        transmittals.get(transmittalId).failed = true;
        setBeaconMessage(row, `Claim deletion failed: ${error.message}`, true);
        failed += 1;
      }
    }

    let transmittalIndex = 0;
    for (const [transmittalId, transmittal] of transmittals) {
      if (batchStopRequested) break;
      transmittalIndex += 1;
      if (transmittal.failed) {
        keptTransmittals += 1;
        transmittalMessages.push(`${transmittal.number}: claim deletion failed`);
        continue;
      }
      setTransmitAllStatus(`Removing empty DRAFT transmittal ${transmittalIndex} of ${transmittals.size}: ${transmittal.number}...`);
      try {
        await editorRequest(`/api/beacon/finalize-claims/${transmittalId}`, {
          method: "DELETE",
        }, true);
        deletedTransmittals += 1;
      } catch (error) {
        keptTransmittals += 1;
        transmittalMessages.push(`${transmittal.number}: ${error.message}`);
      }
    }

    const remainingRows = claimsBody.querySelectorAll("tr[data-claim-row]");
    const summaryItem = (label) => Array.from(summary.children)
      .find((item) => item.querySelector("strong")?.textContent === `${label}: `);
    const claimSummary = summaryItem("Claims");
    if (claimSummary?.lastChild) claimSummary.lastChild.textContent = String(remainingRows.length);
    const transmittalSummary = summaryItem("Transmittals Found");
    if (transmittalSummary?.lastChild) {
      const currentCount = Number(transmittalSummary.lastChild.textContent);
      if (Number.isFinite(currentCount)) {
        transmittalSummary.lastChild.textContent = String(Math.max(0, currentCount - deletedTransmittals));
      }
    }
    if (!remainingRows.length) {
      const row = document.createElement("tr");
      const cell = document.createElement("td");
      cell.className = "message";
      cell.colSpan = 9;
      cell.textContent = "No claims remain in the current lookup.";
      row.append(cell);
      claimsBody.append(row);
    }

    const errors = failed + keptTransmittals;
    setTransmitAllStatus(
      `Deleted ${deleted} claim${deleted === 1 ? "" : "s"} and ${deletedTransmittals} empty DRAFT transmittal${deletedTransmittals === 1 ? "" : "s"}; ${failed} claim${failed === 1 ? "" : "s"} failed and ${keptTransmittals} transmittal${keptTransmittals === 1 ? "" : "s"} kept.`
      + (transmittalMessages.length ? ` ${transmittalMessages.join("; ")}` : "")
      + (batchStopRequested ? " Batch stopped by request." : ""),
      errors > 0,
    );
  } finally {
    setToolbarLoading(button, false);
    const wasStopped = batchStopRequested;
    unlockToolbar();
    await recordEditClaimsBatchHistory(
      "Edit Claims - Delete Draft Claims",
      batchStartedAt,
      deleted,
      failed + keptTransmittals,
      wasStopped,
    );
  }
}

function showGenerateCf4AllConfirm(claimCount, onConfirm) {
  const root = document.getElementById("modalRoot");
  root.innerHTML = `
    <div class="modal-overlay">
      <div class="modal-box">
        <h3>Confirm Batch CF4 Generation</h3>
        <p>Generate and upload CF4 for ${claimCount} draft claim${claimCount === 1 ? "" : "s"}, one at a time?</p>
        <div class="modal-actions">
          <button class="cyber-btn" id="generateCf4AllCancelBtn" type="button">CANCEL</button>
          <button class="cyber-btn danger" id="generateCf4AllConfirmBtn" type="button">YES, GENERATE BATCH</button>
        </div>
      </div>
    </div>`;
  function close() {
    closeTransmitAllConfirm(onKey);
  }
  function onKey(event) {
    if (event.key === "Escape") close();
  }
  document.getElementById("generateCf4AllCancelBtn").addEventListener("click", close);
  document.getElementById("generateCf4AllConfirmBtn").addEventListener("click", () => {
    close();
    onConfirm();
  });
  root.querySelector(".modal-overlay").addEventListener("click", (event) => {
    if (event.target === event.currentTarget) close();
  });
  document.addEventListener("keydown", onKey);
  document.getElementById("generateCf4AllCancelBtn").focus();
}

function showGenerateSoaAllConfirm(claimCount, onConfirm) {
  const root = document.getElementById("modalRoot");
  root.innerHTML = `
    <div class="modal-overlay">
      <div class="modal-box">
        <h3>Confirm Batch SOA Generation</h3>
        <p>Generate and upload SOA for ${claimCount} draft claim${claimCount === 1 ? "" : "s"}, one at a time?</p>
        <div class="modal-actions">
          <button class="cyber-btn" id="generateSoaAllCancelBtn" type="button">CANCEL</button>
          <button class="cyber-btn danger" id="generateSoaAllConfirmBtn" type="button">YES, GENERATE BATCH</button>
        </div>
      </div>
    </div>`;
  function close() {
    closeTransmitAllConfirm(onKey);
  }
  function onKey(event) {
    if (event.key === "Escape") close();
  }
  document.getElementById("generateSoaAllCancelBtn").addEventListener("click", close);
  document.getElementById("generateSoaAllConfirmBtn").addEventListener("click", () => {
    close();
    onConfirm();
  });
  root.querySelector(".modal-overlay").addEventListener("click", (event) => {
    if (event.target === event.currentTarget) close();
  });
  document.addEventListener("keydown", onKey);
  document.getElementById("generateSoaAllCancelBtn").focus();
}

async function runGenerateCf4All() {
  const rows = getDraftClaimsForSoa();
  if (!rows.length) {
    setTransmitAllStatus("Select at least one draft claim for CF4 generation.", true);
    return;
  }

  const button = document.getElementById("generateCf4AllButton");
  const unlockToolbar = lockClaimsToolbar(button);
  const batchStartedAt = performance.now();
  let generated = 0;
  let failed = 0;
  button.disabled = true;
  document.getElementById("removeSoaAllButton").disabled = true;
  document.getElementById("removeGeneratedSoaAllButton").disabled = true;
  transmitAllButton.disabled = true;
  setToolbarLoading(button, true);
  try {
    for (let index = 0; index < rows.length && !batchStopRequested; index += 1) {
      const row = rows[index];
      const claimAction = row.querySelector('[data-action="edit-claim"]');
      const { transmittalId, claimId } = claimAction.dataset;
      setTransmitAllStatus(`Generating CF4 ${index + 1} of ${rows.length}: ${row.dataset.transmittalNumber}...`);
      try {
        await editorRequest(`/api/beacon/finalize-claims/${transmittalId}/${claimId}/cf4-generate`, {
          method: "POST",
          body: JSON.stringify({}),
        }, true);
        setBeaconMessage(row, "CF4 generated in Beacon.");
        generated += 1;
      } catch (error) {
        setBeaconMessage(row, `CF4 generation failed: ${error.message}`, true);
        failed += 1;
      }
    }
    setTransmitAllStatus((failed
      ? `CF4 generated for ${generated} claim${generated === 1 ? "" : "s"}; ${failed} failed. Check Beacon Message for details.`
      : `CF4 generated for all ${generated} draft claim${generated === 1 ? "" : "s"}.`)
      + (batchStopRequested ? " Batch stopped by request." : ""), failed > 0);
  } finally {
    setToolbarLoading(button, false);
    button.disabled = false;
    document.getElementById("removeSoaAllButton").disabled = false;
    document.getElementById("removeGeneratedSoaAllButton").disabled = false;
    transmitAllButton.disabled = false;
    const wasStopped = batchStopRequested;
    unlockToolbar();
    await recordEditClaimsBatchHistory(
      "Edit Claims - Generate CF4",
      batchStartedAt,
      generated,
      failed,
      wasStopped,
    );
  }
}

async function runGenerateSoaAll() {
  const rows = getDraftClaimsForSoa();
  if (!rows.length) {
    setTransmitAllStatus("Select at least one draft claim for SOA generation.", true);
    return;
  }

  const button = document.getElementById("generateSoaAllButton");
  const unlockToolbar = lockClaimsToolbar(button);
  const batchStartedAt = performance.now();
  let generated = 0;
  let failed = 0;
  button.disabled = true;
  document.getElementById("removeSoaAllButton").disabled = true;
  document.getElementById("removeGeneratedSoaAllButton").disabled = true;
  transmitAllButton.disabled = true;
  setToolbarLoading(button, true);
  try {
    for (let index = 0; index < rows.length && !batchStopRequested; index += 1) {
      const row = rows[index];
      const claimAction = row.querySelector('[data-action="edit-claim"]');
      const { transmittalId, claimId } = claimAction.dataset;
      setTransmitAllStatus(`Generating SOA ${index + 1} of ${rows.length}: ${row.dataset.transmittalNumber}...`);
      try {
        await editorRequest(`/api/beacon/finalize-claims/${transmittalId}/${claimId}/soa/generate`, {
          method: "POST",
          body: JSON.stringify({}),
        }, true);
        setBeaconMessage(row, "SOA generated in Beacon.");
        generated += 1;
      } catch (error) {
        setBeaconMessage(row, `SOA generation failed: ${error.message}`, true);
        failed += 1;
      }
    }
    setTransmitAllStatus((failed
      ? `SOA generated for ${generated} claim${generated === 1 ? "" : "s"}; ${failed} failed. Check Beacon Message for details.`
      : `SOA generated for all ${generated} draft claim${generated === 1 ? "" : "s"}.`)
      + (batchStopRequested ? " Batch stopped by request." : ""), failed > 0);
  } finally {
    setToolbarLoading(button, false);
    button.disabled = false;
    document.getElementById("removeSoaAllButton").disabled = false;
    document.getElementById("removeGeneratedSoaAllButton").disabled = false;
    transmitAllButton.disabled = false;
    const wasStopped = batchStopRequested;
    unlockToolbar();
    await recordEditClaimsBatchHistory(
      "Edit Claims - Generate SOA",
      batchStartedAt,
      generated,
      failed,
      wasStopped,
    );
  }
}

function showRemoveSoaAllConfirm(claimCount, onConfirm) {
  const root = document.getElementById("modalRoot");
  root.innerHTML = `
    <div class="modal-overlay">
      <div class="modal-box">
        <h3>Confirm Batch SOA Charge Removal</h3>
        <p>Remove SOA charge data from ${claimCount} draft claim${claimCount === 1 ? "" : "s"}, one at a time? Claims with payment receipts will not be changed.</p>
        <div class="modal-actions">
          <button class="cyber-btn" id="removeSoaAllCancelBtn" type="button">CANCEL</button>
          <button class="cyber-btn danger" id="removeSoaAllConfirmBtn" type="button">YES, REMOVE BATCH</button>
        </div>
      </div>
    </div>`;
  function close() {
    closeTransmitAllConfirm(onKey);
  }
  function onKey(event) {
    if (event.key === "Escape") close();
  }
  document.getElementById("removeSoaAllCancelBtn").addEventListener("click", close);
  document.getElementById("removeSoaAllConfirmBtn").addEventListener("click", () => {
    close();
    onConfirm();
  });
  root.querySelector(".modal-overlay").addEventListener("click", (event) => {
    if (event.target === event.currentTarget) close();
  });
  document.addEventListener("keydown", onKey);
  document.getElementById("removeSoaAllCancelBtn").focus();
}

function showRemoveGeneratedSoaAllConfirm(claimCount, onConfirm) {
  const root = document.getElementById("modalRoot");
  root.innerHTML = `
    <div class="modal-overlay">
      <div class="modal-box">
        <h3>Confirm Batch Generated SOA Removal</h3>
        <p>Delete generated eSOA documents from ${claimCount} draft claim${claimCount === 1 ? "" : "s"}, one at a time? SOA charge data will remain.</p>
        <div class="modal-actions">
          <button class="cyber-btn" id="removeGeneratedSoaAllCancelBtn" type="button">CANCEL</button>
          <button class="cyber-btn danger" id="removeGeneratedSoaAllConfirmBtn" type="button">YES, REMOVE BATCH</button>
        </div>
      </div>
    </div>`;
  function close() {
    closeTransmitAllConfirm(onKey);
  }
  function onKey(event) {
    if (event.key === "Escape") close();
  }
  document.getElementById("removeGeneratedSoaAllCancelBtn").addEventListener("click", close);
  document.getElementById("removeGeneratedSoaAllConfirmBtn").addEventListener("click", () => {
    close();
    onConfirm();
  });
  root.querySelector(".modal-overlay").addEventListener("click", (event) => {
    if (event.target === event.currentTarget) close();
  });
  document.addEventListener("keydown", onKey);
  document.getElementById("removeGeneratedSoaAllCancelBtn").focus();
}

function showRemoveGeneratedCf4AllConfirm(claimCount, onConfirm) {
  const root = document.getElementById("modalRoot");
  root.innerHTML = `
    <div class="modal-overlay">
      <div class="modal-box">
        <h3>Confirm Batch Generated CF4 Removal</h3>
        <p>Delete generated CF4 documents from ${claimCount} draft claim${claimCount === 1 ? "" : "s"}, one at a time? CF4 values entered in Beacon will remain.</p>
        <div class="modal-actions">
          <button class="cyber-btn" id="removeGeneratedCf4AllCancelBtn" type="button">CANCEL</button>
          <button class="cyber-btn danger" id="removeGeneratedCf4AllConfirmBtn" type="button">YES, REMOVE BATCH</button>
        </div>
      </div>
    </div>`;
  function close() {
    closeTransmitAllConfirm(onKey);
  }
  function onKey(event) {
    if (event.key === "Escape") close();
  }
  document.getElementById("removeGeneratedCf4AllCancelBtn").addEventListener("click", close);
  document.getElementById("removeGeneratedCf4AllConfirmBtn").addEventListener("click", () => {
    close();
    onConfirm();
  });
  root.querySelector(".modal-overlay").addEventListener("click", (event) => {
    if (event.target === event.currentTarget) close();
  });
  document.addEventListener("keydown", onKey);
  document.getElementById("removeGeneratedCf4AllCancelBtn").focus();
}

async function runRemoveGeneratedSoaAll() {
  const rows = getDraftClaimsForSoa();
  if (!rows.length) {
    setTransmitAllStatus("Select at least one draft claim for generated SOA removal.", true);
    return;
  }

  const button = document.getElementById("removeGeneratedSoaAllButton");
  const unlockToolbar = lockClaimsToolbar(button);
  const otherControls = [
    transmitAllButton,
    document.getElementById("generateCf4AllButton"),
    document.getElementById("removeSoaAllButton"),
  ];
  const batchStartedAt = performance.now();
  let removed = 0;
  let failed = 0;
  button.disabled = true;
  otherControls.forEach((control) => { control.disabled = true; });
  setToolbarLoading(button, true);
  try {
    for (let index = 0; index < rows.length && !batchStopRequested; index += 1) {
      const row = rows[index];
      const claimAction = row.querySelector('[data-action="edit-claim"]');
      const { transmittalId, claimId } = claimAction.dataset;
      setTransmitAllStatus(`Removing generated SOA ${index + 1} of ${rows.length}: ${row.dataset.transmittalNumber}...`);
      try {
        const result = await editorRequest(`/api/beacon/finalize-claims/${transmittalId}/${claimId}/soa/generated`, {
          method: "DELETE",
        }, true);
        setBeaconMessage(row, `Generated eSOA document${result.document_count === 1 ? "" : "s"} removed (${result.document_count || 0}).`);
        removed += 1;
      } catch (error) {
        setBeaconMessage(row, `Generated eSOA removal failed: ${error.message}`, true);
        failed += 1;
      }
    }
    setTransmitAllStatus((failed
      ? `Generated eSOA documents removed from ${removed} claim${removed === 1 ? "" : "s"}; ${failed} failed. Check Beacon Message for details.`
      : `Generated eSOA documents removed from all ${removed} draft claim${removed === 1 ? "" : "s"}.`)
      + (batchStopRequested ? " Batch stopped by request." : ""), failed > 0);
  } finally {
    setToolbarLoading(button, false);
    button.disabled = false;
    otherControls.forEach((control) => { control.disabled = false; });
    const wasStopped = batchStopRequested;
    unlockToolbar();
    await recordEditClaimsBatchHistory(
      "Edit Claims - Remove Generated SOA",
      batchStartedAt,
      removed,
      failed,
      wasStopped,
    );
  }
}

async function runRemoveGeneratedCf4All() {
  const rows = getDraftClaimsForSoa();
  if (!rows.length) {
    setTransmitAllStatus("Select at least one draft claim for generated CF4 removal.", true);
    return;
  }

  const button = document.getElementById("removeGeneratedCf4AllButton");
  const unlockToolbar = lockClaimsToolbar(button);
  const otherControls = [
    transmitAllButton,
    document.getElementById("generateCf4AllButton"),
    document.getElementById("generateSoaAllButton"),
    document.getElementById("removeGeneratedSoaAllButton"),
    document.getElementById("removeSoaAllButton"),
  ];
  const batchStartedAt = performance.now();
  let removed = 0;
  let failed = 0;
  button.disabled = true;
  otherControls.forEach((control) => { control.disabled = true; });
  setToolbarLoading(button, true);
  try {
    for (let index = 0; index < rows.length && !batchStopRequested; index += 1) {
      const row = rows[index];
      const claimAction = row.querySelector('[data-action="edit-claim"]');
      const { transmittalId, claimId } = claimAction.dataset;
      setTransmitAllStatus(`Removing generated CF4 ${index + 1} of ${rows.length}: ${row.dataset.transmittalNumber}...`);
      try {
        const result = await editorRequest(`/api/beacon/finalize-claims/${transmittalId}/${claimId}/cf4/generated`, {
          method: "DELETE",
        }, true);
        setBeaconMessage(row, `Generated CF4 document${result.document_count === 1 ? "" : "s"} removed (${result.document_count || 0}).`);
        removed += 1;
      } catch (error) {
        setBeaconMessage(row, `Generated CF4 removal failed: ${error.message}`, true);
        failed += 1;
      }
    }
    setTransmitAllStatus((failed
      ? `Generated CF4 documents removed from ${removed} claim${removed === 1 ? "" : "s"}; ${failed} failed. Check Beacon Message for details.`
      : `Generated CF4 documents removed from all ${removed} draft claim${removed === 1 ? "" : "s"}.`)
      + (batchStopRequested ? " Batch stopped by request." : ""), failed > 0);
  } finally {
    setToolbarLoading(button, false);
    button.disabled = false;
    otherControls.forEach((control) => { control.disabled = false; });
    const wasStopped = batchStopRequested;
    unlockToolbar();
    await recordEditClaimsBatchHistory(
      "Edit Claims - Remove Generated CF4",
      batchStartedAt,
      removed,
      failed,
      wasStopped,
    );
  }
}

async function runRemoveSoaAll() {
  const rows = getDraftClaimsForSoa();
  if (!rows.length) {
    setTransmitAllStatus("Select at least one draft claim for SOA removal.", true);
    return;
  }

  const button = document.getElementById("removeSoaAllButton");
  const unlockToolbar = lockClaimsToolbar(button);
  const cf4Button = document.getElementById("generateCf4AllButton");
  const batchStartedAt = performance.now();
  let removed = 0;
  let failed = 0;
  button.disabled = true;
  cf4Button.disabled = true;
  document.getElementById("removeGeneratedSoaAllButton").disabled = true;
  transmitAllButton.disabled = true;
  setToolbarLoading(button, true);
  try {
    for (let index = 0; index < rows.length && !batchStopRequested; index += 1) {
      const row = rows[index];
      const claimAction = row.querySelector('[data-action="edit-claim"]');
      const { transmittalId, claimId } = claimAction.dataset;
      setTransmitAllStatus(`Removing SOA ${index + 1} of ${rows.length}: ${row.dataset.transmittalNumber}...`);
      try {
        const result = await editorRequest(`/api/beacon/finalize-claims/${transmittalId}/${claimId}/soa`, {
          method: "DELETE",
        }, true);
        setBeaconMessage(row, `SOA data removed (${result.med_count || 0} MED, ${result.xlso_count || 0} XLSO rows).`);
        removed += 1;
      } catch (error) {
        setBeaconMessage(row, `SOA removal failed: ${error.message}`, true);
        failed += 1;
      }
    }
    setTransmitAllStatus((failed
      ? `SOA data removed from ${removed} claim${removed === 1 ? "" : "s"}; ${failed} failed. Check Beacon Message for details.`
      : `SOA data removed from all ${removed} draft claim${removed === 1 ? "" : "s"}.`)
      + (batchStopRequested ? " Batch stopped by request." : ""), failed > 0);
  } finally {
    setToolbarLoading(button, false);
    button.disabled = false;
    cf4Button.disabled = false;
    document.getElementById("removeGeneratedSoaAllButton").disabled = false;
    transmitAllButton.disabled = false;
    const wasStopped = batchStopRequested;
    unlockToolbar();
    await recordEditClaimsBatchHistory(
      "Edit Claims - Remove SOA Charges",
      batchStartedAt,
      removed,
      failed,
      wasStopped,
    );
  }
}

async function runChangeArAll() {
  const rows = getDraftClaimsForSoa();
  if (!rows.length) {
    setTransmitAllStatus("Select at least one draft claim for Account Receivable updates.", true);
    return;
  }

  const button = document.getElementById("changeArAllButton");
  const unlockToolbar = lockClaimsToolbar(button);
  setToolbarLoading(button, true);
  let saved;
  try {
    saved = await editorRequest("/api/cf2/account-receivable");
  } catch (error) {
    setToolbarLoading(button, false);
    unlockToolbar();
    setTransmitAllStatus(error.message || "Could not load Account Receivable details.", true);
    return;
  }
  if (!saved.name && !saved.designation && !saved.number) {
    setToolbarLoading(button, false);
    unlockToolbar();
    setTransmitAllStatus("Save Account Receivable details in CF2 first.", true);
    return;
  }

  const batchStartedAt = performance.now();
  const controls = [
    button,
    transmitAllButton,
    document.getElementById("generateCf4AllButton"),
    document.getElementById("removeSoaAllButton"),
    document.getElementById("removeGeneratedSoaAllButton"),
  ];
  controls.forEach((control) => { control.disabled = true; });
  setToolbarLoading(button, true);
  let updated = 0;
  let failed = 0;
  try {
    for (let index = 0; index < rows.length && !batchStopRequested; index += 1) {
      const row = rows[index];
      const editButton = row.querySelector('[data-action="edit-claim"]');
      const { transmittalId, claimId } = editButton.dataset;
      setTransmitAllStatus(`Updating Account Receivable ${index + 1} of ${rows.length}: ${row.dataset.transmittalNumber}...`);
      try {
        await editorRequest(`/api/beacon/finalize-claims/${transmittalId}/${claimId}/receivable`, {
          method: "POST",
          body: JSON.stringify({ ...saved, date_mode: "last_treatment" }),
        }, true);
        setBeaconMessage(row, "Account Receivable and CF2 PDF Date Signed updated.");
        updated += 1;
      } catch (error) {
        setBeaconMessage(row, `Account Receivable update failed: ${error.message}`, true);
        failed += 1;
      }
    }
    setTransmitAllStatus((failed
      ? `Account Receivable updated for ${updated} claim${updated === 1 ? "" : "s"}; ${failed} failed. Check Beacon Message for details.`
      : `Account Receivable updated for all ${updated} draft claim${updated === 1 ? "" : "s"}.`)
      + (batchStopRequested ? " Batch stopped by request." : ""), failed > 0);
  } finally {
    setToolbarLoading(button, false);
    button.disabled = false;
    controls.slice(1).forEach((control) => { control.disabled = false; });
    const wasStopped = batchStopRequested;
    unlockToolbar();
    await recordEditClaimsBatchHistory(
      "Edit Claims - Update Account Receivable",
      batchStartedAt,
      updated,
      failed,
      wasStopped,
    );
  }
}

function showChangeArAllConfirm(claimCount, onConfirm) {
  const root = document.getElementById("modalRoot");
  root.innerHTML = `
    <div class="modal-overlay">
      <div class="modal-box">
        <h3>Confirm Batch Account Receivable Update</h3>
        <p>Apply the saved CF2 Account Receivable name, designation, and contact number to ${claimCount} draft claim${claimCount === 1 ? "" : "s"}? Each CF2 PDF Date Signed will be set to that claim's latest treatment date.</p>
        <div class="modal-actions">
          <button class="cyber-btn" id="changeArAllCancelBtn" type="button">CANCEL</button>
          <button class="cyber-btn danger" id="changeArAllConfirmBtn" type="button">YES, UPDATE BATCH</button>
        </div>
      </div>
    </div>`;
  function close() {
    closeTransmitAllConfirm(onKey);
  }
  function onKey(event) {
    if (event.key === "Escape") close();
  }
  document.getElementById("changeArAllCancelBtn").addEventListener("click", close);
  document.getElementById("changeArAllConfirmBtn").addEventListener("click", () => {
    close();
    onConfirm().catch((error) => setTransmitAllStatus(error.message || "Account Receivable update failed.", true));
  });
  root.querySelector(".modal-overlay").addEventListener("click", (event) => {
    if (event.target === event.currentTarget) close();
  });
  document.addEventListener("keydown", onKey);
  document.getElementById("changeArAllCancelBtn").focus();
}

async function runTransmitAll() {
  const { groups } = getReadyTransmittalGroups();
  if (!areTransmittalGroupsComplete(groups)) {
    setTransmitAllStatus("Select every claim in each ready DRAFT transmittal to transmit.", true);
    return;
  }

  const entries = Array.from(groups.entries());
  const batchStartedAt = performance.now();
  const unlockToolbar = lockClaimsToolbar(transmitAllButton);
  transmitAllButton.disabled = true;
  document.getElementById("generateCf4AllButton").disabled = true;
  document.getElementById("removeSoaAllButton").disabled = true;
  document.getElementById("removeGeneratedSoaAllButton").disabled = true;
  setToolbarLoading(transmitAllButton, true);
  let transmitted = 0;
  let failed = 0;
  let rowTotal = 0;
  try {
    for (let index = 0; index < entries.length && !batchStopRequested; index += 1) {
      const [transmittalId, groupRows] = entries[index];
      const primaryRow = groupRows[0];
      const button = primaryRow.querySelector('[data-action="transmit-claim"]');
      const transmittalNumber = primaryRow.dataset.transmittalNumber;
      setTransmitAllStatus(`Transmitting ${index + 1} of ${entries.length}: ${transmittalNumber}...`);
      if (!button || button.disabled || button.dataset.state !== "ready") continue;
      try {
        await transmitTransmittal(button, true);
        transmitted += 1;
        rowTotal += groupRows.length;
        claimsBody.querySelectorAll("tr[data-claim-row]").forEach((row) => {
          if (row === primaryRow) return;
          const siblingButton = row.querySelector('[data-action="transmit-claim"]');
          if (siblingButton && siblingButton.dataset.transmittalId === transmittalId) markRowTransmitted(row, primaryRow);
        });
      } catch (error) {
        failed += 1;
      }
    }
    if (failed === 0) {
      setTransmitAllStatus(`Transmitted ${transmitted} transmittal${transmitted === 1 ? "" : "s"} (${rowTotal} row${rowTotal === 1 ? "" : "s"}).${batchStopRequested ? " Batch stopped by request." : ""}`);
    } else {
      setTransmitAllStatus(`${transmitted} transmittal${transmitted === 1 ? "" : "s"} transmitted, ${failed} failed. Check the row messages for details.${batchStopRequested ? " Batch stopped by request." : ""}`, true);
    }
  } finally {
    setToolbarLoading(transmitAllButton, false);
    transmitAllButton.disabled = false;
    document.getElementById("generateCf4AllButton").disabled = false;
    document.getElementById("removeSoaAllButton").disabled = false;
    document.getElementById("removeGeneratedSoaAllButton").disabled = false;
    const wasStopped = batchStopRequested;
    unlockToolbar();
    await recordEditClaimsBatchHistory(
      "Edit Claims - Auto Transmit",
      batchStartedAt,
      rowTotal,
      failed,
      wasStopped,
    );
  }
}

async function runResubmitAll() {
  const { groups } = getFailedTransmittalGroups();
  if (!groups.size) {
    setTransmitAllStatus("Select every claim in each TRANSMIT ERROR transmittal to resubmit.", true);
    return;
  }

  const entries = Array.from(groups.entries());
  const batchStartedAt = performance.now();
  const unlockToolbar = lockClaimsToolbar(resubmitAllButton);
  let resubmitted = 0;
  let resubmittedClaims = 0;
  let failed = 0;
  setToolbarLoading(resubmitAllButton, true);
  try {
    for (let index = 0; index < entries.length && !batchStopRequested; index += 1) {
      const [transmittalId, selectedRows] = entries[index];
      const transmittalNumber = selectedRows[0].dataset.transmittalNumber;
      setTransmitAllStatus(`Resubmitting failed transmittal ${index + 1} of ${entries.length}: ${transmittalNumber}...`);
      try {
        const result = await editorRequest(`/api/beacon/finalize-claims/${transmittalId}/resubmit`, {
          method: "POST",
          body: JSON.stringify({ claim_ids: selectedRows.map((row) => row.dataset.claimId).filter(Boolean) }),
        }, true);
        const details = [result.e_ticket_number && `eTicket ${result.e_ticket_number}`, result.control_number && `TCN ${result.control_number}`].filter(Boolean).join(" | ");
        const affectedRows = Array.from(claimsBody.querySelectorAll("tr[data-claim-row]"))
          .filter((row) => row.dataset.transmittalId === transmittalId);
        affectedRows.forEach((row) => {
          const badge = row.querySelector(".transmittal-status");
          if (badge) {
            badge.className = `transmittal-status ${statusClass(result.status)}`;
            badge.lastChild.textContent = result.status || "TRANSMITTED";
            if (details) badge.title = details;
          }
          row.dataset.transmittalStatus = result.status || "TRANSMITTED";
          setBeaconMessage(row, `Resubmitted successfully.${details ? ` ${details}` : ""}`);
        });
        resubmitted += 1;
        resubmittedClaims += selectedRows.length;
      } catch (error) {
        failed += 1;
        selectedRows.forEach((row) => setBeaconMessage(row, `Resubmit failed: ${error.message}`, true));
      }
    }
    setTransmitAllStatus(`${resubmitted} failed transmittal${resubmitted === 1 ? "" : "s"} resubmitted; ${failed} failed.${batchStopRequested ? " Batch stopped by request." : ""}`, failed > 0);
  } finally {
    setToolbarLoading(resubmitAllButton, false);
    const wasStopped = batchStopRequested;
    unlockToolbar();
    updateSelectionControls();
    await recordEditClaimsBatchHistory(
      "Edit Claims - Resubmit",
      batchStartedAt,
      resubmittedClaims,
      failed,
      wasStopped,
    );
  }
}

async function runFinalizeAll() {
  const rows = getClaimsForBatchFinalization();
  if (!rows.length) {
    setTransmitAllStatus("Select at least one claim in a DRAFT or TRANSMIT ERROR transmittal to finalize.", true);
    return;
  }
  let finalized = 0;
  let skipped = 0;
  let failed = 0;
  const batchStartedAt = performance.now();
  const unlockToolbar = lockClaimsToolbar(finalizeAllButton);
  const controls = [
    finalizeAllButton,
    transmitAllButton,
    document.getElementById("generateCf4AllButton"),
    document.getElementById("removeSoaAllButton"),
    document.getElementById("removeGeneratedSoaAllButton"),
    document.getElementById("changeArAllButton"),
  ];
  controls.forEach((control) => { control.disabled = true; });
  setToolbarLoading(finalizeAllButton, true);
  try {
    for (let index = 0; index < rows.length && !batchStopRequested; index += 1) {
      const row = rows[index];
      const { transmittalId, claimId } = row.dataset;
      setTransmitAllStatus(`Finalizing claim ${index + 1} of ${rows.length}: ${row.dataset.transmittalNumber}...`);
      try {
        const result = await editorRequest(`/api/beacon/finalize-claims/${transmittalId}/${claimId}/finalize`, {
          method: "POST",
          body: JSON.stringify({}),
        }, true);
        if (result.skipped) {
          setBeaconMessage(row, "Already finalized; no changes made.");
          skipped += 1;
        } else {
          const action = result.replaced_existing ? "Final PBEF regenerated and saved" : "Final PBEF generated and saved";
          setBeaconMessage(row, `${action} (${result.tracking_number}).`);
          finalized += 1;
        }
      } catch (error) {
        setBeaconMessage(row, `Finalization failed: ${error.message}`, true);
        failed += 1;
      }
    }
    const parts = [`Finalized ${finalized}`, `${skipped} already finalized`, `${failed} failed`];
    setTransmitAllStatus(`${parts.join("; ")}.${failed ? " Check Beacon Message for details." : ""}${batchStopRequested ? " Batch stopped by request." : ""}`, failed > 0);
  } finally {
    setToolbarLoading(finalizeAllButton, false);
    controls.forEach((control) => { control.disabled = false; });
    const wasStopped = batchStopRequested;
    unlockToolbar();
    await recordEditClaimsBatchHistory(
      "Edit Claims - Auto Finalize",
      batchStartedAt,
      finalized,
      failed,
      wasStopped,
    );
  }
}

async function runValidateAll() {
  const rows = getClaimsForEligibilityValidation();
  if (!rows.length) {
    setTransmitAllStatus("Select at least one claim in a DRAFT or TRANSMIT ERROR transmittal to revalidate.", true);
    return;
  }
  const unlockToolbar = lockClaimsToolbar(validateAllButton);
  const batchStartedAt = performance.now();
  let revalidated = 0;
  let failed = 0;
  setToolbarLoading(validateAllButton, true);
  try {
    for (let index = 0; index < rows.length && !batchStopRequested; index += 1) {
      const row = rows[index];
      setTransmitAllStatus(`Revalidating claim ${index + 1} of ${rows.length}: ${row.dataset.transmittalNumber}...`);
      try {
        await editorRequest(`/api/beacon/finalize-claims/${row.dataset.transmittalId}/${row.dataset.claimId}/validate`, {
          method: "POST",
          body: JSON.stringify({}),
        }, true);
        setBeaconMessage(row, "Eligibility revalidated.");
        revalidated += 1;
      } catch (error) {
        setBeaconMessage(row, `Eligibility revalidation failed: ${error.message}`, true);
        failed += 1;
      }
    }
    setTransmitAllStatus(`${revalidated} claim${revalidated === 1 ? "" : "s"} revalidated; ${failed} failed.${failed ? " Check Beacon Message for details." : ""}${batchStopRequested ? " Batch stopped by request." : ""}`, failed > 0);
  } finally {
    setToolbarLoading(validateAllButton, false);
    const wasStopped = batchStopRequested;
    unlockToolbar();
    updateSelectionControls();
    await recordEditClaimsBatchHistory(
      "Edit Claims - Revalidate Eligibility",
      batchStartedAt,
      revalidated,
      failed,
      wasStopped,
    );
  }
}

function showValidateAllConfirm(claimCount, onConfirm) {
  const root = document.getElementById("modalRoot");
  root.innerHTML = `
    <div class="modal-overlay">
      <div class="modal-box">
        <h3>Confirm Eligibility Revalidation</h3>
        <p>Revalidate eligibility for ${claimCount} selected claim${claimCount === 1 ? "" : "s"} in DRAFT or TRANSMIT ERROR transmittals, one at a time?</p>
        <div class="modal-actions">
          <button class="cyber-btn" id="validateAllCancelBtn" type="button">CANCEL</button>
          <button class="cyber-btn danger" id="validateAllConfirmBtn" type="button">YES, REVALIDATE</button>
        </div>
      </div>
    </div>`;
  function close() { closeTransmitAllConfirm(onKey); }
  function onKey(event) { if (event.key === "Escape") close(); }
  document.getElementById("validateAllCancelBtn").addEventListener("click", close);
  document.getElementById("validateAllConfirmBtn").addEventListener("click", () => {
    close();
    onConfirm();
  });
  root.querySelector(".modal-overlay").addEventListener("click", (event) => {
    if (event.target === event.currentTarget) close();
  });
  document.addEventListener("keydown", onKey);
  document.getElementById("validateAllCancelBtn").focus();
}

function showFinalizeAllConfirm(claimCount, onConfirm) {
  const root = document.getElementById("modalRoot");
  root.innerHTML = `
    <div class="modal-overlay">
      <div class="modal-box">
        <h3>Confirm Batch Auto Finalize</h3>
        <p>Generate a final PBEF for ${claimCount} selected claim${claimCount === 1 ? "" : "s"} in DRAFT or TRANSMIT ERROR transmittals, one at a time? Revalidate eligibility separately first. Existing PBEFs in TRANSMIT ERROR transmittals will be regenerated; already-finalized DRAFT claims will be skipped.</p>
        <div class="modal-actions">
          <button class="cyber-btn" id="finalizeAllCancelBtn" type="button">CANCEL</button>
          <button class="cyber-btn danger" id="finalizeAllConfirmBtn" type="button">YES, FINALIZE BATCH</button>
        </div>
      </div>
    </div>`;
  function close() { closeTransmitAllConfirm(onKey); }
  function onKey(event) { if (event.key === "Escape") close(); }
  document.getElementById("finalizeAllCancelBtn").addEventListener("click", close);
  document.getElementById("finalizeAllConfirmBtn").addEventListener("click", () => {
    close();
    onConfirm();
  });
  root.querySelector(".modal-overlay").addEventListener("click", (event) => {
    if (event.target === event.currentTarget) close();
  });
  document.addEventListener("keydown", onKey);
  document.getElementById("finalizeAllCancelBtn").focus();
}

validateAllButton.addEventListener("click", () => {
  const rows = getClaimsForEligibilityValidation();
  if (!rows.length) {
    setTransmitAllStatus("Select at least one claim in a DRAFT or TRANSMIT ERROR transmittal to revalidate.", true);
    return;
  }
  showValidateAllConfirm(rows.length, runValidateAll);
});

finalizeAllButton.addEventListener("click", () => {
  const rows = getClaimsForBatchFinalization();
  if (!rows.length) {
    setTransmitAllStatus("Select at least one claim in a DRAFT or TRANSMIT ERROR transmittal to finalize.", true);
    return;
  }
  showFinalizeAllConfirm(rows.length, runFinalizeAll);
});

document.getElementById("copyTransmittalsButton").addEventListener("click", async () => {
  const numbers = [];
  claimsBody.querySelectorAll("tr[data-claim-row].selected").forEach((row) => {
    const value = row.dataset.transmittalNumber;
    if (!value || numbers.includes(value)) return;
    numbers.push(value);
  });
  if (!numbers.length) {
    setTransmitAllStatus("No transmittals to copy. Run a lookup first.", true);
    return;
  }
  const copied = await copyTextToClipboard(numbers.join("\n"));
  setTransmitAllStatus(copied
    ? `Copied ${numbers.length} transmittal number${numbers.length === 1 ? "" : "s"}.`
    : "Copy failed. Your browser blocked clipboard access.", !copied);
});

transmitAllButton.addEventListener("click", () => {
  const { groups } = getReadyTransmittalGroups();
  if (!areTransmittalGroupsComplete(groups)) {
    setTransmitAllStatus("Select every claim in each ready DRAFT transmittal to transmit.", true);
    return;
  }
  const transmittalCount = groups.size;
  const rowCount = Array.from(groups.values()).reduce((total, groupRows) => total + groupRows.length, 0);
  showTransmitAllConfirm(transmittalCount, rowCount, runTransmitAll);
});

resubmitAllButton.addEventListener("click", () => {
  const { groups } = getFailedTransmittalGroups();
  if (!groups.size) {
    setTransmitAllStatus("Select every claim in each TRANSMIT ERROR transmittal to resubmit.", true);
    return;
  }
  const transmittalCount = groups.size;
  const rowCount = Array.from(groups.values()).reduce((total, groupRows) => total + groupRows.length, 0);
  showResubmitAllConfirm(transmittalCount, rowCount, runResubmitAll);
});

document.getElementById("generateCf4AllButton").addEventListener("click", () => {
  const rows = getDraftClaimsForSoa();
  if (!rows.length) {
    setTransmitAllStatus("Select at least one draft claim for CF4 generation.", true);
    return;
  }
  showGenerateCf4AllConfirm(rows.length, runGenerateCf4All);
});

document.getElementById("generateSoaAllButton").addEventListener("click", () => {
  const rows = getDraftClaimsForSoa();
  if (!rows.length) {
    setTransmitAllStatus("Select at least one draft claim for SOA generation.", true);
    return;
  }
  showGenerateSoaAllConfirm(rows.length, runGenerateSoaAll);
});

document.getElementById("changeArAllButton").addEventListener("click", () => {
  const rows = getDraftClaimsForSoa();
  if (!rows.length) {
    setTransmitAllStatus("Select at least one draft claim for Account Receivable updates.", true);
    return;
  }
  showChangeArAllConfirm(rows.length, runChangeArAll);
});

document.getElementById("removeSoaAllButton").addEventListener("click", () => {
  const rows = getDraftClaimsForSoa();
  if (!rows.length) {
    setTransmitAllStatus("Select at least one draft claim for SOA removal.", true);
    return;
  }
  showRemoveSoaAllConfirm(rows.length, runRemoveSoaAll);
});

document.getElementById("removeGeneratedSoaAllButton").addEventListener("click", () => {
  const rows = getDraftClaimsForSoa();
  if (!rows.length) {
    setTransmitAllStatus("Select at least one draft claim for generated SOA removal.", true);
    return;
  }
  showRemoveGeneratedSoaAllConfirm(rows.length, runRemoveGeneratedSoaAll);
});

document.getElementById("removeGeneratedCf4AllButton").addEventListener("click", () => {
  const rows = getDraftClaimsForSoa();
  if (!rows.length) {
    setTransmitAllStatus("Select at least one draft claim for generated CF4 removal.", true);
    return;
  }
  showRemoveGeneratedCf4AllConfirm(rows.length, runRemoveGeneratedCf4All);
});

document.getElementById("deleteClaimsButton").addEventListener("click", () => {
  const rows = getDraftClaimsForSoa();
  if (!rows.length) {
    setTransmitAllStatus("Select at least one draft claim to delete.", true);
    return;
  }
  showDeleteClaimsConfirm(rows.length, runDeleteClaims);
});
