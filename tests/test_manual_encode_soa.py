from datetime import date
from io import BytesIO
import unittest
from unittest.mock import patch
from pathlib import Path
from zipfile import ZipFile

from openpyxl import Workbook, load_workbook

from app.automation.soa import SOAAutomation
from app.domain.manual_cf2 import parse_manual_cf2_records
from app.domain.soa_excel import batch_workbooks, generate_workbook, parse_treatment_dates


class ManualEncodeSoaTests(unittest.TestCase):
    def test_batch_workbook_count_matches_generated_soa_files(self):
        source = Workbook()
        sheet = source.active
        sheet.append(["NAME OF PATIENT", "TREATMENT DATES"])
        sheet.append(["Patient One", "1, 3"])
        sheet.append(["Patient Two", "5"])
        upload = BytesIO()
        source.save(upload)
        upload.seek(0)

        archive, generated = batch_workbooks(upload, 1, 2026, return_count=True)

        with ZipFile(archive) as batch:
            soa_files = [name for name in batch.namelist() if name.endswith(".xlsx")]
        self.assertEqual(generated, 2)
        self.assertEqual(len(soa_files), generated)

    def test_batch_treatment_date_parser_is_shared_with_manual_encode(self):
        parsed, month, year = parse_treatment_dates("NOV 7, 11", 12, 2026)
        self.assertEqual((parsed, month, year), ({7: 1, 11: 1}, 11, 2026))
        self.assertEqual(parse_treatment_dates("29th Jul", 12, 2026), (29, 7, 2026))
        self.assertEqual(
            parse_treatment_dates("5;7;9", 12, 2026),
            ({5: 1, 7: 1, 9: 1}, 12, 2026),
        )

        record = parse_manual_cf2_records(
            [{
                "member_pin": "123456789",
                "patient_name": "Patient One",
                "doctor": "Dr. Example",
                "accreditation_no": "ABC-123",
                "treatment_dates": "NOV 7, 11",
            }],
            "2026",
            "12",
        )[0]
        self.assertEqual(record.treatment_dates, [date(2026, 11, 7), date(2026, 11, 11)])

    def test_manual_soa_workbook_supports_more_than_seven_treatment_dates(self):
        claims = [
            {
                "renderDate": f"2026-01-{day:02d}",
                "hasEpo": False,
                "epoQty": 1,
                "epoType": "alfa",
                "hasLab": False,
            }
            for day in range(1, 9)
        ]
        data = {"accessType": "fistula", "fluxType": "high", "claims": claims}

        with self.assertRaisesRegex(ValueError, "between 1 and 7 claims"):
            generate_workbook(data)

        output = generate_workbook(
            data,
            validate_epo_quantity=True,
            validate_laboratory=True,
            max_claims=31,
        )
        workbook = load_workbook(output, data_only=True)
        dates = {
            workbook.worksheets[0].cell(row, 8).value.date()
            for row in range(3, workbook.worksheets[0].max_row + 1)
            if workbook.worksheets[0].cell(row, 8).value
        }
        self.assertEqual(dates, {date(2026, 1, day) for day in range(1, 9)})

    def test_soa_runner_uses_exact_file_associated_with_each_transmittal(self):
        paths = {
            "TX-1": Path("row-1.xlsx"),
            "TX-2": Path("row-2.xlsx"),
        }
        automation = SOAAutomation(soa_paths_by_transmittal=paths, max_retries=0)
        processed = []

        def process(transmittal, index, total, soa_file_path=None):
            processed.append((transmittal, soa_file_path))
            return {"transmittal": transmittal, "status": "success", "message": "ok"}

        with patch.object(automation, "process_transmittal", side_effect=process):
            automation.run(["TX-1", "TX-2"])

        self.assertEqual(processed, [("TX-1", paths["TX-1"]), ("TX-2", paths["TX-2"])])


if __name__ == "__main__":
    unittest.main()
