"""Build Beacon draft remarks/title from a patient name and treatment dates."""

MAX_TITLE_LENGTH = 50

MONTH_FULL = {
    1: "JANUARY", 2: "FEBRUARY", 3: "MARCH", 4: "APRIL",
    5: "MAY", 6: "JUNE", 7: "JULY", 8: "AUGUST",
    9: "SEPTEMBER", 10: "OCTOBER", 11: "NOVEMBER", 12: "DECEMBER",
}

MONTH_ABBR = {
    1: "JAN", 2: "FEB", 3: "MAR", 4: "APR",
    5: "MAY", 6: "JUN", 7: "JUL", 8: "AUG",
    9: "SEP", 10: "OCT", 11: "NOV", 12: "DEC",
}


DEFAULT_DRAFT_TITLE_SETTINGS = {
    "name_format": "full_name",
    "date_format": "numeric",
}

DRAFT_TITLE_NAME_FORMATS = {"full_name", "last_name"}
DRAFT_TITLE_DATE_FORMATS = {"numeric", "month_full", "month_abbr"}


def normalize_draft_title_settings(settings=None):
    settings = settings if isinstance(settings, dict) else {}
    name_format = settings.get("name_format")
    date_format = settings.get("date_format")
    return {
        "name_format": (
            name_format
            if isinstance(name_format, str) and name_format in DRAFT_TITLE_NAME_FORMATS
            else DEFAULT_DRAFT_TITLE_SETTINGS["name_format"]
        ),
        "date_format": (
            date_format
            if isinstance(date_format, str) and date_format in DRAFT_TITLE_DATE_FORMATS
            else DEFAULT_DRAFT_TITLE_SETTINGS["date_format"]
        ),
    }


def _draft_title_name(patient_name, name_format):
    name = str(patient_name).strip()
    if name_format == "last_name":
        name = name.split(",", 1)[0].strip() if "," in name else name.split()[-1]
    return name.upper()


def _format_treatment_dates(first_treatment, last_treatment, date_format):
    if date_format == "numeric":
        first = first_treatment.strftime("%m/%d")
        last = last_treatment.strftime("%m/%d")
        if first_treatment == last_treatment:
            return f"{first}/{first_treatment.year}"
        if first_treatment.year == last_treatment.year:
            if first_treatment.month == last_treatment.month:
                return f"{first}-{last_treatment.day:02d}/{last_treatment.year}"
            return f"{first}-{last}/{last_treatment.year}"
        return (
            f"{first}/{first_treatment.year}-"
            f"{last}/{last_treatment.year}"
        )

    month_names = MONTH_FULL if date_format == "month_full" else MONTH_ABBR
    first_month = month_names[first_treatment.month]
    last_month = month_names[last_treatment.month]
    if date_format == "month_abbr":
        if first_treatment == last_treatment:
            return f"{first_month} {first_treatment.day:02d}"
        if first_treatment.month == last_treatment.month and first_treatment.year == last_treatment.year:
            return f"{first_month} {first_treatment.day:02d}-{last_treatment.day:02d}"
        return (
            f"{first_month} {first_treatment.day:02d} - "
            f"{last_month} {last_treatment.day:02d}"
        )

    if first_treatment == last_treatment:
        return f"{first_month} {first_treatment.day:02d}, {first_treatment.year}"
    if first_treatment.month == last_treatment.month and first_treatment.year == last_treatment.year:
        return (
            f"{first_month} {first_treatment.day:02d}-"
            f"{last_treatment.day:02d}, {last_treatment.year}"
        )
    return (
        f"{first_month} {first_treatment.day:02d}, {first_treatment.year} - "
        f"{last_month} {last_treatment.day:02d}, {last_treatment.year}"
    )


def build_draft_title(
    patient_name,
    first_treatment,
    last_treatment,
    name_format="full_name",
    date_format="numeric",
):
    """Build a formatted title from a patient name and treatment dates."""
    settings = normalize_draft_title_settings({
        "name_format": name_format,
        "date_format": date_format,
    })
    name = _draft_title_name(patient_name, settings["name_format"])
    date_part = _format_treatment_dates(
        first_treatment,
        last_treatment,
        settings["date_format"],
    )
    title = f"{name} {date_part}"

    if len(title) > MAX_TITLE_LENGTH:
        print(
            f"WARNING: Draft title exceeds {MAX_TITLE_LENGTH} chars "
            f"({len(title)}) — truncating: {title}"
        )
        title = title[:MAX_TITLE_LENGTH]

    return title