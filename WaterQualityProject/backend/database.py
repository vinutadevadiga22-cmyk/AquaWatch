import hashlib
import hmac
import json
import os
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

BASE_DIR = Path(__file__).resolve().parent
DB_PATH = BASE_DIR / "aquawatch.db"

VALID_TICKET_STATUSES = ("Pending", "In Progress", "Resolved", "Rejected")


def get_connection() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


def init_db() -> None:
    """Create SQLite tables for users and water quality tickets if they do not exist."""
    with get_connection() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                phone TEXT NOT NULL UNIQUE,
                name TEXT NOT NULL,
                pin_hash TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS tickets (
                report_id TEXT PRIMARY KEY,
                user_id INTEGER,
                user_name TEXT NOT NULL,
                user_phone TEXT NOT NULL,
                latitude REAL NOT NULL,
                longitude REAL NOT NULL,
                image_filename TEXT NOT NULL,
                image_path TEXT NOT NULL,
                water_body_type TEXT NOT NULL,
                cleanliness_score INTEGER NOT NULL,
                cleanliness_category TEXT NOT NULL,
                severity_level TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'Pending',
                analysis_json TEXT NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
            );
            """
        )
        conn.commit()


def hash_pin(pin: str) -> str:
    salt = os.urandom(16).hex()
    digest = hashlib.pbkdf2_hmac("sha256", pin.encode("utf-8"), bytes.fromhex(salt), 100_000).hex()
    return f"{salt}${digest}"


def verify_pin(pin: str, stored_hash: str) -> bool:
    try:
        salt, expected_digest = stored_hash.split("$", 1)
    except ValueError:
        return False
    actual_digest = hashlib.pbkdf2_hmac(
        "sha256", pin.encode("utf-8"), bytes.fromhex(salt), 100_000
    ).hex()
    return hmac.compare_digest(actual_digest, expected_digest)


def _normalize_phone(phone: str) -> str:
    return "".join(ch for ch in phone.strip() if ch.isdigit() or ch == "+")


def create_user(phone: str, name: str, pin: str) -> Dict[str, Any]:
    clean_phone = _normalize_phone(phone)
    clean_name = name.strip()
    if not clean_phone or len(clean_phone) < 6:
        raise ValueError("Please enter a valid phone number.")
    if not clean_name:
        raise ValueError("Profile name is required.")
    if not pin or len(pin.strip()) < 4:
        raise ValueError("PIN must be at least 4 characters.")

    now = datetime.now(timezone.utc).isoformat()
    pin_hash = hash_pin(pin.strip())

    with get_connection() as conn:
        existing = conn.execute("SELECT id FROM users WHERE phone = ?", (clean_phone,)).fetchone()
        if existing:
            raise ValueError("An account with this phone number already exists.")
        cursor = conn.execute(
            "INSERT INTO users (phone, name, pin_hash, created_at) VALUES (?, ?, ?, ?)",
            (clean_phone, clean_name, pin_hash, now),
        )
        conn.commit()
        user_id = cursor.lastrowid
        row = conn.execute(
            "SELECT id, phone, name, created_at FROM users WHERE id = ?", (user_id,)
        ).fetchone()
    return dict(row)


def authenticate_user(phone: str, pin: str) -> Optional[Dict[str, Any]]:
    clean_phone = _normalize_phone(phone)
    with get_connection() as conn:
        row = conn.execute(
            "SELECT id, phone, name, pin_hash, created_at FROM users WHERE phone = ?",
            (clean_phone,),
        ).fetchone()
    if not row or not verify_pin(pin.strip(), row["pin_hash"]):
        return None
    return {
        "id": row["id"],
        "phone": row["phone"],
        "name": row["name"],
        "created_at": row["created_at"],
    }


def get_user_by_id(user_id: int) -> Optional[Dict[str, Any]]:
    with get_connection() as conn:
        row = conn.execute(
            "SELECT id, phone, name, created_at FROM users WHERE id = ?", (user_id,)
        ).fetchone()
    return dict(row) if row else None


def list_users() -> List[Dict[str, Any]]:
    with get_connection() as conn:
        rows = conn.execute(
            "SELECT id, phone, name, created_at FROM users ORDER BY created_at DESC"
        ).fetchall()
    return [dict(r) for r in rows]


def _row_to_ticket(row: sqlite3.Row) -> Dict[str, Any]:
    analysis = {}
    try:
        analysis = json.loads(row["analysis_json"])
    except json.JSONDecodeError:
        analysis = {}

    return {
        "report_id": row["report_id"],
        "user_id": row["user_id"],
        "user_name": row["user_name"],
        "user_phone": row["user_phone"],
        "latitude": row["latitude"],
        "longitude": row["longitude"],
        "image_filename": row["image_filename"],
        "image_path": row["image_path"],
        "water_body_type": row["water_body_type"],
        "cleanliness_score": row["cleanliness_score"],
        "cleanliness_category": row["cleanliness_category"],
        "severity_level": row["severity_level"],
        "status": row["status"],
        "observations": analysis.get("observations", []),
        "possible_causes": analysis.get("possible_causes", []),
        "recommended_remedies": analysis.get("recommended_remedies", []),
        "additional_recommendations": analysis.get("additional_recommendations", []),
        "limitations": analysis.get("limitations", ""),
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def create_ticket(
    *,
    report_id: str,
    user_id: Optional[int],
    user_name: str,
    user_phone: str,
    latitude: float,
    longitude: float,
    image_filename: str,
    image_path: str,
    analysis: Dict[str, Any],
    created_at: str,
) -> Dict[str, Any]:
    with get_connection() as conn:
        conn.execute(
            """
            INSERT INTO tickets (
                report_id, user_id, user_name, user_phone,
                latitude, longitude, image_filename, image_path,
                water_body_type, cleanliness_score, cleanliness_category, severity_level,
                status, analysis_json, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending', ?, ?, ?)
            """,
            (
                report_id,
                user_id,
                user_name,
                user_phone,
                latitude,
                longitude,
                image_filename,
                image_path,
                str(analysis.get("water_body_type", "Other")),
                int(analysis.get("cleanliness_score", 0)),
                str(analysis.get("cleanliness_category", "Unknown")),
                str(analysis.get("severity_level", "Moderate")),
                json.dumps(analysis),
                created_at,
                created_at,
            ),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM tickets WHERE report_id = ?", (report_id,)).fetchone()
    return _row_to_ticket(row)


def list_tickets(
    user_id: Optional[int] = None,
    status: Optional[str] = None,
) -> List[Dict[str, Any]]:
    query = "SELECT * FROM tickets WHERE 1=1"
    params: List[Any] = []
    if user_id is not None:
        query += " AND user_id = ?"
        params.append(user_id)
    if status and status != "All":
        query += " AND status = ?"
        params.append(status)
    query += " ORDER BY created_at DESC"

    with get_connection() as conn:
        rows = conn.execute(query, params).fetchall()
    return [_row_to_ticket(r) for r in rows]


def get_ticket(report_id: str) -> Optional[Dict[str, Any]]:
    with get_connection() as conn:
        row = conn.execute("SELECT * FROM tickets WHERE report_id = ?", (report_id,)).fetchone()
    return _row_to_ticket(row) if row else None


def update_ticket_status(report_id: str, status: str) -> Optional[Dict[str, Any]]:
    if status not in VALID_TICKET_STATUSES:
        raise ValueError(f"Invalid status '{status}'. Must be one of {VALID_TICKET_STATUSES}.")
    now = datetime.now(timezone.utc).isoformat()
    with get_connection() as conn:
        cursor = conn.execute(
            "UPDATE tickets SET status = ?, updated_at = ? WHERE report_id = ?",
            (status, now, report_id),
        )
        conn.commit()
        if cursor.rowcount == 0:
            return None
        row = conn.execute("SELECT * FROM tickets WHERE report_id = ?", (report_id,)).fetchone()
    return _row_to_ticket(row)


def delete_ticket(report_id: str) -> Optional[Dict[str, Any]]:
    with get_connection() as conn:
        row = conn.execute("SELECT * FROM tickets WHERE report_id = ?", (report_id,)).fetchone()
        if not row:
            return None
        ticket = _row_to_ticket(row)
        conn.execute("DELETE FROM tickets WHERE report_id = ?", (report_id,))
        conn.commit()
    return ticket


def get_ticket_stats() -> Dict[str, int]:
    with get_connection() as conn:
        total = conn.execute("SELECT COUNT(*) FROM tickets").fetchone()[0]
        pending = conn.execute("SELECT COUNT(*) FROM tickets WHERE status = 'Pending'").fetchone()[0]
        in_progress = conn.execute(
            "SELECT COUNT(*) FROM tickets WHERE status = 'In Progress'"
        ).fetchone()[0]
        resolved = conn.execute("SELECT COUNT(*) FROM tickets WHERE status = 'Resolved'").fetchone()[0]
        critical_high = conn.execute(
            "SELECT COUNT(*) FROM tickets WHERE severity_level IN ('High', 'Critical')"
        ).fetchone()[0]
        users_count = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
    return {
        "total": total,
        "pending": pending,
        "in_progress": in_progress,
        "resolved": resolved,
        "critical_high": critical_high,
        "users": users_count,
    }
