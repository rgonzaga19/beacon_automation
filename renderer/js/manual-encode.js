const monthNames = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const claimYear = document.getElementById("claimYear");
const claimMonth = document.getElementById("claimMonth");
const pastedNames = document.getElementById("pastedNames");
const patientRows = document.getElementById("patientRows");
const rows = [];
const accountReceivable = { name: "", designation: "", number: "" };
let nextRowId = 1;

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

function createPatientRow(name = "") {
  return {
    id: nextRowId++,
    claim_year: claimYear.value,
    claim_month: claimMonth.value,
    member_pin: "",
    patient_name: name,
    doctor: "",
    accreditation_no: "",
    treatment_dates: "",
    admission_time: "",
    discharge_time: "",
  };
}

function createCellInput(row, field, label, options = {}) {
  const cell = document.createElement("td");
  const input = document.createElement("input");
  input.dataset.field = field;
  input.value = row[field];
  input.setAttribute("aria-label", `${label} for ${row.patient_name || `row ${row.id}`}`);
  input.type = options.type || "text";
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
    removeButton.type = "button";
    removeButton.className = "row-remove";
    removeButton.textContent = "Remove";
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
  document.getElementById("rowCount").textContent = `${count} ${count === 1 ? "patient" : "patients"}`;
  document.getElementById("rowsEmpty").hidden = count > 0;
  document.getElementById("rowsTableWrap").hidden = count === 0;
  document.getElementById("clearRows").disabled = count === 0;
}

function addRows(names) {
  const startIndex = rows.length;
  names.forEach((name) => rows.push(createPatientRow(name)));
  renderRows();
  const firstAddedRow = patientRows.querySelectorAll("tr")[startIndex];
  firstAddedRow?.querySelector('[data-field="member_pin"]').focus();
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

document.getElementById("clearRows").addEventListener("click", () => {
  if (!rows.length || !window.confirm("Clear all patient rows from this page?")) return;
  rows.splice(0, rows.length);
  renderRows();
  setStatus("All patient rows cleared.");
});

claimYear.addEventListener("change", () => {
  rows.forEach((row) => { row.claim_year = claimYear.value; });
});
claimMonth.addEventListener("change", () => {
  rows.forEach((row) => { row.claim_month = claimMonth.value; });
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
accountReceivableForm.addEventListener("submit", (event) => {
  event.preventDefault();
  accountReceivable.name = document.getElementById("accountReceivableName").value.trim();
  accountReceivable.designation = document.getElementById("accountReceivableDesignation").value.trim();
  accountReceivable.number = document.getElementById("accountReceivableNumber").value.trim();
  document.getElementById("accountReceivableSummary").textContent = accountReceivable.name || "Not configured";
  closeAccountReceivableDialog();
});

populateClaimPeriod();
renderRows();
