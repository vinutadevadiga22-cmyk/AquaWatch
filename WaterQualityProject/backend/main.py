import base64
import io
import json
import logging
import os
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from groq import Groq
from itsdangerous import BadSignature, SignatureExpired, URLSafeTimedSerializer
from PIL import Image, ImageOps
from pydantic import BaseModel

import database

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s - %(message)s",
)
logger = logging.getLogger("aquawatch.api")

# Load environment variables from .env (keeps GROQ_API_KEY out of source code)
load_dotenv()

GROQ_API_KEY = os.getenv("GROQ_API_KEY", "").strip()
GROQ_MODEL = os.getenv("GROQ_MODEL", "qwen/qwen3.8-27b").strip()
ADMIN_USERNAME = os.getenv("ADMIN_USERNAME", "ADMIN").strip()
ADMIN_PASSWORD = os.getenv("ADMIN_PASSWORD", "12345").strip()
SESSION_SECRET = os.getenv("SESSION_SECRET", "aquawatch-demo-secret-2026").strip()

MAX_UPLOAD_BYTES = 15 * 1024 * 1024  # Raw upload limit before backend resize
MAX_IMAGE_DIM = 800  # Resize longest edge to 800px for fast Groq & lightweight repo storage
JPEG_QUALITY = 78

ALLOWED_IMAGE_TYPES = {
    "image/jpeg",
    "image/jpg",
    "image/png",
    "image/webp",
}

BASE_DIR = Path(__file__).resolve().parent
UPLOADS_DIR = BASE_DIR / "uploads"
TEMPLATES_DIR = BASE_DIR / "templates"
UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
TEMPLATES_DIR.mkdir(parents=True, exist_ok=True)

database.init_db()

serializer = URLSafeTimedSerializer(SESSION_SECRET)
ADMIN_COOKIE_NAME = "aquawatch_admin_session"

app = FastAPI(
    title="AquaWatch — Water Quality Reporting API",
    description="FastAPI backend using Groq Vision, SQLite persistence, and an Admin Dashboard.",
    version="2.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.mount("/uploads", StaticFiles(directory=str(UPLOADS_DIR)), name="uploads")
templates = Jinja2Templates(directory=str(TEMPLATES_DIR))

WATER_REPORT_JSON_SCHEMA: Dict[str, Any] = {
    "name": "water_quality_analysis",
    "strict": True,
    "schema": {
        "type": "object",
        "properties": {
            "water_body_type": {
                "type": "string",
                "description": "Lake | River | Pond | Stream | Other (mention uncertainty if unclear)",
            },
            "cleanliness_score": {
                "type": "integer",
                "description": "Cleanliness score from 0 to 100",
            },
            "cleanliness_category": {
                "type": "string",
                "enum": [
                    "Visually clean",
                    "Slightly polluted",
                    "Moderately polluted",
                    "Heavily polluted",
                    "Extremely polluted",
                ],
            },
            "severity_level": {
                "type": "string",
                "enum": ["Low", "Moderate", "High", "Critical"],
            },
            "observations": {
                "type": "array",
                "items": {"type": "string"},
            },
            "possible_causes": {
                "type": "array",
                "items": {"type": "string"},
            },
            "recommended_remedies": {
                "type": "array",
                "items": {"type": "string"},
            },
            "additional_recommendations": {
                "type": "array",
                "items": {"type": "string"},
            },
            "limitations": {
                "type": "string",
            },
        },
        "required": [
            "water_body_type",
            "cleanliness_score",
            "cleanliness_category",
            "severity_level",
            "observations",
            "possible_causes",
            "recommended_remedies",
            "additional_recommendations",
            "limitations",
        ],
        "additionalProperties": False,
    },
}


class RegisterRequest(BaseModel):
    phone: str
    name: str
    pin: str


class LoginRequest(BaseModel):
    phone: str
    pin: str


class TicketStatusUpdate(BaseModel):
    status: str


def build_groq_prompt(latitude: float, longitude: float) -> str:
    """Create a structured prompt for Groq visual water quality analysis."""
    return f"""
You are an environmental visual inspection assistant.
Analyze the uploaded image of a water body taken near GPS coordinates:
- Latitude: {latitude}
- Longitude: {longitude}

Scoring guide for cleanliness_score (0 to 100):
- 80-100: Visually clean
- 60-79: Slightly polluted
- 40-59: Moderately polluted
- 20-39: Heavily polluted
- 0-19: Extremely polluted

Rules:
1. Do NOT invent observations that are not visible in the image.
2. Never invent scientific measurements like pH, BOD, COD, or bacterial counts.
3. Always set limitations to: "This is a visual assessment only and does not scientifically measure pH, dissolved oxygen, BOD, COD, turbidity, or bacteria. Laboratory testing is required to establish actual water safety."
""".strip()


def resize_to_compact_jpeg(raw_bytes: bytes) -> bytes:
    """Resize and compress image to a compact JPEG (max 800px) for Groq and lightweight storage."""
    with Image.open(io.BytesIO(raw_bytes)) as img:
        img = ImageOps.exif_transpose(img)
        if img.mode != "RGB":
            img = img.convert("RGB")
        img.thumbnail((MAX_IMAGE_DIM, MAX_IMAGE_DIM), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=JPEG_QUALITY, optimize=True)
        return buf.getvalue()


def _is_admin_authenticated(request: Request) -> bool:
    token = request.cookies.get(ADMIN_COOKIE_NAME)
    if not token:
        return False
    try:
        data = serializer.loads(token, max_age=60 * 60 * 12)
        return data.get("role") == "admin"
    except (BadSignature, SignatureExpired):
        return False


# ---------------------------------------------------------------------------
# Health & Auth Endpoints
# ---------------------------------------------------------------------------


@app.get("/")
def health_check():
    """Simple endpoint to check that the FastAPI backend is running."""
    return {
        "status": "running",
        "app": "AquaWatch — Water Quality Reporting API",
        "provider": "groq",
        "groq_model": GROQ_MODEL,
        "groq_key_configured": bool(GROQ_API_KEY),
    }


@app.post("/auth/register")
def register_user(payload: RegisterRequest):
    """Register a user with phone number, profile name, and PIN."""
    try:
        user = database.create_user(
            phone=payload.phone,
            name=payload.name,
            pin=payload.pin,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"user": user}


@app.post("/auth/login")
def login_user(payload: LoginRequest):
    """Authenticate a user with phone number and PIN."""
    user = database.authenticate_user(phone=payload.phone, pin=payload.pin)
    if not user:
        raise HTTPException(status_code=401, detail="Invalid phone number or PIN.")
    return {"user": user}


@app.get("/users")
def get_users():
    """Return all registered demo users (without PIN hashes)."""
    return database.list_users()


# ---------------------------------------------------------------------------
# Ticket / Water Quality Analysis Endpoints
# ---------------------------------------------------------------------------


@app.get("/reports")
@app.get("/tickets")
def list_reports(
    user_id: Optional[int] = Query(default=None),
    status: Optional[str] = Query(default=None),
):
    """Return water quality tickets from SQLite (optionally filtered by user_id or status)."""
    return database.list_tickets(user_id=user_id, status=status)


@app.post("/analyze-water")
@app.post("/tickets")
async def analyze_water(
    image: UploadFile = File(...),
    latitude: float = Form(...),
    longitude: float = Form(...),
    user_id: Optional[int] = Form(default=None),
    user_name: Optional[str] = Form(default=None),
    user_phone: Optional[str] = Form(default=None),
):
    """Receive a water body image + GPS + user info, resize, analyze with Groq, and save to SQLite."""
    if not GROQ_API_KEY:
        raise HTTPException(
            status_code=500,
            detail="GROQ_API_KEY is missing in backend/.env.",
        )

    content_type = (image.content_type or "").lower()
    if content_type not in ALLOWED_IMAGE_TYPES:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid image type '{content_type}'. Allowed types: JPEG, PNG, WEBP.",
        )

    raw_bytes = await image.read()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Uploaded image file is empty.")
    if len(raw_bytes) > MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=413,
            detail="Image file is too large. Maximum allowed upload size is 15 MB.",
        )

    # Resolve user details from SQLite if user_id is provided
    resolved_user_name = (user_name or "Guest User").strip()
    resolved_user_phone = (user_phone or "N/A").strip()
    if user_id is not None:
        db_user = database.get_user_by_id(user_id)
        if not db_user:
            raise HTTPException(status_code=404, detail="User not found.")
        resolved_user_name = db_user["name"]
        resolved_user_phone = db_user["phone"]

    # Resize image to compact JPEG so it stays well under Groq's 4MB base64 limit & light for Git
    try:
        compact_bytes = resize_to_compact_jpeg(raw_bytes)
        logger.info(
            "analyze-water: user=%s (%s) lat=%.5f lon=%.5f | raw=%d bytes -> resized=%d bytes",
            resolved_user_name,
            resolved_user_phone,
            latitude,
            longitude,
            len(raw_bytes),
            len(compact_bytes),
        )
    except Exception as exc:
        logger.exception("Image resize failed")
        raise HTTPException(status_code=400, detail=f"Invalid image file: {exc}") from exc

    b64_image = base64.b64encode(compact_bytes).decode("utf-8")
    data_uri = f"data:image/jpeg;base64,{b64_image}"

    # Call Groq Vision with Structured JSON Output
    try:
        logger.info("Calling Groq Vision model=%s ...", GROQ_MODEL)
        client = Groq(api_key=GROQ_API_KEY)
        prompt = build_groq_prompt(latitude=latitude, longitude=longitude)

        completion = client.chat.completions.create(
            model=GROQ_MODEL,
            messages=[
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": prompt},
                        {"type": "image_url", "image_url": {"url": data_uri}},
                    ],
                }
            ],
            response_format={
                "type": "json_schema",
                "json_schema": WATER_REPORT_JSON_SCHEMA,
            },
            temperature=0.2,
        )
        logger.info("Groq Vision response received successfully.")
    except Exception as exc:
        logger.exception("Groq API request failed")
        raise HTTPException(
            status_code=502,
            detail=f"Groq API request failed: {exc}",
        ) from exc

    raw_text = (completion.choices[0].message.content or "").strip()
    try:
        analysis = json.loads(raw_text)
    except json.JSONDecodeError as exc:
        raise HTTPException(
            status_code=502,
            detail="Groq returned invalid JSON. Please try again.",
        ) from exc

    required_keys: List[str] = [
        "water_body_type",
        "cleanliness_score",
        "cleanliness_category",
        "severity_level",
        "observations",
        "possible_causes",
        "recommended_remedies",
        "additional_recommendations",
        "limitations",
    ]
    for key in required_keys:
        if key not in analysis:
            raise HTTPException(
                status_code=502,
                detail=f"Groq response missing expected field: {key}",
            )

    timestamp = datetime.now(timezone.utc)
    report_id = f"{timestamp.strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}"
    image_filename = f"{report_id}.jpg"
    (UPLOADS_DIR / image_filename).write_bytes(compact_bytes)

    ticket = database.create_ticket(
        report_id=report_id,
        user_id=user_id,
        user_name=resolved_user_name,
        user_phone=resolved_user_phone,
        latitude=latitude,
        longitude=longitude,
        image_filename=image_filename,
        image_path=f"/uploads/{image_filename}",
        analysis=analysis,
        created_at=timestamp.isoformat(),
    )
    logger.info(
        "Saved ticket report_id=%s score=%s severity=%s status=%s",
        ticket["report_id"],
        ticket["cleanliness_score"],
        ticket["severity_level"],
        ticket["status"],
    )
    return ticket


@app.patch("/tickets/{report_id}")
def update_ticket_status_api(report_id: str, payload: TicketStatusUpdate):
    """Update a ticket's status (Pending, In Progress, Resolved, Rejected)."""
    try:
        updated = database.update_ticket_status(report_id, payload.status)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not updated:
        raise HTTPException(status_code=404, detail="Ticket not found.")
    return updated


@app.delete("/tickets/{report_id}")
def delete_ticket_api(report_id: str):
    """Delete a ticket from SQLite and remove its uploaded image."""
    deleted = database.delete_ticket(report_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Ticket not found.")

    img_file = UPLOADS_DIR / deleted["image_filename"]
    if img_file.exists():
        img_file.unlink(missing_ok=True)
    return {"deleted": True, "report_id": report_id}


# ---------------------------------------------------------------------------
# Admin Web Dashboard (Jinja2)
# ---------------------------------------------------------------------------


@app.get("/admin/login", response_class=HTMLResponse)
def admin_login_page(request: Request, error: Optional[str] = None):
    if _is_admin_authenticated(request):
        return RedirectResponse(url="/admin", status_code=302)
    return templates.TemplateResponse(
        request=request,
        name="admin_login.html",
        context={"error": error},
    )


@app.post("/admin/login")
def admin_login_submit(
    request: Request,
    username: str = Form(...),
    password: str = Form(...),
):
    if username.strip() == ADMIN_USERNAME and password.strip() == ADMIN_PASSWORD:
        token = serializer.dumps({"role": "admin"})
        response = RedirectResponse(url="/admin", status_code=302)
        response.set_cookie(
            key=ADMIN_COOKIE_NAME,
            value=token,
            httponly=True,
            samesite="lax",
            max_age=60 * 60 * 12,
        )
        return response
    return templates.TemplateResponse(
        request=request,
        name="admin_login.html",
        context={"error": "Invalid username or password."},
        status_code=401,
    )


@app.post("/admin/logout")
def admin_logout():
    response = RedirectResponse(url="/admin/login", status_code=302)
    response.delete_cookie(ADMIN_COOKIE_NAME)
    return response


@app.get("/admin", response_class=HTMLResponse)
def admin_dashboard_page(
    request: Request,
    status: Optional[str] = Query(default="All"),
):
    if not _is_admin_authenticated(request):
        return RedirectResponse(url="/admin/login", status_code=302)

    tickets = database.list_tickets(status=status)
    stats = database.get_ticket_stats()
    users = database.list_users()
    return templates.TemplateResponse(
        request=request,
        name="admin_dashboard.html",
        context={
            "tickets": tickets,
            "stats": stats,
            "users": users,
            "selected_status": status or "All",
            "valid_statuses": database.VALID_TICKET_STATUSES,
        },
    )


@app.post("/admin/tickets/{report_id}/status")
def admin_update_ticket_status(
    request: Request,
    report_id: str,
    status: str = Form(...),
):
    if not _is_admin_authenticated(request):
        return RedirectResponse(url="/admin/login", status_code=302)
    try:
        database.update_ticket_status(report_id, status)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return RedirectResponse(url="/admin", status_code=303)


@app.post("/admin/tickets/{report_id}/delete")
def admin_delete_ticket(request: Request, report_id: str):
    if not _is_admin_authenticated(request):
        return RedirectResponse(url="/admin/login", status_code=302)
    deleted = database.delete_ticket(report_id)
    if deleted:
        img_file = UPLOADS_DIR / deleted["image_filename"]
        if img_file.exists():
            img_file.unlink(missing_ok=True)
    return RedirectResponse(url="/admin", status_code=303)
