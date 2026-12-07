"""Beacon claim document upload API, based on the captured upload workflow."""

from datetime import datetime, timezone
import mimetypes
from pathlib import Path
import re

from app.core import browser_session
from app.core.logger import logger


DOCUMENT_TYPES = {
    "HDA": "Philhealth Hemodialysis Package Agreement Form",
    "OTH": "Other Documents",
    "CSF": "Claim Signature Form",
    "COE": "Certificate of Eligibility",
    "SOA": "Statement of Account",
    "PBEF": "Certificate of Eligibility",
    "HDR": "Hemodialysis Record",
}

STORED_NAME_KEYS = (
    "fileName", "filename", "name", "documentName",
    "documentFileName", "originalFileName",
)


def normalize_document_filename(value):
    """Normalize a document name, ignoring Beacon's PDF/A rename suffix."""
    name = Path(str(value).replace("\\", "/")).name.replace("_", " ").strip().casefold()
    return re.sub(r"\s+pdfa-\w+(?=\.[^.]+$)", "", name)


def stored_document_name(document):
    """Return the filename Beacon stored for a document."""
    return next((
        document.get(key) for key in STORED_NAME_KEYS if document.get(key)
    ), None)


def _document_type_for(path):
    """Map a patient document filename to its Beacon document type."""
    name = Path(path).stem.upper()
    name_tokens = set(re.split(r"[^A-Z0-9]+", name))
    if "CSF" in name:
        return "CSF"
    if "PBEF" in name or "COE" in name:
        return "COE"
    if "SOA" in name:
        return "SOA"
    if "AF" in name_tokens or "AGREEMENT" in name:
        return "HDA"
    if re.search(r"(?<![A-Z0-9])TX(?![A-Z])", name):
        return "HDR"
    return "OTH"


def _beacon_error_detail(response):
    """Return the most useful error text from a failed Beacon response."""
    try:
        payload = response.json()
    except ValueError:
        payload = None
    if isinstance(payload, dict):
        for key in (
            "exceptionMessage", "ExceptionMessage", "message", "Message",
            "error", "ErrorMessage", "title", "detail",
        ):
            value = payload.get(key)
            if isinstance(value, str) and value.strip():
                return value.strip()
    text = (response.text or "").strip()
    return text[:500] if text else f"HTTP {response.status_code}"


def upload_documents(claim_id, transmittal, files):
    """Upload a document batch for a claim using Beacon's multipart API."""
    hospital_code = transmittal.get("hospitalCode") or ""
    accreditation = transmittal.get("accreditationNumber") or ""
    if not hospital_code or not accreditation:
        raise RuntimeError("Transmittal is missing its hospital identity.")

    data, opened = [], []
    try:
        for index, path in enumerate(files):
            path = Path(path)
            upload_name = path.name.replace("_", " ")
            doc_type = _document_type_for(path)
            logger.info(f"Preparing {path.name} as {doc_type} ({DOCUMENT_TYPES[doc_type]}).")
            stream = path.open("rb")
            opened.append(stream)
            data.extend([
                (f"remarks_{index}", (None, "")),
                (f"documenttype_{index}", (None, doc_type)),
                (f"documentvalue_{index}", (None, DOCUMENT_TYPES[doc_type])),
                (f"file_{index}", (upload_name, stream, mimetypes.guess_type(upload_name)[0] or "application/octet-stream")),
            ])
        now = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        token = browser_session.require_auth_token()
        headers = {"Authorization": f"Bearer {token}"} if token else {}
        response = browser_session.http_request(
            "POST",
            browser_session._get_beacon_url().rstrip("/") + "/api/PHICDocument/UploadDocuments",
            params={
                "phicClaimId": int(claim_id), "dateToday": now,
                "hospitalCodeId": hospital_code, "returnDocument": "false",
                "accreditationNumber": accreditation,
            },
            headers=headers, files=data, timeout=120,
        )
        if not response.ok:
            detail = _beacon_error_detail(response)
            raise RuntimeError(f"Beacon returned HTTP {response.status_code}: {detail}")
        payload = response.json() if response.text else None
        logger.success(f"Uploaded {len(files)} document(s) to claim {claim_id}.")
        return payload
    except Exception as exc:
        logger.error(f"Beacon document upload failed for claim {claim_id}: {exc}")
        raise RuntimeError(f"Beacon document upload failed: {exc}") from exc
    finally:
        for stream in opened:
            stream.close()
