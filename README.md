# AquaWatch

AI-Based Water Quality Reporting Mobile Application built with **React Native (Expo SDK 58 / Expo Go)**, **FastAPI**, and **Google Gemini AI**.

## Project Structure

```text
Community Project/
├── start_app.bat                    # One-click Windows launcher (FastAPI + Expo Go QR)
├── WaterQualityProject/
│   └── backend/
│       ├── main.py                  # FastAPI + Gemini multimodal analysis + local uploads
│       ├── .env.example             # Environment variable template (GEMINI_API_KEY)
│       ├── requirements.txt         # Python dependencies
│       └── uploads/                 # Local storage for uploaded water images & reports
└── mobile/                          # Expo SDK 58 React Native app (AquaWatch)
    ├── src/app/index.tsx            # Capture/gallery, JPEG conversion, GPS, AI results & debug log
    ├── src/app/explore.tsx          # Saved Reports tab (reads from /reports)
    ├── src/lib/api.ts               # FastAPI client (auto-detects Expo Go LAN host)
    ├── app.json
    └── package.json
```

## Quick Start (Windows)

1. Copy `WaterQualityProject/backend/.env.example` to `WaterQualityProject/backend/.env` and add your `GEMINI_API_KEY`.
2. Run:
   ```bat
   .\start_app.bat
   ```
3. Scan the **Expo Go** QR code on your Android/iOS device (on the same Wi-Fi network).
