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
const accountReceivable = { name: "", designation: "", number: "" };
let nextRowId = 1;
let automationRunning = false;
let stopRequested = false;
let statusPollTimer = null;
let currentRun = null;
let transmittalsToCopy = [];
let copyFeedbackTimer = null;
const runStatusIcons = {
  success: "circle-check",
  failed: "circle-x",
  skipped: "circle-minus",
  running: "loader-circle",
  queued: "clock-3",
};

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
  };
}

function updateControls() {
  const locked = automationRunning;
  [
    pastedNames,
    claimYear,
    claimMonth,
    document.getElementById("addPastedNames"),
    document.getElementById("addBlankRow"),
    document.getElementById("editAccountReceivable"),
  ].forEach((control) => { control.disabled = locked; });
  document.querySelectorAll(".rows-table input, .rows-table button")
    .forEach((control) => { control.disabled = locked; });
  [
    document.getElementById("accountReceivableName"),
    document.getElementById("accountReceivableDesignation"),
    document.getElementById("accountReceivableNumber"),
    document.getElementById("saveAccountReceivable"),
  ].forEach((control) => { control.disabled = locked; });
  document.querySelectorAll(".column-paste")
    .forEach((button) => { button.disabled = locked || rows.length === 0; });
  document.getElementById("clearRows").disabled = locked || (!rows.length && !currentRun);
  startAutomationButton.disabled = locked ? stopRequested : rows.length === 0;
  startAutomationLabel.textContent = locked
    ? (stopRequested ? "Stopping..." : "Stop Automation")
    : "Start Automation";
  const startIconName = locked ? "square" : "play";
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
  input.disabled = automationRunning;
  if (input.type === "time") input.step = "60";
  if (options.placeholder) input.placeholder = options.placeholder;
  if (options.inputMode) input.inputMode = options.inputMode;
  input.addEventListener("input", () => {
    row[field] = input.value;
    if (field === "patient_name") input.setAttribute("aria-label", `${label} for ${row.patient_name || `row ${row.id}`}`);
  });
  cell.append(input);
  return cell;
}

function renderRows() {
  patientRows.replaceChildren();
  rows.forEach((row) => {
    const tableRow = document.createElement("tr");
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
    const removeButton = document.createElement("button");
    const removeLabel = document.createElement("span");
    removeButton.type = "button";
    removeButton.className = "row-remove";
    removeLabel.textContent = "Remove";
    removeButton.append(window.BeabotsIcons.create("trash-2", { size: 13 }), removeLabel);
    removeButton.disabled = automationRunning;
    removeButton.setAttribute("aria-label", `Remove row for ${row.patient_name || `row ${row.id}`}`);
    removeButton.addEventListener("click", () => {
      const index = rows.findIndex((item) => item.id === row.id);
      if (index >= 0) rows.splice(index, 1);
      renderRows();
      setStatus("Patient row removed.");
    });
    tableRow.addEventListener("input", (event) => {
      if (event.target.dataset.field === "patient_name") {
        removeButton.setAttribute("aria-label", `Remove row for ${row.patient_name || `row ${row.id}`}`);
      }
    });
    actionCell.append(removeButton);
    tableRow.append(actionCell);
    patientRows.append(tableRow);
  });

  const count = rows.length;
  document.getElementById("rowCountValue").textContent = `${count} ${count === 1 ? "patient" : "patients"}`;
  document.getElementById("rowsEmpty").hidden = count > 0;
  document.getElementById("rowsTableWrap").hidden = count === 0;
  updateControls();
}

function addRows(names) {
  const startIndex = rows.length;
  names.forEach((name) => rows.push(createPatientRow(name)));
  renderRows();
  const firstAddedRow = patientRows.querySelectorAll("tr")[startIndex];
  firstAddedRow?.querySelector('[data-field="member_pin"]').focus();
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

    const normalizedValues = values.map((value) => value.trim());
    if (field === "admission_time" || field === "discharge_time") {
      const invalidTimeIndex = normalizedValues.findIndex((value) => (
        value && !/^(?:[01]?\d|2[0-3]):[0-5]\d$/.test(value)
      ));
      if (invalidTimeIndex >= 0) {
        throw new Error(
          `Line ${invalidTimeIndex + 1} must be a time in HH:MM format for ${label}.`,
        );
      }
    }

    normalizedValues.forEach((value, index) => {
      rows[index][field] = value;
    });
    renderRows();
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
  records.forEach((record) => {
    const itemProgress = progress[String(record.excel_row)] || {};
    const status = itemProgress.status || "queued";
    const item = document.createElement("li");
    item.dataset.status = ["success", "failed", "skipped", "running"].includes(status)
      ? status
      : "queued";
    const description = document.createElement("span");
    description.textContent = `${record.patient_name || `Row ${record.excel_row}`}: ${
      itemProgress.message || itemProgress.phase || (status === "queued" ? "Waiting to start" : "")
    }`;
    const state = document.createElement("span");
    state.className = "run-result-status";
    state.append(
      window.BeabotsIcons.create(runStatusIcons[status] || "circle-help", { size: 12 }),
      document.createTextNode(status),
    );
    item.append(description, state);
    resultList.append(item);
  });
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
    automationRunning = Boolean(run && run.running);
    if (!automationRunning) stopRequested = false;
    updateControls();
    scheduleStatusPoll();
  } catch (error) {
    setStatus(`Could not load CF2 automation status: ${error.message}`, true);
    setActionTicker(`Could not load automation status: ${error.message}`, "error");
    scheduleStatusPoll();
  }
}

async function startOrStopAutomation() {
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
  automationRunning = true;
  updateControls();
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

const accountReceivableDialog = document.getElementById("accountReceivableDialog");
const accountReceivableForm = document.getElementById("accountReceivableForm");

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
