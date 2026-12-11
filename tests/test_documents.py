import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from app.api import documents
from server import _leading_date_filename_match


class FakeResponse:
    def __init__(self, status_code=201, payload=None):
        self.status_code = status_code
        self.ok = 200 <= status_code < 400
        self._payload = payload or {}
        self.text = "{}"

    def json(self):
        return self._payload


class DocumentTypeMappingTests(unittest.TestCase):
    def test_tx_files_map_to_hemodialysis_record(self):
        for filename in ("TX.pdf", "VERGARA 29 - TX.pdf", "TX-1.pdf"):
            with self.subTest(filename=filename):
                self.assertEqual(documents._document_type_for(filename), "HDR")

    def test_tx_substrings_are_not_treated_as_hemodialysis_records(self):
        for filename in ("TXT.pdf", "NEXTX.pdf", "ATX.pdf"):
            with self.subTest(filename=filename):
                self.assertEqual(documents._document_type_for(filename), "OTH")

    def test_existing_document_mappings_are_preserved(self):
        expected = {
            "AF.pdf": "HDA",
            "AGREEMENT.pdf": "HDA",
            "SOA.pdf": "SOA",
            "CSF.pdf": "CSF",
            "PBEF.pdf": "COE",
            "COE.pdf": "COE",
            "CF4.pdf": "OTH",
        }
        for filename, document_type in expected.items():
            with self.subTest(filename=filename):
                self.assertEqual(documents._document_type_for(filename), document_type)


class DocumentNameTests(unittest.TestCase):
    def test_beacon_pdfa_suffix_is_ignored_when_comparing_names(self):
        self.assertEqual(
            documents.normalize_document_filename("VERGARA 29 - TX_PDFA-1b.pdf"),
            documents.normalize_document_filename("VERGARA 29 - TX.pdf"),
        )

    def test_stored_name_is_read_from_beacon_name_key(self):
        document = {
            "id": 1,
            "name": "VERGARA 29 - TX_PDFA-1b.pdf",
            "documentType": "HDR",
        }
        self.assertEqual(
            documents.stored_document_name(document),
            "VERGARA 29 - TX_PDFA-1b.pdf",
        )


class LeadingDateFilenameMatchTests(unittest.TestCase):
    def test_matches_single_leading_day_before_surname(self):
        self.assertEqual(
            _leading_date_filename_match("15 GONZAGA SOA.pdf", ["GONZAGA"]),
            ({15}, ""),
        )

    def test_matches_leading_day_range_and_ignores_document_type(self):
        self.assertEqual(
            _leading_date_filename_match("13-15 GONZAGA ROMEL TX.pdf", ["GONZAGA"]),
            ({13, 14, 15}, "ROMEL"),
        )

    def test_rejects_nonmatching_or_invalid_leading_dates(self):
        for filename in ("GONZAGA 15 SOA.pdf", "32 GONZAGA SOA.pdf", "15 VERGARA SOA.pdf"):
            with self.subTest(filename=filename):
                self.assertIsNone(_leading_date_filename_match(filename, ["GONZAGA"]))


class UploadDocumentsTests(unittest.TestCase):
    def test_tx_file_is_sent_as_hemodialysis_record(self):
        transmittal = {"hospitalCode": "D00050", "accreditationNumber": "D92000500"}
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "VERGARA 29 - TX.pdf"
            path.write_bytes(b"%PDF-1.4 test")
            response = FakeResponse(201, {"uploaded": True})
            with patch.object(documents.browser_session, "require_auth_token", return_value="token"), \
                 patch.object(documents.browser_session, "http_request", return_value=response) as request:
                documents.upload_documents(16925116, transmittal, [path])

        fields = dict(request.call_args.kwargs["files"])
        self.assertEqual(fields["documenttype_0"], (None, "HDR"))
        self.assertEqual(fields["documentvalue_0"], (None, "Hemodialysis Record"))

    def test_beacon_error_message_is_surfaced(self):
        transmittal = {"hospitalCode": "D00050", "accreditationNumber": "D92000500"}
        response = FakeResponse(400, {"exceptionMessage": "Document already exists"})
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "TX.pdf"
            path.write_bytes(b"%PDF-1.4 test")
            with patch.object(documents.browser_session, "require_auth_token", return_value="token"), \
                 patch.object(documents.browser_session, "http_request", return_value=response):
                with self.assertRaises(RuntimeError) as raised:
                    documents.upload_documents(16925116, transmittal, [path])

        self.assertIn("Document already exists", str(raised.exception))


if __name__ == "__main__":
    unittest.main()
