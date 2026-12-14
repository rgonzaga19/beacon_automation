from datetime import date, time
import unittest
from unittest.mock import patch

from openpyxl import Workbook

from app.api import cf2
from app.domain.time_parser import parse_optional_time, parse_time_range
from server import _analyze_workbook, _require_draft_claim, _require_editable_claim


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


class EditClaimRecoveryTests(unittest.TestCase):
    @patch("server.beacon_api.get_claims", return_value=[{"id": 123}])
    @patch(
        "server.beacon_api.get_transmittal_by_id",
        return_value={"transmittalStatusDescription": "TRANSMIT ERROR"},
    )
    def test_error_transmittal_claim_can_be_edited(self, _get_transmittal, _get_claims):
        transmittal, claim = _require_editable_claim(456, 123)

        self.assertEqual(transmittal["transmittalStatusDescription"], "TRANSMIT ERROR")
        self.assertEqual(claim["id"], 123)

    @patch("server.beacon_api.get_claims", return_value=[{"id": 123}])
    @patch(
        "server.beacon_api.get_transmittal_by_id",
        return_value={"transmittalStatusDescription": "TRANSMIT ERROR"},
    )
    def test_draft_only_operations_still_reject_error_transmittals(
        self, _get_transmittal, _get_claims
    ):
        with self.assertRaisesRegex(ValueError, "DRAFT"):
            _require_draft_claim(456, 123)

    @patch("app.api.cf2._put", return_value={"saved": True})
    @patch("app.api.cf2._post", return_value={"trackingNumber": "NEW-123"})
    @patch("app.api.cf2.get_hospital_identity", return_value={"hospitalCode": "D00050"})
    @patch(
        "app.api.cf2.get_cf1_summary",
        return_value={
            "eligibilityTrackingNumber": "OLD-456",
            "memberBirthday": date(1980, 1, 1),
            "patientBirthday": date(1950, 2, 2),
        },
    )
    def test_force_finalize_replaces_existing_tracking_number(
        self, _get_cf1, _get_identity, post, put
    ):
        result = cf2.finalize_claim_eligibility(
            123,
            456,
            date(2026, 12, 1),
            date(2026, 12, 2),
            force=True,
        )

        self.assertFalse(result["skipped"])
        self.assertTrue(result["replaced_existing"])
        self.assertEqual(result["tracking_number"], "NEW123")
        self.assertEqual(post.call_count, 1)
        self.assertEqual(
            put.call_args.args[0],
            "/api/PHICClaim/EditPHICClaimEligibilityTrackingNumber",
        )
        self.assertEqual(
            put.call_args.kwargs["json_body"]["eligibilityTrackingNumber"],
            "NEW123",
        )

    @patch("app.api.cf2._post")
    @patch("app.api.cf2.get_hospital_identity")
    @patch(
        "app.api.cf2.get_cf1_summary",
        return_value={"eligibilityTrackingNumber": "OLD-456"},
    )
    def test_finalize_keeps_skip_for_existing_draft_tracking_number(
        self, _get_cf1, get_identity, post
    ):
        result = cf2.finalize_claim_eligibility(
            123,
            456,
            date(2026, 12, 1),
            date(2026, 12, 2),
        )

        self.assertEqual(result, {"skipped": True, "reason": "already_finalized"})
        get_identity.assert_not_called()
        post.assert_not_called()


if __name__ == "__main__":
    unittest.main()
