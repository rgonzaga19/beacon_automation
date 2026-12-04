from datetime import date, time
import unittest

from app.domain.manual_cf2 import parse_manual_cf2_records


class ManualCF2Tests(unittest.TestCase):
    def test_parses_manual_records_for_selected_claim_period(self):
        records = parse_manual_cf2_records(
            [
                {
                    "member_pin": "123456789",
                    "patient_name": "Patient One",
                    "doctor": "Dr. Example",
                    "accreditation_no": "ABC-123",
                    "treatment_dates": "3, 5, 7",
                    "admission_time": "07:30",
                    "discharge_time": "16:45",
                }
            ],
            "2026",
            "12",
        )

        record = records[0]
        self.assertEqual(record.member_pin, "123456789")
        self.assertEqual(
            record.treatment_dates,
            [date(2026, 12, 3), date(2026, 12, 5), date(2026, 12, 7)],
        )
        self.assertEqual(record.first_treatment, date(2026, 12, 3))
        self.assertEqual(record.last_treatment, date(2026, 12, 7))
        self.assertEqual(record.total_sessions, 3)
        self.assertEqual(record.admission_time, time(7, 30))
        self.assertEqual(record.discharge_time, time(16, 45))
        self.assertEqual(record.source_row, 1)

    def test_rejects_incomplete_or_invalid_manual_rows(self):
        cases = [
            (
                {
                    "patient_name": "Patient One",
                    "doctor": "Dr. Example",
                    "accreditation_no": "ABC-123",
                    "treatment_dates": "3, 5",
                },
                "Member PIN is required",
            ),
            (
                {
                    "member_pin": "123456789",
                    "patient_name": "Patient One",
                    "doctor": "Dr. Example",
                    "accreditation_no": "ABC-123",
                    "treatment_dates": "31",
                },
                "Invalid treatment dates",
            ),
            (
                {
                    "member_pin": "123456789",
                    "patient_name": "Patient One",
                    "doctor": "Dr. Example",
                    "accreditation_no": "ABC-123",
                    "treatment_dates": "3, 5",
                    "admission_time": "7:30 PM",
                },
                "Admission time must be a time in HH:MM format",
            ),
        ]
        for row, error in cases:
            with self.subTest(error=error):
                with self.assertRaisesRegex(ValueError, error):
                    parse_manual_cf2_records([row], "2026", "2")

    def test_rejects_invalid_claim_period(self):
        with self.assertRaisesRegex(ValueError, "valid claim year and month"):
            parse_manual_cf2_records([{}], "2026", "13")
