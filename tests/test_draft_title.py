from datetime import date

from app.automation.draft_title import build_draft_title


def test_builds_requested_title_date_formats():
    first = date(2026, 12, 7)
    last = date(2026, 12, 12)

    assert build_draft_title(
        "ABAO, JOHN D", first, last, name_format="last_name", date_format="numeric"
    ) == "ABAO 12/07-12/2026"
    assert build_draft_title(
        "ABAO, JOHN D", first, last, name_format="last_name", date_format="month_full"
    ) == "ABAO DECEMBER 07-12, 2026"
    assert build_draft_title(
        "ABAO, JOHN D", first, last, name_format="last_name", date_format="month_abbr"
    ) == "ABAO DEC 07-12"


def test_full_name_and_last_name_formats():
    first = date(2026, 12, 7)

    assert build_draft_title(
        "John Doe", first, first, name_format="full_name", date_format="month_full"
    ) == "JOHN DOE DECEMBER 07, 2026"
    assert build_draft_title(
        "John Doe", first, first, name_format="last_name", date_format="month_abbr"
    ) == "DOE DEC 07"
    assert build_draft_title(
        "ALARZAR, CELSO",
        first,
        first,
        name_format="last_name",
        date_format="month_abbr",
    ) == "ALARZAR DEC 07"
    assert build_draft_title(
        "DE OCAMPO, JENNIFER",
        first,
        first,
        name_format="last_name",
        date_format="month_abbr",
    ) == "DE OCAMPO DEC 07"


def test_default_title_format_uses_full_name_and_numeric_dates():
    assert build_draft_title(
        "ALARZAR, CELSO",
        date(2026, 12, 7),
        date(2026, 12, 12),
    ) == "ALARZAR, CELSO 12/07-12/2026"


def test_numeric_cross_year_range_labels_both_years():
    assert build_draft_title(
        "ABAO",
        date(2026, 12, 30),
        date(2027, 1, 2),
        date_format="numeric",
    ) == "ABAO 12/30/2026-01/02/2027"
