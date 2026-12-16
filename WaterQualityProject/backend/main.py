import json
import os
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import List

from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from google import genai
from google.genai import types

# Load environment variables from .env (keeps GEMINI_API_KEY out of source code)
load_dotenv()

GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "").strip()
MAX_IMAGE_SIZE_BYTES = 10 * 1024 * 1024  # 10 MB limit
ALLOWED_IMAGE_TYPES = {
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
}

BASE_DIR = Path(__file__).resolve().parent
UPLOADS_DIR = BASE_DIR / "uploads"
UPLOADS_DIR.mkdir(parents=True, exist_ok=True)

app = FastAPI(
    title="AquaWatch — Water Quality Reporting API",
    description="FastAPI backend that analyzes water body images using Google Gemini and stores uploads locally.",
    version="1.0.0",
)

# Allow requests from the React Native / Expo Go app
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Serve locally stored uploaded images so the mobile app can display them
app.mount("/uploads", StaticFiles(directory=str(UPLOADS_DIR)), name="uploads")


def build_gemini_prompt(latitude: float, longitude: float) -> str:
    """Create a structured prompt for Gemini visual water quality analysis."""
    return f"""
You are an environmental visual inspection assistant.
Analyze the uploaded image of a water body taken near GPS coordinates:
- Latitude: {latitude}
- Longitude: {longitude}

Return ONLY valid JSON matching this exact structure (no markdown fences, no extra text):
{{
  "water_body_type": "Lake | River | Pond | Stream | Other (mention uncertainty if unclear)",
  "cleanliness_score": 0,
  "cleanliness_category": "Visually clean | Slightly polluted | Moderately polluted | Heavily polluted | Extremely polluted",
  "severity_level": "Low | Moderate | High | Critical",
  "observations": ["List only issues actually visible in the image"],
  "possible_causes": ["Possible causes clearly distinguishing visual evidence from assumptions"],
  "recommended_remedies": ["Practical cleanup or prevention measures"],
  "additional_recommendations": ["Whether laboratory water testing or authority inspection is recommended"],
  "limitations": "This is a visual assessment only and does not scientifically measure pH, dissolved oxygen, BOD, COD, turbidity, or bacteria. Laboratory testing is required to establish actual water safety."
}}

Scoring guide for cleanliness_score (0 to 100):
- 80-100: Visually clean
- 60-79: Slightly polluted
- 40-59: Moderately polluted
- 20-39: Heavily polluted
- 0-19: Extremely polluted

Rules:
1. Do NOT invent observations that are not visible in the image.
2. Never invent scientific measurements like pH, BOD, COD, or bacterial counts.
3. Always include the limitations statement.
""".strip()


@app.get("/")
def health_check():
    """Simple endpoint to check that the FastAPI backend is running."""
    return {
        "status": "running",
        "app": "AquaWatch — Water Quality Reporting API",
        "gemini_key_configured": bool(GEMINI_API_KEY),
    }


@app.get("/reports")
def list_reports():
    """Return all locally saved water quality reports (newest first)."""
    reports = []
    for meta_file in sorted(UPLOADS_DIR.glob("*.json"), reverse=True):
        try:
            reports.append(json.loads(meta_file.read_text(encoding="utf-8")))
        except (OSError, json.JSONDecodeError):
            continue
    return reports


@app.post("/analyze-water")
async def analyze_water(
    image: UploadFile = File(...),
    latitude: float = Form(...),
    longitude: float = Form(...),
):
    """Receive a water body image + GPS coordinates, analyze with Gemini, and save locally."""
    if not GEMINI_API_KEY:
        raise HTTPException(
            status_code=500,
            detail="GEMINI_API_KEY is missing in backend/.env.",
        )

    # 1. Validate image MIME type
    content_type = (image.content_type or "").lower()
    if content_type not in ALLOWED_IMAGE_TYPES:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid image type '{content_type}'. Allowed types: JPEG, PNG, WEBP.",
        )

    # 2. Read and validate image size
    image_bytes = await image.read()
    if not image_bytes:
        raise HTTPException(status_code=400, detail="Uploaded image file is empty.")
    if len(image_bytes) > MAX_IMAGE_SIZE_BYTES:
        raise HTTPException(
            status_code=413,
            detail="Image file is too large. Maximum allowed size is 10 MB.",
        )

    # 3. Call Google Gemini multimodal model
    try:
        client = genai.Client(api_key=GEMINI_API_KEY)
        prompt = build_gemini_prompt(latitude=latitude, longitude=longitude)

        response = client.models.generate_content(
            model="gemini-2.5-flash",
            contents=[
                types.Part.from_bytes(data=image_bytes, mime_type=content_type),
                prompt,
            ],
            config=types.GenerateContentConfig(
                response_mime_type="application/json",
            ),
        )
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Gemini API request failed: {exc}",
        ) from exc

    # 4. Parse and validate Gemini JSON output
    raw_text = (response.text or "").strip()
    try:
        analysis = json.loads(raw_text)
    except json.JSONDecodeError as exc:
        raise HTTPException(
            status_code=502,
            detail="Gemini returned invalid JSON. Please try again.",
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
                detail=f"Gemini response missing expected field: {key}",
            )

    # 5. Save uploaded image and report metadata locally in backend/uploads/
    timestamp = datetime.now(timezone.utc)
    report_id = f"{timestamp.strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}"
    ext = ALLOWED_IMAGE_TYPES[content_type]
    image_filename = f"{report_id}{ext}"
    (UPLOADS_DIR / image_filename).write_bytes(image_bytes)

    report_payload = {
        "report_id": report_id,
        "created_at": timestamp.isoformat(),
        "latitude": latitude,
        "longitude": longitude,
        "image_filename": image_filename,
        "image_path": f"/uploads/{image_filename}",
        **analysis,
    }
    (UPLOADS_DIR / f"{report_id}.json").write_text(
        json.dumps(report_payload, indent=2),
        encoding="utf-8",
    )

    return report_payload
