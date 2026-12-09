from datetime import time
import unittest

from openpyxl import Workbook

from app.domain.time_parser import parse_optional_time, parse_time_range
from server import _analyze_workbook


class CF2TimeParserTests(unittest.TestCase):
    def test_parses_optional_admission_and_discharge_times(self):
        self.assertEqual(
            parse_optional_time("05:25PM", "admission time"),
            time(17, 25),
        )
        self.assertEqual(
            parse_optional_time("09:25 PM", "discharge time"),
            time(21, 25),
        )
        self.assertEqual(parse_optional_time("08:10"), time(8, 10))
        self.assertEqual(parse_optional_time(time(7, 30)), time(7, 30))

    def test_optional_times_may_be_blank_and_invalid_values_name_the_field(self):
        self.assertIsNone(parse_optional_time(None, "admission time"))
        self.assertIsNone(parse_optional_time("  ", "discharge time"))
        with self.assertRaisesRegex(ValueError, "Invalid admission time"):
            parse_optional_time("13:00 PM", "admission time")

    def test_legacy_time_range_remains_supported(self):
        self.assertEqual(
            parse_time_range("05:25PM-09:25PM"),
            (time(17, 25), time(21, 25)),
        )

    def test_workbook_parser_reads_split_optional_time_columns(self):
        workbook = Workbook()
        sheet = workbook.active
        sheet.title = "Sheet1"
        sheet.append(
            [
                "MEMBER PIN",
                "NAME OF PATIENT",
                "ATTENDING/ NEPHROLOGIST",
                "ACCREDITATION NO.",
                "TREATMENT DATES",
                "ADMISSION TIME (OPTIONAL)",
                "DISCHARGE TIME (OPTIONAL)",
            ]
        )
        sheet.append(
            [
                "123456789",
                "PATIENT ONE",
                "Dr. Example",
                "ABC-123",
                "JULY 1, 2",
                "05:25PM",
                "",
            ]
        )
        sheet.append(
            [
                "987654321",
                "PATIENT TWO",
                "Dr. Example",
                "ABC-123",
                "JULY 1, 2",
                "",
                "09:25PM",
            ]
        )

        records = _analyze_workbook(workbook, 2026, 7)

        self.assertEqual(records[0].admission_time, time(17, 25))
        self.assertIsNone(records[0].discharge_time)
        self.assertIsNone(records[1].admission_time)
        self.assertEqual(records[1].discharge_time, time(21, 25))


if __name__ == "__main__":
    unittest.main()
