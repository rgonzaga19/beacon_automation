import unittest
from datetime import date
from unittest.mock import patch

from app.api import cf2


class Cf2PdfDetailsTests(unittest.TestCase):
    @patch("app.api.cf2._get")
    def test_unwraps_beacon_pdf_details_and_signed_date(self, get):
        pdf_details = {"dateSigned": "2000-01-01T16:00:00Z"}
        get.return_value = {"phicCf2PdfDetails": pdf_details}

        result = cf2.get_cf2_pdf_details(123, 456)

        self.assertEqual(result, pdf_details)
        get.assert_called_once_with(
            "/api/PHICDocument/GetCf2PdfDetails",
            params={"PHICClaimId": 123, "Type": "cf2", "clientId": 456},
        )

    @patch("app.api.cf2._get")
    def test_accepts_flat_pdf_details_response(self, get):
        pdf_details = {"dateSigned": "2000-01-01T16:00:00Z"}
        get.return_value = pdf_details

        self.assertEqual(cf2.get_cf2_pdf_details(123, 456), pdf_details)

    @patch("app.api.cf2._get")
    def test_rejects_invalid_wrapped_pdf_details(self, get):
        get.return_value = {"phicCf2PdfDetails": None}

        with self.assertRaisesRegex(cf2.Cf2ApiError, "invalid phicCf2PdfDetails"):
            cf2.get_cf2_pdf_details(123, 456)

    def test_formats_esoa_signatory_date_as_beacon_date(self):
        self.assertEqual(
            cf2.format_esoa_signatory_date(date(2000, 1, 2)),
            "01-02-2000",
        )


if __name__ == "__main__":
    unittest.main()
