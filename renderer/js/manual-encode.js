window.BeabotsIcons?.hydrate(document);

const monthNames = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const claimYear = document.getElementById("claimYear");
const claimMonth = document.getElementById("claimMonth");
const pastedNames = document.getElementById("pastedNames");
const patientRows = document.getElementById("patientRows");
const startAutomationButton = document.getElementById("startAutomation");
const startAutomationLabel = document.getElementById("startAutomationLabel");
const startAutomationIcon = document.getElementById("startAutomationIcon");
const manualLogDrawer = document.getElementById("manualLogDrawer");
const manualLogTickerText = document.getElementById("manualLogTickerText");
const manualLogPreview = document.getElementById("manualLogPreview");
const copyTransmittalsButton = document.getElementById("copyTransmittals");
const copyTransmittalsLabel = document.getElementById("copyTransmittalsLabel");
const rows = [];
const doctorLookupTimers = new WeakMap();
const doctorLookupVersions = new WeakMap();
const accountReceivable = { name: "", designation: "", number: "" };
let nextRowId = 1;
let automationRunning = false;
let stopRequested = false;
let statusPollTimer = null;
let soaPollTimer = null;
let soaUploadRunning = false;
let soaStopRequested = false;
let soaRunId = null;
let soaUploadStartedForRunId = null;
let manualLogActive = false;
let manualLogStopTimer = null;
let lastServerLogLine = "";
let lastServerLogAt = 0;
const lastProgressLogState = new Map();
const lastSoaLogState = new Map();
let currentRun = null;
let transmittalsToCopy = [];
let copyFeedbackTimer = null;
function populateClaimPeriod() {
  const currentYear = new Date().getFullYear();
  for (let year = currentYear - 2; year <= currentYear + 1; year += 1) {
    const option = document.createElement("option");
    option.value = String(year);
    option.textContent = String(year);
    option.selected = year === currentYear;
    claimYear.append(option);
  }
  monthNames.forEach((name, index) => {
    const option = document.createElement("option");
    option.value = String(index + 1);
    option.textContent = name;
    option.selected = index === new Date().getMonth();
    claimMonth.append(option);
  });
}

function setStatus(message = "", error = false) {
  const status = document.getElementById("manualStatus");
  status.textContent = message;
  status.classList.toggle("error", error);
}

function setActionTicker(message, state = "") {
  manualLogTickerText.textContent = message;
  manualLogPreview.textContent = message;
  manualLogDrawer.classList.toggle("has-lines", Boolean(currentRun));
  manualLogDrawer.classList.toggle("has-success", state === "success");
  manualLogDrawer.classList.toggle("has-warning", state === "warning");
  manualLogDrawer.classList.toggle("has-error", state === "error");
}

function updateActionTicker() {
  if (automationRunning) {
    const current = Number(currentRun?.current) || 0;
    const total = Number(currentRun?.total) || rows.length;
    setActionTicker(
      stopRequested
        ? "Stopping automation..."
        : current > 0
          ? `Processing ${current} of ${total} patients.`
          : currentRun?.message || "Automation is running.",
      "running",
    );
    return;
  }
  if (currentRun?.failed) {
    setActionTicker(currentRun.message || "Automation failed.", "error");
  } else if (currentRun?.stopped) {
    setActionTicker(currentRun.message || "Automation stopped.", "warning");
  } else if (currentRun?.done) {
    setActionTicker(currentRun.message || "Automation complete.", "success");
  } else if (currentRun?.message && currentRun.records?.length) {
    setActionTicker(currentRun.message);
  } else {
    setActionTicker(
      rows.length
        ? `${rows.length} patient${rows.length === 1 ? "" : "s"} ready to run.`
        : "Add patients to begin.",
    );
  }
}

function setLogDrawer(open) {
  manualLogDrawer.classList.toggle("open", open);
  document.getElementById("manualLogToggle").setAttribute("aria-expanded", String(open));
}

function updateManualDetailCount() {
  const log = document.getElementById("manualDetailLog");
  const count = document.getElementById("manualDetailCount");
  if (!log || !count) return;
  const lines = log.children.length;
  count.textContent = `${lines} line${lines === 1 ? "" : "s"}`;
}

function clearManualDetailLog() {
  document.getElementById("manualDetailLog")?.replaceChildren();
  updateManualDetailCount();
}

function appendManualDetailLog(message, level = "INFO") {
  const log = document.getElementById("manualDetailLog");
  const rawLevel = String(level || "INFO").toUpperCase();
  const normalizedLevel = ["INFO", "SUCCESS", "WARNING", "ERROR"].includes(rawLevel)
    ? rawLevel
    : "INFO";
  const line = document.createElement("p");
  const timestamp = new Date().toLocaleTimeString([], {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  line.className = `manual-detail-line ${normalizedLevel}`;

  const time = document.createElement("span");
  time.className = "manual-detail-time";
  time.textContent = timestamp;

  const badge = document.createElement("span");
  badge.className = "manual-detail-level";
  badge.textContent = normalizedLevel;

  const text = document.createElement("span");
  text.className = "manual-detail-message";
  text.textContent = message;

  line.append(time, badge, text);
  const followOutput = log.scrollHeight - log.scrollTop - log.clientHeight < 48;
  log.append(line);
  while (log.children.length > 500) log.firstElementChild.remove();
  if (followOutput) log.scrollTop = log.scrollHeight;
  updateManualDetailCount();
  manualLogDrawer.classList.add("has-lines");
  manualLogPreview.textContent = message;
  if (normalizedLevel === "ERROR") manualLogDrawer.classList.add("has-error");
}

function scheduleManualLogStop() {
  if (manualLogStopTimer) clearTimeout(manualLogStopTimer);
  manualLogStopTimer = setTimeout(() => {
    if (!automationRunning && !soaUploadRunning) manualLogActive = false;
    manualLogStopTimer = null;
  }, 1400);
}

function createPatientRow(name = "") {
  return {
    id: nextRowId++,
    member_pin: "",
    patient_name: name,
    doctor: "",
    accreditation_no: "",
    treatment_dates: "",
    admission_time: "",
    discharge_time: "",
    soaConfig: null,
    soaFile: null,
    soaStatus: "SOA not generated",
  };
}

function updateReadinessSummary() {
  const requiredFields = ["member_pin", "patient_name", "doctor", "accreditation_no", "treatment_dates"];
  const completeCount = rows.filter((row) => (
    requiredFields.every((field) => String(row[field] || "").trim())
  )).length;
  document.getElementById("readinessComplete").textContent = String(completeCount);
  document.getElementById("readinessMissing").textContent = String(rows.length - completeCount);
  document.getElementById("readinessSoa").textContent = String(rows.filter((row) => row.soaFile).length);
}

function updateControls() {
  const locked = automationRunning || soaUploadRunning;
  [
    pastedNames,
    claimYear,
    claimMonth,
    document.getElementById("addPastedNames"),
    document.getElementById("addBlankRow"),
    document.getElementById("editAccountReceivable"),
  ].forEach((control) => { control.disabled = locked; });
  document.querySelectorAll(".rows-table input, .rows-table button")
    .forEach((control) => {
      control.disabled = locked || control.dataset.field === "doctor";
    });
  [
    document.getElementById("accountReceivableName"),
    document.getElementById("accountReceivableDesignation"),
    document.getElementById("accountReceivableNumber"),
    document.getElementById("saveAccountReceivable"),
  ].forEach((control) => { control.disabled = locked; });
  document.querySelectorAll(".column-paste")
    .forEach((button) => { button.disabled = locked || rows.length === 0; });
  document.getElementById("clearRows").disabled = locked || (!rows.length && !currentRun);
  startAutomationButton.disabled = automationRunning
    ? stopRequested
    : soaUploadRunning
      ? soaStopRequested
      : rows.length === 0;
  startAutomationLabel.textContent = soaUploadRunning
    ? (soaStopRequested ? "Stopping SOA upload..." : "Stop SOA upload")
    : locked
      ? (stopRequested ? "Stopping..." : "Stop Automation")
    : "Start Automation";
  const startIconName = automationRunning || soaUploadRunning ? "square" : "play";
  if (startAutomationIcon.dataset.icon !== startIconName) {
    startAutomationIcon.replaceChildren(window.BeabotsIcons.create(startIconName, { size: 15 }));
    startAutomationIcon.dataset.icon = startIconName;
  }
  startAutomationButton.classList.toggle("running", locked);
  copyTransmittalsButton.disabled = transmittalsToCopy.length === 0;
  updateActionTicker();
}

function createCellInput(row, field, label, options = {}) {
  const cell = document.createElement("td");
  const input = document.createElement("input");
  input.dataset.field = field;
  input.value = row[field];
  input.setAttribute("aria-label", `${label} for ${row.patient_name || `row ${row.id}`}`);
  input.type = options.type || "text";
  input.disabled = automationRunning || soaUploadRunning || field === "doctor";
  if (field === "doctor") {
    input.title = "Automatically filled from the accreditation number.";
    input.placeholder = "Auto-filled from accreditation number";
  }
  if (input.type === "time") input.step = "60";
  if (options.placeholder) input.placeholder = options.placeholder;
  if (options.inputMode) input.inputMode = options.inputMode;
  input.addEventListener("input", () => {
    row[field] = input.value;
    if (field === "patient_name") input.setAttribute("aria-label", `${label} for ${row.patient_name || `row ${row.id}`}`);
    if (row.cf2Status === "success") {
      row.cf2Status = "";
      row.transmittal = "";
      row.soaUploadFailed = false;
    }
  });
  cell.append(input);
  return cell;
}

async function getSoaTreatmentDates(row) {
  const response = await fetchJSON("/api/manual-encode/soa/parse-dates", {
    method: "POST",
    body: JSON.stringify({
      treatment_dates: row.treatment_dates,
      claim_year: claimYear.value,
      claim_month: claimMonth.value,
    }),
  });
  apiError(response);
  return response.dates;
}

function renderSoaClaimOptions(dates, existingClaims = []) {
  const options = document.getElementById("soaClaimOptions");
  options.replaceChildren();
  dates.forEach((renderDate) => {
    const saved = existingClaims.find((claim) => claim.renderDate === renderDate) || {};
    const row = document.createElement("div");
    row.className = "soa-claim-option";
    row.dataset.renderDate = renderDate;
    const dateLabel = document.createElement("strong");
    dateLabel.textContent = new Date(`${renderDate}T00:00:00`).toLocaleDateString();
    const epoLabel = document.createElement("label");
    const epoToggle = document.createElement("input");
    epoToggle.type = "checkbox";
    epoToggle.dataset.soaField = "hasEpo";
    epoToggle.checked = Boolean(saved.hasEpo);
    epoLabel.append(epoToggle, document.createTextNode("EPO this date"));

    const epoSettings = document.createElement("span");
    const epoType = document.createElement("select");
    epoType.dataset.soaField = "epoType";
    [["alfa", "Alfa"], ["beta", "Beta"]].forEach(([value, label]) => {
      epoType.add(new Option(label, value, false, (saved.epoType || "alfa") === value));
    });
    const epoQuantity = document.createElement("select");
    epoQuantity.dataset.soaField = "epoQty";
    [1, 2].forEach((value) => {
      epoQuantity.add(new Option(String(value), String(value), false, Number(saved.epoQty || 1) === value));
    });
    epoSettings.append(epoType, epoQuantity);
    epoSettings.style.display = "inline-flex";
    epoSettings.style.gap = "5px";

    const labLabel = document.createElement("label");
    const labToggle = document.createElement("input");
    labToggle.type = "checkbox";
    labToggle.dataset.soaField = "hasLab";
    labToggle.checked = Boolean(saved.hasLab);
    labLabel.append(labToggle, document.createTextNode("Lab this date"));
    row.append(dateLabel, epoLabel, epoSettings, labLabel);
    options.append(row);

    const syncEpoControls = () => {
      const enabled = epoToggle.checked;
      epoType.disabled = !enabled;
      epoQuantity.disabled = !enabled || epoType.value === "beta";
      if (epoType.value === "beta") epoQuantity.value = "1";
    };
    epoToggle.addEventListener("change", syncEpoControls);
    epoType.addEventListener("change", syncEpoControls);
    syncEpoControls();
  });
}

let soaSettingsRow = null;
async function openSoaSettings(row, button) {
  if (automationRunning || soaUploadRunning) return;
  button.disabled = true;
  const previousLabel = button.textContent;
  button.textContent = "Reading dates...";
  try {
    const dates = await getSoaTreatmentDates(row);
    soaSettingsRow = row;
    document.getElementById("soaSettingsTitle").textContent =
      `Generate SOA — ${row.patient_name || `Row ${row.id}`}`;
    document.getElementById("soaAccessType").value = row.soaConfig?.accessType || "fistula";
    document.getElementById("soaFluxType").value = row.soaConfig?.fluxType || "high";
    const savedDates = (row.soaConfig?.claims || []).map((claim) => claim.renderDate).join(",");
    renderSoaClaimOptions(
      dates,
      savedDates === dates.join(",") ? row.soaConfig.claims : [],
    );
    const status = document.getElementById("soaDialogStatus");
    status.textContent = "";
    status.classList.remove("error");
    document.getElementById("soaSettingsDialog").showModal();
  } catch (error) {
    row.soaStatus = error.message;
    const tableRow = [...patientRows.querySelectorAll("tr")].find((item) => (
      Number(item.dataset.rowId) === row.id
    ));
    const status = tableRow?.querySelector(".soa-status");
    if (status) {
      status.textContent = error.message;
      status.classList.add("error");
    }
    setStatus(error.message, true);
  } finally {
    button.textContent = previousLabel;
    button.disabled = automationRunning || soaUploadRunning;
  }
}

async function generateRowSoa(event) {
  event.preventDefault();
  if (!soaSettingsRow) return;
  const targetRow = soaSettingsRow;
  const submitButton = document.getElementById("generateRowSoa");
  const closeButton = document.getElementById("closeSoaSettings");
  const cancelButton = document.getElementById("cancelSoaSettings");
  const status = document.getElementById("soaDialogStatus");
  submitButton.disabled = true;
  closeButton.disabled = true;
  cancelButton.disabled = true;
  status.classList.remove("error");
  status.textContent = "Generating SOA workbook...";
  try {
    const claims = [...document.querySelectorAll(".soa-claim-option")].map((claimRow) => ({
      renderDate: claimRow.dataset.renderDate,
      hasEpo: claimRow.querySelector('[data-soa-field="hasEpo"]').checked,
      epoType: claimRow.querySelector('[data-soa-field="epoType"]').value,
      epoQty: Number(claimRow.querySelector('[data-soa-field="epoQty"]').value),
      hasLab: claimRow.querySelector('[data-soa-field="hasLab"]').checked,
    }));
    const config = {
      accessType: document.getElementById("soaAccessType").value,
      fluxType: document.getElementById("soaFluxType").value,
      claims,
    };
    const response = await fetch("/api/manual-encode/soa/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(config),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.error || "SOA generation failed.");
    }
    targetRow.soaFile = new File(
      [await response.blob()],
      `Manual_SOA_Row_${targetRow.id}.xlsx`,
      { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
    );
    targetRow.soaConfig = config;
    targetRow.soaUploadFailed = false;
    targetRow.soaStatus = `Ready · ${claims.length} treatment dates`;
    updateReadinessSummary();
    const tableRow = [...patientRows.querySelectorAll("tr")].find((item) => (
      Number(item.dataset.rowId) === targetRow.id
    ));
    if (tableRow) {
      const rowStatus = tableRow.querySelector(".soa-status");
      rowStatus.textContent = targetRow.soaStatus;
      rowStatus.classList.remove("error");
      rowStatus.classList.add("ready");
      tableRow.querySelector(".row-soa").textContent = "Edit SOA Settings";
    }
    closeSoaSettingsDialog();
    setStatus(`${targetRow.soaFile.name} generated and attached to ${targetRow.patient_name || "the patient row"}.`);
    if (targetRow.transmittal && targetRow.cf2Status === "success") {
      await startManualSoaUploads([targetRow]);
    }
  } catch (error) {
    status.textContent = error.message;
    status.classList.add("error");
  } finally {
    submitButton.disabled = false;
    closeButton.disabled = false;
    cancelButton.disabled = false;
  }
}

function renderRows() {
  patientRows.replaceChildren();
  const locked = automationRunning || soaUploadRunning;
  rows.forEach((row) => {
    const tableRow = document.createElement("tr");
    tableRow.dataset.rowId = String(row.id);
    tableRow.append(
      createCellInput(row, "member_pin", "Member PIN"),
      createCellInput(row, "patient_name", "Name of patient"),
      createCellInput(row, "doctor", "Attending nephrologist"),
      createCellInput(row, "accreditation_no", "Accreditation number"),
      createCellInput(row, "treatment_dates", "Treatment dates", { placeholder: "e.g. 1, 3, 5" }),
      createCellInput(row, "admission_time", "Admission time", { type: "time" }),
      createCellInput(row, "discharge_time", "Discharge time", { type: "time" }),
    );

    const actionCell = document.createElement("td");
    const actions = document.createElement("div");
    actions.className = "row-actions";
    const actionButtons = document.createElement("div");
    actionButtons.className = "row-action-buttons";
    const soaStatus = document.createElement("span");
    soaStatus.className = `soa-status${row.soaUploadFailed ? " error" : row.soaFile ? " ready" : ""}`;
    soaStatus.textContent = row.soaStatus;
    const soaButton = document.createElement("button");
    soaButton.type = "button";
    soaButton.className = "row-soa";
    soaButton.textContent = row.soaFile ? "Edit SOA Settings" : "SOA Settings";
    soaButton.disabled = locked;
    soaButton.addEventListener("click", () => openSoaSettings(row, soaButton));
    actionButtons.append(soaButton);
    actions.append(actionButtons, soaStatus);
    if (row.soaUploadFailed && row.soaFile && row.transmittal) {
      const retryButton = document.createElement("button");
      retryButton.type = "button";
      retryButton.className = "row-soa";
      retryButton.textContent = "Retry SOA upload";
      retryButton.disabled = locked;
      retryButton.addEventListener("click", () => startManualSoaUploads([row]));
      actionButtons.append(retryButton);
    }
    const removeButton = document.createElement("button");
    const removeLabel = document.createElement("span");
    removeButton.type = "button";
    removeButton.className = "row-remove";
    removeLabel.textContent = "Remove";
    removeButton.append(window.BeabotsIcons.create("trash-2", { size: 13 }), removeLabel);
    removeButton.disabled = locked;
    removeButton.setAttribute("aria-label", `Remove row for ${row.patient_name || `row ${row.id}`}`);
    removeButton.addEventListener("click", () => {
      const index = rows.findIndex((item) => item.id === row.id);
      if (index >= 0) rows.splice(index, 1);
      renderRows();
      setStatus("Patient row removed.");
    });
    tableRow.addEventListener("input", (event) => {
      if (event.target.dataset.field === "accreditation_no") {
        row.doctor = "";
        const doctorInput = tableRow.querySelector('[data-field="doctor"]');
        doctorInput.value = "";
        doctorInput.title = "Looking up doctor from accreditation number...";
        scheduleDoctorLookup(row);
      }
      if (event.target.dataset.field === "patient_name") {
        removeButton.setAttribute("aria-label", `Remove row for ${row.patient_name || `row ${row.id}`}`);
      }
      if (event.target.dataset.field === "treatment_dates" && row.soaFile) {
        row.soaFile = null;
        row.soaConfig = null;
        row.soaStatus = "Treatment dates changed; regenerate SOA";
        soaStatus.classList.remove("ready", "error");
        soaStatus.textContent = row.soaStatus;
        soaButton.textContent = "SOA Settings";
      }
      updateReadinessSummary();
    });
    actionButtons.append(removeButton);
    actionCell.append(actions);
    tableRow.append(actionCell);
    patientRows.append(tableRow);
  });

  const count = rows.length;
  document.getElementById("rowCountValue").textContent = `${count} ${count === 1 ? "patient" : "patients"}`;
  document.getElementById("rowsEmpty").hidden = count > 0;
  document.getElementById("rowsTableWrap").hidden = count === 0;
  updateReadinessSummary();
  updateControls();
}

function scheduleDoctorLookup(row, delay = 350) {
  const pendingTimer = doctorLookupTimers.get(row);
  if (pendingTimer) clearTimeout(pendingTimer);

  const version = (doctorLookupVersions.get(row) || 0) + 1;
  doctorLookupVersions.set(row, version);
  const accreditationNumber = String(row.accreditation_no || "").trim();
  const tableRow = [...patientRows.querySelectorAll("tr")].find(
    (item) => Number(item.dataset.rowId) === row.id,
  );
  const doctorInput = tableRow?.querySelector('[data-field="doctor"]');
  if (!accreditationNumber) {
    if (doctorInput) {
      doctorInput.title = "Automatically filled from the accreditation number.";
      doctorInput.placeholder = "Auto-filled from accreditation number";
    }
    updateReadinessSummary();
    return;
  }
  if (doctorInput) {
    doctorInput.title = "Looking up doctor from accreditation number...";
    doctorInput.placeholder = "Looking up...";
  }

  const timer = setTimeout(async () => {
    doctorLookupTimers.delete(row);
    if (!rows.includes(row)) return;
    try {
      const response = await fetchJSON("/api/manual-encode/doctor-lookup", {
        method: "POST",
        body: JSON.stringify({ accreditation_number: accreditationNumber }),
      });
      apiError(response);
      if (
        !rows.includes(row)
        || doctorLookupVersions.get(row) !== version
        || String(row.accreditation_no || "").trim() !== accreditationNumber
      ) return;

      row.doctor = String(response.doctor || "").trim();
      const currentTableRow = [...patientRows.querySelectorAll("tr")].find(
        (item) => Number(item.dataset.rowId) === row.id,
      );
      const currentDoctorInput = currentTableRow?.querySelector('[data-field="doctor"]');
      if (currentDoctorInput) {
        currentDoctorInput.value = row.doctor;
        currentDoctorInput.title = row.doctor
          ? "Automatically filled from the accreditation number."
          : `No doctor found for accreditation number ${accreditationNumber}.`;
        currentDoctorInput.placeholder = "Auto-filled from accreditation number";
      }
      updateReadinessSummary();
      if (!row.doctor) {
        setStatus(`No doctor found for accreditation number ${accreditationNumber}.`, true);
      }
    } catch (error) {
      if (
        !rows.includes(row)
        || doctorLookupVersions.get(row) !== version
        || String(row.accreditation_no || "").trim() !== accreditationNumber
      ) return;
      const message = `Could not look up the doctor for accreditation number ${accreditationNumber}: ${error.message}`;
      const currentTableRow = [...patientRows.querySelectorAll("tr")].find(
        (item) => Number(item.dataset.rowId) === row.id,
      );
      const currentDoctorInput = currentTableRow?.querySelector('[data-field="doctor"]');
      if (currentDoctorInput) {
        currentDoctorInput.title = message;
        currentDoctorInput.placeholder = "Auto-filled from accreditation number";
      }
      setStatus(message, true);
    }
  }, delay);
  doctorLookupTimers.set(row, timer);
}

function addRows(names) {
  const startIndex = rows.length;
  names.forEach((name) => rows.push(createPatientRow(name)));
  renderRows();
  const firstAddedRow = patientRows.querySelectorAll("tr")[startIndex];
  firstAddedRow?.querySelector('[data-field="member_pin"]').focus();
}

function normalizePastedTime(value) {
  if (!value) return "";

  const twentyFourHourMatch = value.match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  if (twentyFourHourMatch) {
    return `${twentyFourHourMatch[1].padStart(2, "0")}:${twentyFourHourMatch[2]}`;
  }

  const twelveHourMatch = value.match(/^(0?[1-9]|1[0-2]):([0-5]\d)\s*([AP]M)$/i);
  if (!twelveHourMatch) return null;

  const hour = Number(twelveHourMatch[1]) % 12 + (twelveHourMatch[3].toUpperCase() === "PM" ? 12 : 0);
  return `${String(hour).padStart(2, "0")}:${twelveHourMatch[2]}`;
}

async function pasteColumnFromClipboard(button) {
  const field = button.dataset.field;
  const label = button.dataset.label;
  if (automationRunning) return;
  if (!rows.length) {
    const message = "Add patient rows before pasting into a column.";
    setStatus(message, true);
    setActionTicker(message, "error");
    return;
  }

  button.disabled = true;
  try {
    if (!navigator.clipboard || typeof navigator.clipboard.readText !== "function") {
      throw new Error("Clipboard reading is not supported in this browser.");
    }
    let clipboardText = await navigator.clipboard.readText();
    if (!clipboardText) throw new Error("The clipboard is empty.");
    clipboardText = clipboardText.replace(/\r\n?/g, "\n");
    const values = clipboardText.split("\n");
    if (values[values.length - 1] === "") values.pop();
    if (!values.length) throw new Error("The clipboard is empty.");
    if (values.some((value) => value.includes("\t"))) {
      throw new Error("Copy a single column of values, then try again.");
    }
    if (values.length > rows.length) {
      throw new Error(
        `The clipboard has ${values.length} lines, but there are only ${rows.length} patient rows.`,
      );
    }

    const isTimeField = field === "admission_time" || field === "discharge_time";
    const normalizedValues = values.map((value) => {
      const trimmedValue = value.trim();
      return isTimeField ? normalizePastedTime(trimmedValue) : trimmedValue;
    });
    if (isTimeField) {
      const invalidTimeIndex = normalizedValues.findIndex((value) => value === null);
      if (invalidTimeIndex >= 0) {
        throw new Error(
          `Line ${invalidTimeIndex + 1} must be a time in HH:MM or h:mm AM/PM format for ${label}.`,
        );
      }
    }

    normalizedValues.forEach((value, index) => {
      if (rows[index].cf2Status === "success") {
        rows[index].cf2Status = "";
        rows[index].transmittal = "";
        rows[index].soaUploadFailed = false;
      }
      rows[index][field] = value;
      if (field === "accreditation_no") rows[index].doctor = "";
      if (field === "treatment_dates" && rows[index].soaFile) {
        rows[index].soaFile = null;
        rows[index].soaConfig = null;
        rows[index].soaStatus = "Treatment dates changed; regenerate SOA";
      }
    });
    renderRows();
    if (field === "accreditation_no") {
      normalizedValues.forEach((_, index) => scheduleDoctorLookup(rows[index], 0));
    }
    const message = `Pasted ${values.length} ${values.length === 1 ? "value" : "values"} into ${label}.`;
    setStatus(message);
    setActionTicker(message);
  } catch (error) {
    const message = `Could not paste ${label}: ${error.message}`;
    setStatus(message, true);
    setActionTicker(message, "error");
  } finally {
    button.disabled = automationRunning || rows.length === 0;
  }
}

function apiError(response) {
  if (response && response.error) {
    throw new Error(response.message || response.error);
  }
}

function updateAccountReceivableSummary() {
  document.getElementById("accountReceivableSummary").textContent =
    accountReceivable.name || "Not configured";
}

async function loadAccountReceivable() {
  try {
    const response = await fetchJSON("/api/cf2/account-receivable");
    apiError(response);
    accountReceivable.name = response.name || "";
    accountReceivable.designation = response.designation || "";
    accountReceivable.number = response.number || "";
    updateAccountReceivableSummary();
  } catch (error) {
    setStatus(`Could not load saved Account Receivable details: ${error.message}`, true);
  }
}

function renderRun(run) {
  currentRun = run || null;
  const runPanel = document.getElementById("runPanel");
  const runEmpty = document.getElementById("runEmpty");
  const progress = run?.progress || {};
  const records = run?.records || [];
  const hasRun = Boolean(run && (
    run.running || run.done || run.failed || records.length || Object.keys(progress).length
  ));
  runPanel.hidden = !hasRun;
  runEmpty.hidden = hasRun;
  const updatedTransmittals = records
    .filter((record) => progress[String(record.excel_row)]?.status === "success")
    .map((record) => String(progress[String(record.excel_row)]?.transmittal || "").trim())
    .filter(Boolean);
  if (updatedTransmittals.join("\n") !== transmittalsToCopy.join("\n")) {
    copyTransmittalsButton.classList.remove("copied");
    copyTransmittalsLabel.textContent = "Copy Transmittal";
    if (copyFeedbackTimer) clearTimeout(copyFeedbackTimer);
  }
  transmittalsToCopy = updatedTransmittals;
  if (!hasRun) {
    document.getElementById("runResults").replaceChildren();
    document.getElementById("manualRunTotal").textContent = "0";
    document.getElementById("manualRunSuccess").textContent = "0";
    document.getElementById("manualRunIssues").textContent = "0";
    document.getElementById("manualSoaSuccess").textContent = "0";
    updateActionTicker();
    return;
  }

  const total = Number(run.total) || records.length;
  const current = Number(run.current) || 0;
  const percent = total
    ? (run.done && !run.stopped ? 100 : Math.min(100, Math.round((current / total) * 100)))
    : 0;
  document.getElementById("runMessage").textContent = run.message || "CF2 automation status";
  document.getElementById("runProgressText").textContent = `${current} of ${total} patients`;
  document.getElementById("runProgressBar").style.width = `${percent}%`;
  const progressTrack = document.getElementById("runProgressTrack");
  progressTrack.setAttribute("aria-valuenow", String(percent));

  const resultList = document.getElementById("runResults");
  resultList.replaceChildren();
  let successCount = 0;
  let issueCount = 0;
  let soaSuccessCount = 0;
  records.forEach((record) => {
    const itemProgress = progress[String(record.excel_row)] || {};
    const status = itemProgress.status || "queued";
    if (status === "success") successCount += 1;
    if (status === "failed" || status === "skipped") issueCount += 1;
    const patientRow = rows[Number(record.excel_row) - 1];
    if (patientRow?.soaStatus === "SOA uploaded") soaSuccessCount += 1;
    const detail = [itemProgress.phase, itemProgress.message]
      .filter((value, index, values) => value && values.indexOf(value) === index)
      .join(" · ");

    const tableRow = document.createElement("tr");
    tableRow.dataset.status = status;
    const numberCell = document.createElement("td");
    numberCell.textContent = String(record.excel_row);
    const patientCell = document.createElement("td");
    patientCell.textContent = record.patient_name || `Row ${record.excel_row}`;
    const statusCell = document.createElement("td");
    const statusLabel = document.createElement("strong");
    statusLabel.textContent = status.charAt(0).toUpperCase() + status.slice(1);
    statusCell.append(statusLabel);
    if (detail) {
      const detailText = document.createElement("span");
      detailText.className = "phase-detail";
      detailText.textContent = detail;
      statusCell.append(detailText);
    }
    const transmittalCell = document.createElement("td");
    transmittalCell.textContent = status === "success"
      ? String(itemProgress.transmittal || "").trim() || "Not returned"
      : String(itemProgress.transmittal || "").trim();
    const soaCell = document.createElement("td");
    soaCell.textContent = patientRow?.soaStatus || "SOA not generated";
    tableRow.append(numberCell, patientCell, statusCell, transmittalCell, soaCell);
    resultList.append(tableRow);

    const logState = `${status}|${itemProgress.phase || ""}|${itemProgress.message || ""}|${itemProgress.transmittal || ""}`;
    const rowKey = String(record.excel_row);
    if (lastProgressLogState.get(rowKey) !== logState) {
      lastProgressLogState.set(rowKey, logState);
      if (itemProgress.phase || itemProgress.message || itemProgress.transmittal) {
        appendManualDetailLog(
          `Row ${record.excel_row} — ${record.patient_name || "Patient"}: ${detail || status}${
            itemProgress.transmittal ? ` · Transmittal ${itemProgress.transmittal}` : ""
          }`,
          status === "failed" ? "ERROR" : status === "skipped" ? "WARNING" : status === "success" ? "SUCCESS" : "INFO",
        );
      }
    }
  });
  document.getElementById("manualRunTotal").textContent = String(records.length);
  document.getElementById("manualRunSuccess").textContent = String(successCount);
  document.getElementById("manualRunIssues").textContent = String(issueCount);
  document.getElementById("manualSoaSuccess").textContent = String(soaSuccessCount);
  updateActionTicker();
}

function scheduleStatusPoll() {
  if (statusPollTimer) clearTimeout(statusPollTimer);
  if (automationRunning) {
    statusPollTimer = setTimeout(refreshRunStatus, 1500);
  } else {
    statusPollTimer = null;
  }
}

async function refreshRunStatus() {
  try {
    const response = await fetchJSON("/api/cf2/status");
    apiError(response);
    const run = response.run;
    renderRun(run);
    if (run?.progress) {
      rows.forEach((row, index) => {
        const rowProgress = run.progress[String(index + 1)] || {};
        row.cf2Status = rowProgress.status || row.cf2Status || "";
        row.transmittal = String(rowProgress.transmittal || row.transmittal || "").trim();
      });
    }
    automationRunning = Boolean(run && run.running);
    if (!automationRunning) stopRequested = false;
    updateControls();
    if (run?.done) await maybeUploadGeneratedSoas(run);
    if (run?.done && !soaUploadRunning) scheduleManualLogStop();
    scheduleStatusPoll();
  } catch (error) {
    setStatus(`Could not load CF2 automation status: ${error.message}`, true);
    setActionTicker(`Could not load automation status: ${error.message}`, "error");
    scheduleStatusPoll();
  }
}

function updateRowSoaStatus(row, message, state = "") {
  row.soaStatus = message;
  row.soaUploadFailed = state === "error";
  const tableRow = [...patientRows.querySelectorAll("tr")].find((item) => (
    Number(item.dataset.rowId) === row.id
  ));
  const status = tableRow?.querySelector(".soa-status");
  if (status) {
    status.textContent = message;
    status.classList.toggle("ready", state === "success");
    status.classList.toggle("error", state === "error");
  }
}

async function maybeUploadGeneratedSoas(run) {
  if (!run?.run_id || soaUploadStartedForRunId === run.run_id) return;
  soaUploadStartedForRunId = run.run_id;
  const uploadRows = rows.filter((row, index) => (
    row.soaFile
    && row.transmittal
    && (run.progress?.[String(index + 1)]?.status === "success")
  ));
  if (!uploadRows.length) return;
  await startManualSoaUploads(uploadRows);
}

async function startManualSoaUploads(uploadRows) {
  if (soaUploadRunning || !uploadRows.length) return;
  if (manualLogStopTimer) clearTimeout(manualLogStopTimer);
  manualLogActive = true;
  const formData = new FormData();
  const mapping = uploadRows.map((row, fileIndex) => {
    formData.append("soa_files", row.soaFile, row.soaFile.name);
    return {
      row_id: String(row.id),
      transmittal: row.transmittal,
      file_index: fileIndex,
    };
  });
  formData.append("manual_mapping", JSON.stringify(mapping));
  soaUploadRunning = true;
  soaStopRequested = false;
  soaRunId = null;
  updateControls();
  uploadRows.forEach((row) => {
    row.soaUploadFailed = false;
    updateRowSoaStatus(row, "Uploading SOA to Beacon...");
  });
  setStatus(`Uploading ${uploadRows.length} row-matched SOA workbook${uploadRows.length === 1 ? "" : "s"}...`);
  try {
    const response = await fetch("/api/manual-encode/soa/start", {
      method: "POST",
      body: formData,
    });
    const result = await response.json();
    if (!response.ok || result.error) {
      throw new Error(result.error || "Could not start the SOA upload.");
    }
    soaRunId = result.run_id;
    if (!soaRunId) throw new Error("SOA upload started without a run identifier.");
    scheduleSoaStatusPoll();
  } catch (error) {
    soaUploadRunning = false;
    uploadRows.forEach((row) => updateRowSoaStatus(row, `SOA upload failed to start: ${error.message}`, "error"));
    renderRows();
    updateControls();
    setStatus(`Could not start Manual Encode SOA uploads: ${error.message}`, true);
    setActionTicker(`SOA upload failed: ${error.message}`, "error");
    scheduleManualLogStop();
  }
}

function scheduleSoaStatusPoll() {
  if (soaPollTimer) clearTimeout(soaPollTimer);
  if (soaUploadRunning) soaPollTimer = setTimeout(refreshSoaStatus, 1500);
  else soaPollTimer = null;
}

async function refreshSoaStatus() {
  try {
    const response = await fetchJSON("/api/soa/status");
    apiError(response);
    const run = response.run;
    if (!run || run.run_id !== soaRunId) {
      throw new Error("The Manual Encode SOA upload status could not be matched to this run.");
    }
    const progress = run.progress || {};
    rows.forEach((row) => {
      const item = Object.values(progress).find((entry) => (
        String(entry.transmittal || "").trim() === row.transmittal
      ));
      if (!item) return;
      if (item.status === "running") updateRowSoaStatus(row, "Uploading SOA to Beacon...");
      else if (item.status === "success") updateRowSoaStatus(row, "SOA uploaded", "success");
      else if (item.status === "failed") updateRowSoaStatus(row, "SOA upload failed; retry available", "error");
      else if (item.status === "skipped") updateRowSoaStatus(row, "SOA upload skipped; retry available", "error");
      const soaLogState = `${item.status}|${item.message || ""}`;
      if (lastSoaLogState.get(String(row.id)) !== soaLogState) {
        lastSoaLogState.set(String(row.id), soaLogState);
        appendManualDetailLog(
          `SOA — ${row.patient_name || `Row ${row.id}`} / Transmittal ${row.transmittal}: ${
            item.message || item.status
          }`,
          item.status === "failed" ? "ERROR" : item.status === "skipped" ? "WARNING" : item.status === "success" ? "SUCCESS" : "INFO",
        );
      }
    });
    soaUploadRunning = Boolean(run.running);
    if (!soaUploadRunning) {
      soaStopRequested = false;
      const failures = rows.filter((row) => /retry available/.test(row.soaStatus)).length;
      renderRows();
      setStatus(
        failures
          ? `SOA upload finished with ${failures} row(s) to retry.`
          : "SOA uploads completed successfully.",
        failures > 0,
      );
      if (currentRun) renderRun(currentRun);
      scheduleManualLogStop();
    }
    updateControls();
    scheduleSoaStatusPoll();
  } catch (error) {
    soaUploadRunning = false;
    soaStopRequested = false;
    appendManualDetailLog(`Could not load SOA upload status: ${error.message}`, "ERROR");
    updateControls();
    setStatus(`Could not load SOA upload status: ${error.message}`, true);
    setActionTicker(`SOA status unavailable: ${error.message}`, "error");
  }
}

async function startOrStopAutomation() {
  if (soaUploadRunning) {
    soaStopRequested = true;
    updateControls();
    try {
      const response = await fetchJSON("/api/soa/stop", { method: "POST" });
      apiError(response);
      setStatus("SOA upload stop requested.");
    } catch (error) {
      soaStopRequested = false;
      updateControls();
      setStatus(`Could not stop SOA upload: ${error.message}`, true);
    }
    return;
  }
  if (automationRunning) {
    stopRequested = true;
    updateControls();
    try {
      const response = await fetchJSON("/api/cf2/stop", { method: "POST" });
      apiError(response);
      await refreshRunStatus();
    } catch (error) {
      stopRequested = false;
      updateControls();
      setStatus(`Could not stop automation: ${error.message}`, true);
    }
    return;
  }

  stopRequested = false;
  soaUploadStartedForRunId = null;
  if (manualLogStopTimer) clearTimeout(manualLogStopTimer);
  manualLogActive = true;
  lastProgressLogState.clear();
  lastSoaLogState.clear();
  clearManualDetailLog();
  rows.forEach((row) => {
    row.transmittal = "";
    row.cf2Status = "";
    row.soaUploadFailed = false;
    row.soaStatus = row.soaFile
      ? `Ready · ${row.soaConfig?.claims?.length || 0} treatment dates`
      : "SOA not generated";
  });
  automationRunning = true;
  renderRows();
  renderRun({
    running: true,
    current: 0,
    total: rows.length,
    message: "Starting automation.",
    records: rows.map((row, index) => ({
      excel_row: index + 1,
      patient_name: row.patient_name,
    })),
    progress: {},
  });
  try {
    const response = await fetchJSON("/api/cf2/start", {
      method: "POST",
      body: JSON.stringify({
        manual_records: rows.map((row) => ({
          member_pin: row.member_pin,
          patient_name: row.patient_name,
          doctor: row.doctor,
          accreditation_no: row.accreditation_no,
          treatment_dates: row.treatment_dates,
          admission_time: row.admission_time,
          discharge_time: row.discharge_time,
        })),
        claim_year: claimYear.value,
        claim_month: claimMonth.value,
        account_receivable_name: accountReceivable.name,
        account_receivable_designation: accountReceivable.designation,
        account_receivable_number: accountReceivable.number,
      }),
    });
    apiError(response);
    setStatus("");
    await refreshRunStatus();
  } catch (error) {
    automationRunning = false;
    stopRequested = false;
    manualLogActive = false;
    renderRun(null);
    updateControls();
    setStatus(`Could not start automation: ${error.message}`, true);
    setActionTicker(`Could not start automation: ${error.message}`, "error");
  }
}

document.getElementById("addPastedNames").addEventListener("click", () => {
  const names = pastedNames.value.split(/\r?\n/).map((name) => name.trim()).filter(Boolean);
  if (!names.length) {
    setStatus("Paste at least one patient name, one name per line.", true);
    pastedNames.focus();
    return;
  }
  addRows(names);
  pastedNames.value = "";
  setStatus(`Created ${names.length} editable ${names.length === 1 ? "patient row" : "patient rows"}.`);
});

document.getElementById("addBlankRow").addEventListener("click", () => {
  addRows([""]);
  setStatus("Blank patient row added.");
});

document.querySelectorAll(".column-paste").forEach((button) => {
  button.addEventListener("click", () => pasteColumnFromClipboard(button));
});

document.getElementById("clearRows").addEventListener("click", async () => {
  if ((!rows.length && !currentRun) || automationRunning) return;
  if (!window.confirm("Clear all patient rows and automation history?")) return;
  const clearSavedStatus = Boolean(currentRun);
  rows.splice(0, rows.length);
  renderRun(null);
  setLogDrawer(false);
  renderRows();
  setStatus("");
  if (clearSavedStatus) {
    try {
      const response = await fetchJSON("/api/cf2/status", { method: "DELETE" });
      apiError(response);
      setStatus("Patient rows and automation history cleared.");
    } catch (error) {
      setStatus(`Patient rows cleared, but saved automation history could not be cleared: ${error.message}`, true);
      setActionTicker(`Could not clear automation history: ${error.message}`, "error");
    }
  } else {
    setStatus("All patient rows cleared.");
  }
});

function invalidateClaimPeriodRows() {
  rows.forEach((row) => {
    row.transmittal = "";
    row.cf2Status = "";
    row.soaFile = null;
    row.soaConfig = null;
    row.soaUploadFailed = false;
    row.soaStatus = "Claim period changed; regenerate SOA";
  });
  renderRows();
  setStatus("Claim period changed. Regenerate each SOA before running CF2.");
}

claimYear.addEventListener("change", invalidateClaimPeriodRows);
claimMonth.addEventListener("change", invalidateClaimPeriodRows);

const accountReceivableDialog = document.getElementById("accountReceivableDialog");
const accountReceivableForm = document.getElementById("accountReceivableForm");
const soaSettingsDialog = document.getElementById("soaSettingsDialog");
const soaSettingsForm = document.getElementById("soaSettingsForm");
const manualGuideDialog = document.getElementById("manualGuideDialog");

function closeSoaSettingsDialog() {
  soaSettingsDialog.close();
  soaSettingsRow = null;
}

document.getElementById("closeSoaSettings").addEventListener("click", closeSoaSettingsDialog);
document.getElementById("cancelSoaSettings").addEventListener("click", closeSoaSettingsDialog);
soaSettingsForm.addEventListener("submit", generateRowSoa);
document.getElementById("manualGuideButton").addEventListener("click", () => {
  manualGuideDialog.showModal();
});
document.getElementById("closeManualGuide").addEventListener("click", () => {
  manualGuideDialog.close();
});
manualGuideDialog.addEventListener("click", (event) => {
  if (event.target === manualGuideDialog) manualGuideDialog.close();
});

document.getElementById("editAccountReceivable").addEventListener("click", () => {
  document.getElementById("accountReceivableName").value = accountReceivable.name;
  document.getElementById("accountReceivableDesignation").value = accountReceivable.designation;
  document.getElementById("accountReceivableNumber").value = accountReceivable.number;
  accountReceivableDialog.showModal();
  document.getElementById("accountReceivableName").focus();
});

function closeAccountReceivableDialog() {
  accountReceivableDialog.close();
}

document.getElementById("closeAccountReceivable").addEventListener("click", closeAccountReceivableDialog);
document.getElementById("cancelAccountReceivable").addEventListener("click", closeAccountReceivableDialog);
accountReceivableForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const saveButton = document.getElementById("saveAccountReceivable");
  saveButton.disabled = true;
  const updatedValues = {
    name: document.getElementById("accountReceivableName").value.trim(),
    designation: document.getElementById("accountReceivableDesignation").value.trim(),
    number: document.getElementById("accountReceivableNumber").value.trim(),
  };
  try {
    const response = await fetchJSON("/api/cf2/account-receivable", {
      method: "POST",
      body: JSON.stringify(updatedValues),
    });
    apiError(response);
    accountReceivable.name = response.name || "";
    accountReceivable.designation = response.designation || "";
    accountReceivable.number = response.number || "";
    updateAccountReceivableSummary();
    closeAccountReceivableDialog();
    setStatus("Account Receivable details saved.");
  } catch (error) {
    setStatus(`Could not save Account Receivable details: ${error.message}`, true);
  } finally {
    updateControls();
  }
});

startAutomationButton.addEventListener("click", startOrStopAutomation);
document.getElementById("copyTransmittals").addEventListener("click", async () => {
  if (!transmittalsToCopy.length) return;
  try {
    const copied = await copyTextToClipboard(transmittalsToCopy.join("\n"));
    if (!copied) throw new Error("Your browser blocked clipboard access.");
    copyTransmittalsButton.classList.add("copied");
    copyTransmittalsLabel.textContent = `Copied ${transmittalsToCopy.length}!`;
    if (copyFeedbackTimer) clearTimeout(copyFeedbackTimer);
    copyFeedbackTimer = setTimeout(() => {
      copyTransmittalsButton.classList.remove("copied");
      copyTransmittalsLabel.textContent = "Copy Transmittal";
    }, 1600);
  } catch (error) {
    setStatus(`Could not copy transmittal numbers: ${error.message}`, true);
    setActionTicker(`Copy failed: ${error.message}`, "error");
  }
});

document.getElementById("manualLogToggle").addEventListener("click", () => {
  setLogDrawer(!manualLogDrawer.classList.contains("open"));
});

if (window.io) {
  const manualSocket = window.io(API_BASE);
  manualSocket.on("log", (data) => {
    if (!manualLogActive || !data?.message) return;
    const message = String(data.message);
    if (/^(?:127\.0\.0\.1|localhost)\s+-\s+-/.test(message)) return;
    const now = Date.now();
    if (message === lastServerLogLine && now - lastServerLogAt < 1000) return;
    lastServerLogLine = message;
    lastServerLogAt = now;
    appendManualDetailLog(message, String(data.level || "INFO").toUpperCase());
  });
}
document.getElementById("manualLogClose").addEventListener("click", () => {
  setLogDrawer(false);
  document.getElementById("manualLogToggle").focus();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && manualLogDrawer.classList.contains("open")) {
    setLogDrawer(false);
  }
});

populateClaimPeriod();
renderRows();
loadAccountReceivable();
refreshRunStatus();
