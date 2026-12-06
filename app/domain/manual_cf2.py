from datetime import date, datetime

from app.domain.patient_record import PatientRecord
from app.domain.soa_excel import parse_treatment_dates


def _text(value):
    return str(value).strip() if value is not None else ""


def _parse_time(value, row_number, field_name):
    value = _text(value)
    if not value:
        return None
    try:
        return datetime.strptime(value, "%H:%M").time()
    except ValueError as ex:
        raise ValueError(
            f"Row {row_number}: {field_name} must be a time in HH:MM format."
        ) from ex


def parse_manual_cf2_records(rows, claim_year, claim_month):
    if not isinstance(rows, list) or not rows:
        raise ValueError("Add at least one patient row before starting automation.")

    try:
        year = int(claim_year)
        month = int(claim_month)
        datetime(year, month, 1)
    except (TypeError, ValueError, OverflowError) as ex:
        raise ValueError("Choose a valid claim year and month.") from ex

    records = []
    for row_number, row in enumerate(rows, start=1):
        if not isinstance(row, dict):
            raise ValueError(f"Row {row_number}: Patient data must be an object.")

        member_pin = _text(row.get("member_pin"))
        patient_name = _text(row.get("patient_name"))
        doctor = _text(row.get("doctor"))
        accreditation_no = _text(row.get("accreditation_no"))
        treatment_dates_raw = _text(row.get("treatment_dates"))

        required_fields = (
            ("Member PIN", member_pin),
            ("patient name", patient_name),
            ("attending nephrologist", doctor),
            ("accreditation number", accreditation_no),
            ("treatment dates", treatment_dates_raw),
        )
        for field_name, value in required_fields:
            if not value:
                raise ValueError(f"Row {row_number}: {field_name} is required.")

        treatment_warnings = []
        try:
            treatment_result = parse_treatment_dates(
                treatment_dates_raw,
                month,
                year,
                treatment_warnings.append,
            )
            if not treatment_result:
                raise ValueError("No treatment dates could be read.")
            treatment_days, treatment_month, treatment_year = treatment_result
            if isinstance(treatment_days, int):
                treatment_days = {treatment_days: 1}
            treatment_dates = sorted(
                date(treatment_year, treatment_month, day)
                for day in treatment_days
            )
            if treatment_warnings:
                raise ValueError("; ".join(treatment_warnings))
        except (TypeError, ValueError) as ex:
            raise ValueError(
                f"Row {row_number}: Invalid treatment dates: {ex}"
            ) from ex
        if not treatment_dates:
            raise ValueError(
                f"Row {row_number}: Could not read treatment dates "
                f"{treatment_dates_raw!r}. Enter days separated by commas, "
                "using the selected claim month."
            )

        admission_time = _parse_time(
            row.get("admission_time"), row_number, "Admission time"
        )
        discharge_time = _parse_time(
            row.get("discharge_time"), row_number, "Discharge time"
        )

        record = PatientRecord(
            transmittal="",
            patient_name=patient_name,
            doctor=doctor,
            accreditation_no=accreditation_no,
            treatment_dates_raw=treatment_dates_raw,
            member_pin=member_pin,
            admission_time=admission_time,
            discharge_time=discharge_time,
            source_row=row_number,
        )
        record.treatment_dates = treatment_dates
        record.first_treatment = treatment_dates[0]
        record.last_treatment = treatment_dates[-1]
        record.total_sessions = len(treatment_dates)
        records.append(record)

    return records
