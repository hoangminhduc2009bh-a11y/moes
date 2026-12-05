import base64
from datetime import date, datetime, timedelta
import hashlib
import io
import json
import os
import secrets
import PyPDF2
import docx
import urllib.parse
import re
import secrets
import threading
#! GOI HAM LA BO 

from typing import List, Optional
from dotenv import load_dotenv
from fastapi import Cookie, Depends, FastAPI, File, Form, HTTPException, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, RedirectResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from fastapi.staticfiles import StaticFiles
from google.oauth2.credentials import Credentials
from googleapiclient.discovery import build
from googleapiclient.errors import HttpError
from googleapiclient.http import MediaIoBaseUpload
import httpx
import jwt
from fastapi.responses import FileResponse, RedirectResponse, StreamingResponse
from pydantic import BaseModel
import requests
from sqlalchemy.orm import Session
import sys 
import asyncio
from google.auth.transport.requests import Request as GoogleAuthRequest
from datetime import timezone

filter_warnings = True

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

#! Import cấu hình DB (Đã thêm LessonDocument)
from database import (
    ChatHistory, Flashcard, FlashcardProgress, Lesson,
    LessonDocument, QuizHistory, SiteSetting, User, get_db, init_db
)

load_dotenv(os.path.join(os.path.dirname(__file__), ".env"))

#! Cho phép truyền OAuth không bảo mật khi chạy trên Localhost
os.environ['OAUTHLIB_INSECURE_TRANSPORT'] = '1'

#! Khởi tạo DB
init_db()

#! Cấu hình Biến Môi Trường cho Main API
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "")
PEXELS_API_KEY = os.getenv("PEXELS_API_KEY", "")
CLIENT_SECRET = os.getenv("CLIENT_SECRET", "")
CLIENT_ID = os.getenv("CLIENT_ID", "111771826078-08nc457dvolh171ucm69d7ucsvb06qqk.apps.googleusercontent.com")
BASE_URL = os.getenv("BASE_URL", "http://localhost:8000")

ALLOWED_ORIGINS = [origin.strip() for origin in os.getenv("ALLOWED_ORIGINS", "*").split(",") if origin.strip()]

JWT_SECRET = os.getenv("JWT_SECRET", "HOANG_DUC_SECRET_KEY_VO_CUNG_BAO_MAT")
JWT_ALGORITHM = "HS256"
USERINFO_URL = 'https://www.googleapis.com/oauth2/v2/userinfo'

ADMIN_EMAILS = ["hoangminhduc2009.bh@gmail.com"]
STREAK_MILESTONES = [3, 7, 30, 100]

#! Cấu hình Biến Môi Trường cho Google Drive

GOOGLE_DRIVE_CLIENT_ID = os.getenv("GOOGLE_DRIVE_CLIENT_ID", "")
GOOGLE_DRIVE_CLIENT_SECRET = os.getenv("GOOGLE_DRIVE_CLIENT_SECRET", "")
GOOGLE_DRIVE_REFRESH_TOKEN = os.getenv("GOOGLE_DRIVE_REFRESH_TOKEN", "")
GOOGLE_DRIVE_FOLDER_ID = os.getenv("GOOGLE_DRIVE_FOLDER_ID", "")

DRIVE_TOKEN_URI = "https://oauth2.googleapis.com/token"
DRIVE_SCOPES = ["https://www.googleapis.com/auth/drive.file"]

ALLOWED_MIME_TYPES = {
    "application/pdf": ".pdf",
    "application/msword": ".doc",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
    "application/vnd.ms-powerpoint": ".ppt",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
    "audio/mpeg": ".mp3",
    "audio/mp3": ".mp3",
    "audio/wav": ".wav",
    "audio/x-wav": ".wav",
    "audio/ogg": ".ogg",
    "audio/mp4": ".m4a",
}


MAX_FILE_SIZE_BYTES = 25 * 1024 * 1024  # 25MB

app = FastAPI(title="English Learning AI API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS if ALLOWED_ORIGINS else ["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

security = HTTPBearer()

#! ==========================================
#! DRIVER SERVICE MODULE (LOGIC GOOGLE DRIVE)
#! ==========================================

class DriveServiceError(Exception):
    pass

def _get_drive_credentials() -> Credentials:
    if not (GOOGLE_DRIVE_CLIENT_ID and GOOGLE_DRIVE_CLIENT_SECRET and GOOGLE_DRIVE_REFRESH_TOKEN):
        raise DriveServiceError(
            "Thiếu cấu hình Google Drive. Vui lòng khai báo GOOGLE_DRIVE_CLIENT_ID, "
            "GOOGLE_DRIVE_CLIENT_SECRET, GOOGLE_DRIVE_REFRESH_TOKEN trong biến môi trường."
        )
    return Credentials(
        token=None,
        refresh_token=GOOGLE_DRIVE_REFRESH_TOKEN,
        token_uri=DRIVE_TOKEN_URI,
        client_id=GOOGLE_DRIVE_CLIENT_ID,
        client_secret=GOOGLE_DRIVE_CLIENT_SECRET,
        scopes=DRIVE_SCOPES,
    )

def _get_drive_service():
    creds = _get_drive_credentials()
    return build("drive", "v3", credentials=creds, cache_discovery=False)


ALLOWED_EXTENSIONS = {".pdf", ".doc", ".docx", ".ppt", ".pptx", ".mp3", ".wav", ".m4a", ".ogg", ".webm"}

def validate_upload(filename: str, mime_type: str, file_size: int) -> None:
    ext = os.path.splitext(filename or "")[1].lower()
    if mime_type not in ALLOWED_MIME_TYPES and ext not in ALLOWED_EXTENSIONS:
        raise DriveServiceError(
            f"Định dạng file '{filename}' ({mime_type}) không được hỗ trợ."
        )
    if file_size <= 0:
        raise DriveServiceError("File rỗng, vui lòng chọn lại file tài liệu.")
    if file_size > MAX_FILE_SIZE_BYTES:
        raise DriveServiceError(
            f"File '{filename}' vượt quá dung lượng cho phép ({MAX_FILE_SIZE_BYTES // (1024*1024)}MB)."
        )

def upload_file_to_drive(file_bytes: bytes, filename: str, mime_type: str) -> dict:
    try:
        service = _get_drive_service()
        file_metadata = {"name": filename}
        if GOOGLE_DRIVE_FOLDER_ID:
            file_metadata["parents"] = [GOOGLE_DRIVE_FOLDER_ID]

        media = MediaIoBaseUpload(io.BytesIO(file_bytes), mimetype=mime_type, resumable=False)
        uploaded = (
            service.files()
            .create(body=file_metadata, media_body=media, fields="id, webViewLink, webContentLink")
            .execute()
        )
        file_id = uploaded.get("id")

        # Cấp quyền đọc công khai
        service.permissions().create(
            fileId=file_id,
            body={"role": "reader", "type": "anyone"},
        ).execute()

        refreshed = (
            service.files()
            .get(fileId=file_id, fields="id, webViewLink, webContentLink")
            .execute()
        )

        return {
            "drive_file_id": refreshed.get("id"),
            "web_view_link": refreshed.get("webViewLink"),
            "web_content_link": refreshed.get("webContentLink"),
            "file_name": filename,
            "mime_type": mime_type,
        }
    except HttpError as e:
        raise DriveServiceError(f"Lỗi Google Drive API khi upload file: {e}") from e

def delete_file_from_drive(drive_file_id: str) -> None:
    if not drive_file_id:
        return
    try:
        service = _get_drive_service()
        service.files().delete(fileId=drive_file_id).execute()
    except HttpError as e:
        print(f"⚠️ Không thể xóa file trên Google Drive (id={drive_file_id}): {e}")

#! ==========================================
#! SCHEMAS PYDANTIC
#! ==========================================

class ChatRequest(BaseModel):
    token: str
    message: str

class QuizRequest(BaseModel):
    token: str
    topic: str
    num_questions: int = 5
    level: str = "THPT (B1 - B2)"

class HomeIntroUpdateSchema(BaseModel):
    title: str
    subtitle: str
    overview: str

class LessonUpdateSchema(BaseModel):
    title: str
    level: str
    summary: str
    keywords: List[str]
    content: str

class QuizScoreSaveSchema(BaseModel):
    token: str
    topic: str
    correct_answers: int
    total_questions: int
    percentage: float

class QuizHistoryResponseSchema(BaseModel):
    id: int
    topic: str
    correct_answers: int
    total_questions: int
    percentage: float
    created_at: datetime

    class Config:
        from_attributes = True

class SmartSearchRequest(BaseModel):
    query: str

class FlashcardGenerateRequest(BaseModel):
    topic: str
    count: int = 10

class FlashcardResponseSchema(BaseModel):
    id: int
    topic: str
    word: str
    phonetic: Optional[str] = None
    part_of_speech: Optional[str] = None
    meaning: Optional[str] = None
    example_en: Optional[str] = None
    example_vi: Optional[str] = None
    image_url: Optional[str] = None

    class Config:
        from_attributes = True

class FlashcardProgressRequest(BaseModel):
    token: str
    flashcard_id: int
    status: str


class DriveUploadSessionRequest(BaseModel):
    filename: str
    mime_type: str
    file_size: int


class SkillTestResultSchema(BaseModel):
    test_group: str  # "placement" | "assessment"
    skill: str       # "listening" | "language-reading" | "writing" | "speaking"
    score_10: float
    lesson_id: Optional[int] = None
    lesson_title: Optional[str] = ""


class SkillTestResetSchema(BaseModel):
    test_group: str  # "placement" | "assessment"


REQUIRED_FOUR_SKILLS = ["listening", "language-reading", "writing", "speaking"]


def _get_user_id_from_auth_header(request: Request) -> int:
    auth_header = request.headers.get("Authorization", "")
    token = auth_header.replace("Bearer ", "").strip()
    if not token:
        raise HTTPException(status_code=401, detail="Vui lòng đăng nhập.")
    try:
        decoded = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
        user_id = decoded.get("user_id")
        if not user_id:
            raise jwt.PyJWTError()
        return int(user_id)
    except jwt.PyJWTError:
        raise HTTPException(status_code=401, detail="Token không hợp lệ hoặc đã hết hạn.")


def _classify_four_skills_score(avg_10: float, test_group: str) -> str:
    if test_group == "placement":
        if avg_10 < 5.0:
            return "Mất gốc / Elementary — Cần củng cố từ vựng & ngữ pháp nền tảng."
        elif avg_10 < 7.0:
            return "Trung bình khá / Pre-Intermediate — Nắm được kiến thức cơ bản, cần luyện thêm kỹ năng đọc & nghe."
        elif avg_10 < 8.5:
            return "Khá / Intermediate — Nền tảng vững, sẵn sàng luyện đề nâng cao."
        else:
            return "Giỏi / Upper-Intermediate — Kỹ năng đồng đều, mục tiêu điểm 8.5+ THPTQG."
    else:
        if avg_10 < 5.0:
            return "Chưa đạt chuẩn đầu ra — Cần ôn tập lại các chuyên đề trọng tâm."
        elif avg_10 < 7.0:
            return "Đạt mức Trung bình khá — Hoàn thành mục tiêu cơ bản."
        elif avg_10 < 8.5:
            return "Đạt mức Khá — Nắm chắc kiến thức và vận dụng tốt 4 kỹ năng."
        else:
            return "Xuất sắc — Đạt chuẩn đầu ra chất lượng cao."


async def _generate_four_skills_ai_evaluation(
    test_group: str,
    scores_map: dict,
    avg_10: float,
    placement_avg: Optional[float] = None,
) -> str:
    l_score = scores_map.get("listening", {}).get("score_10", 0)
    r_score = scores_map.get("language-reading", {}).get("score_10", 0)
    w_score = scores_map.get("writing", {}).get("score_10", 0)
    s_score = scores_map.get("speaking", {}).get("score_10", 0)

    compare_note = ""
    if test_group == "assessment" and placement_avg is not None:
        delta = round(avg_10 - placement_avg, 2)
        compare_note = f"- Điểm tổng hợp Đầu vào trước đó: {placement_avg}/10 (Chênh lệch: {delta:+.2f} điểm).\n"

    prompt = (
        f"Bạn là giáo viên tiếng Anh THPT chuyên nghiệp trên nền tảng MOES. Hãy nhận xét kết quả bài thi "
        f"{'Đánh giá Đầu vào (Placement Test)' if test_group == 'placement' else 'Đánh giá Đầu ra (Assessment Test)'} của học sinh:\n"
        f"- Listening: {l_score}/10\n"
        f"- Language & Reading: {r_score}/10\n"
        f"- Writing: {w_score}/10\n"
        f"- Speaking: {s_score}/10\n"
        f"- Điểm trung bình 4 kỹ năng: {avg_10}/10\n"
        f"{compare_note}\n"
        f"Viết nhận xét ngắn gọn bằng tiếng Việt (khoảng 3-4 câu, trình bày mạch lạc bằng gạch đầu dòng ngắn):\n"
        f"1. Điểm mạnh nổi bật & kỹ năng cần cải thiện nhất.\n"
        f"2. {'Lộ trình ưu tiên ôn tập 4 kỹ năng phù hợp mức điểm hiện tại.' if test_group == 'placement' else 'Đánh giá mức độ tiến bộ và mục tiêu luyện đề THPTQG tiếp theo.'}"
    )

    payload_body = {
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "generationConfig": {"thinkingConfig": {"thinkingBudget": 0}},
    }
    try:
        return await call_gemini_api(payload_body, timeout=20.0)
    except Exception:
        return _classify_four_skills_score(avg_10, test_group)


def _build_four_skills_report(raw_store: dict) -> dict:
    report = {}
    for group in ("placement", "assessment"):
        group_data = raw_store.get(group, {}) if isinstance(raw_store, dict) else {}
        completed_scores = [
            float(group_data[s]["score_10"])
            for s in REQUIRED_FOUR_SKILLS
            if s in group_data and group_data[s].get("score_10") is not None
        ]
        all_done = len(completed_scores) == 4
        avg_10 = round(sum(completed_scores) / 4, 2) if all_done else None
        report[group] = {
            "skills": group_data,
            "completed_count": len(completed_scores),
            "total_skills": 4,
            "all_completed": all_done,
            "average_10": avg_10,
            "classification": _classify_four_skills_score(avg_10, group) if all_done else "",
            "ai_evaluation": raw_store.get(f"{group}_ai_eval", "") if all_done else "",
        }

    if report["placement"]["all_completed"] and report["assessment"]["all_completed"]:
        diff = round(report["assessment"]["average_10"] - report["placement"]["average_10"], 2)
        report["assessment"]["progress_delta"] = diff
    return report

@app.get("/api/tests/skill-summary")
def get_four_skills_summary(request: Request, db: Session = Depends(get_db)):
    user_id = _get_user_id_from_auth_header(request)
    setting = db.query(SiteSetting).filter(SiteSetting.key == f"user_4skill_{user_id}").first()
    raw_store = json.loads(setting.value) if setting else {}
    return _build_four_skills_report(raw_store)


@app.post("/api/tests/skill-result")
async def save_four_skills_result(payload: SkillTestResultSchema, request: Request, db: Session = Depends(get_db)):
    user_id = _get_user_id_from_auth_header(request)
    group = payload.test_group.strip().lower()
    skill = payload.skill.strip().lower()
    if group not in ("placement", "assessment") or skill not in REQUIRED_FOUR_SKILLS:
        raise HTTPException(status_code=400, detail="Nhóm bài thi hoặc kỹ năng không hợp lệ.")

    key = f"user_4skill_{user_id}"
    setting = db.query(SiteSetting).filter(SiteSetting.key == key).first()
    raw_store = json.loads(setting.value) if setting else {}
    raw_store.setdefault(group, {})
    raw_store[group][skill] = {
        "score_10": round(max(0.0, min(10.0, float(payload.score_10))), 2),
        "lesson_id": payload.lesson_id,
        "lesson_title": payload.lesson_title or "",
        "updated_at": datetime.now().isoformat(),
    }

    # Khi hoàn thành đủ cả 4 kỹ năng -> gọi AI sinh nhận xét tổng hợp
    completed_scores = [
        float(raw_store[group][s]["score_10"])
        for s in REQUIRED_FOUR_SKILLS
        if s in raw_store[group] and raw_store[group][s].get("score_10") is not None
    ]
    if len(completed_scores) == 4:
        avg_10 = round(sum(completed_scores) / 4, 2)
        placement_scores = [
            float(raw_store.get("placement", {}).get(s, {}).get("score_10"))
            for s in REQUIRED_FOUR_SKILLS
            if raw_store.get("placement", {}).get(s, {}).get("score_10") is not None
        ]
        placement_avg = round(sum(placement_scores) / 4, 2) if len(placement_scores) == 4 else None
        raw_store[f"{group}_ai_eval"] = await _generate_four_skills_ai_evaluation(
            group, raw_store[group], avg_10, placement_avg
        )

    if setting:
        setting.value = json.dumps(raw_store, ensure_ascii=False)
    else:
        db.add(SiteSetting(key=key, value=json.dumps(raw_store, ensure_ascii=False)))
    db.commit()
    return _build_four_skills_report(raw_store)

@app.post("/api/tests/skill-reset")
def reset_four_skills_group(payload: SkillTestResetSchema, request: Request, db: Session = Depends(get_db)):
    user_id = _get_user_id_from_auth_header(request)
    group = payload.test_group.strip().lower()
    if group not in ("placement", "assessment"):
        raise HTTPException(status_code=400, detail="Nhóm bài thi không hợp lệ.")

    key = f"user_4skill_{user_id}"
    setting = db.query(SiteSetting).filter(SiteSetting.key == key).first()
    raw_store = json.loads(setting.value) if setting else {}
    raw_store[group] = {}
    raw_store.pop(f"{group}_ai_eval", None)
    if setting:
        setting.value = json.dumps(raw_store, ensure_ascii=False)
        db.commit()
    return _build_four_skills_report(raw_store)

#! ==========================================
#! CHUỖI HỌC TẬP (STREAK)
#! ==========================================

def update_user_streak(db: Session, user_id: int) -> Optional[dict]:
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        return None

    today = date.today()
    milestone_hit = None

    if user.last_active_date != today:
        if user.last_active_date == today - timedelta(days=1):
            user.current_streak = (user.current_streak or 0) + 1
        else:
            user.current_streak = 1

        user.last_active_date = today
        user.longest_streak = max(user.longest_streak or 0, user.current_streak)

        if user.current_streak in STREAK_MILESTONES:
            milestone_hit = user.current_streak

        db.commit()
        db.refresh(user)

    return {
        "current_streak": user.current_streak or 0,
        "longest_streak": user.longest_streak or 0,
        "last_active_date": user.last_active_date.isoformat() if user.last_active_date else None,
        "milestone_hit": milestone_hit,
    }

@app.get("/api/streak")
def get_streak(credentials: HTTPAuthorizationCredentials = Depends(security), db: Session = Depends(get_db)):
    token = credentials.credentials
    try:
        decoded_token = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
        user_id = decoded_token.get("user_id")
        if not user_id:
            raise HTTPException(status_code=401, detail="Xác thực không hợp lệ.")
    except jwt.PyJWTError:
        raise HTTPException(status_code=401, detail="Token không hợp lệ hoặc đã hết hạn.")

    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="Không tìm thấy tài khoản.")

    return {
        "current_streak": user.current_streak or 0,
        "longest_streak": user.longest_streak or 0,
        "last_active_date": user.last_active_date.isoformat() if user.last_active_date else None,
    }

#! ==========================================
#! ROUTE GIAO DIỆN FRONTEND
#! ==========================================

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
FRONTEND_DIR = os.path.normpath(os.path.join(BASE_DIR, "../frontend"))

if os.path.exists(FRONTEND_DIR):
    app.mount("/static", StaticFiles(directory=FRONTEND_DIR), name="static")

@app.get("/")
def read_index():
    index_path = os.path.join(FRONTEND_DIR, 'index.html')
    if os.path.exists(index_path):
        return FileResponse(index_path)
    return {"message": "D’orLingo API System Online"}

#! ==========================================
#! AUTHENTICATION ENDPOINTS
#! ==========================================

@app.get("/api/auth/url")
def get_login_url(response: Response):
    verifier = secrets.token_urlsafe(64)
    response.set_cookie(key="code_verifier", value=verifier, httponly=True, max_age=300, samesite="lax")
    
    sha256_hash = hashlib.sha256(verifier.encode('utf-8')).digest()
    challenge = base64.urlsafe_b64encode(sha256_hash).decode('utf-8').replace('=', '')
    
    scopes = "email profile openid"
    redirect_uri = f"{BASE_URL}/api/auth/callback"
    
    login_url = (
        f"https://accounts.google.com/o/oauth2/v2/auth?"
        f"client_id={CLIENT_ID}&"
        f"redirect_uri={redirect_uri}&"
        f"response_type=code&"
        f"scope={scopes}&"
        f"access_type=offline&"
        f"code_challenge={challenge}&"
        f"code_challenge_method=S256&"
        f"prompt=consent"
    )
    return {"login_url": login_url}

@app.get("/api/auth/callback")
def auth_callback(request: Request, db: Session = Depends(get_db)):
    code = request.query_params.get("code")
    error = request.query_params.get("error")

    if error:
        raise HTTPException(status_code=400, detail=f"Google Auth Error: {error}")
    if not code:
        raise HTTPException(status_code=400, detail="Missing authorization code.")

    try:
        saved_verifier = request.cookies.get("code_verifier")
        if not saved_verifier:
            raise HTTPException(status_code=400, detail="Mã xác thực PKCE đã hết hạn. Vui lòng thử lại.")

        token_uri = "https://oauth2.googleapis.com/token"
        payload = {
            "code": code,
            "client_id": CLIENT_ID,
            "client_secret": CLIENT_SECRET,
            "redirect_uri": f"{BASE_URL}/api/auth/callback",
            "grant_type": "authorization_code",
            "code_verifier": saved_verifier
        }

        token_response = requests.post(token_uri, data=payload, timeout=15)
        token_data = token_response.json()

        if "error" in token_data:
            raise HTTPException(status_code=400, detail=token_data.get('error_description', 'Xác thực token thất bại.'))

        access_token = token_data.get("access_token")
        if not access_token:
            raise HTTPException(status_code=400, detail="Không nhận được access_token từ Google.")

        userinfo_response = requests.get(USERINFO_URL, headers={"Authorization": f"Bearer {access_token}"}, timeout=15)
        user_info = userinfo_response.json()
        email = user_info.get("email")

        if not email:
            raise HTTPException(status_code=500, detail="Không lấy được email từ Google.")

        db_user = db.query(User).filter(User.email == email).first()
        if not db_user:
            db_user = User(
                email=email,
                name=user_info.get("name"),
                picture=user_info.get("picture"),
                role="admin" if email in ADMIN_EMAILS else "user"
            )
            db.add(db_user)
            db.commit()
            db.refresh(db_user)
        else:
            changed = False
            if user_info.get("name") and db_user.name != user_info.get("name"):
                db_user.name = user_info.get("name")
                changed = True
            if user_info.get("picture") and db_user.picture != user_info.get("picture"):
                db_user.picture = user_info.get("picture")
                changed = True
            if email in ADMIN_EMAILS and db_user.role != "admin":
                db_user.role = "admin"
                changed = True
            if changed:
                db.commit()
                db.refresh(db_user)

        expire = datetime.now(timezone.utc) + timedelta(hours=24)
        token_payload = {"user_id": db_user.id, "email": db_user.email, "exp": expire}
        system_token = jwt.encode(token_payload, JWT_SECRET, algorithm=JWT_ALGORITHM)

        effective_role = "admin" if db_user.email in ADMIN_EMAILS else db_user.role
        user_data = {
            "id": db_user.id,
            "email": db_user.email,
            "name": db_user.name,
            "picture": db_user.picture,
            "role": effective_role
        }
        encoded_user_info = urllib.parse.quote(json.dumps(user_data, ensure_ascii=False))

        is_https = BASE_URL.startswith("https://")
        response = RedirectResponse(url=BASE_URL, status_code=303)
        response.delete_cookie(key="code_verifier", path="/")
        response.set_cookie(
            key="access_token", value=system_token, path="/",
            httponly=False, samesite="lax", secure=is_https, max_age=86400
        )
        response.set_cookie(
            key="user_info", value=encoded_user_info, path="/",
            httponly=False, samesite="lax", secure=is_https, max_age=86400
        )
        return response

    except HTTPException as http_e:
        raise http_e
    except Exception as e:
        print("❌ Lỗi OAuth Callback:", str(e))
        raise HTTPException(status_code=500, detail=f"Xử lý đăng nhập thất bại: {str(e)}")

# !==========================================
# !AI & SEARCH ENDPOINTS
# !==========================================
GEMINI_MODELS_FALLBACK = [
    "gemini-2.5-flash-lite",
    "gemini-2.5-flash",
]

def _extract_clean_json(raw_text: str):
    """Loại bỏ markdown ```json ... ``` và trích xuất JSON object/array an toàn."""
    if not raw_text or not isinstance(raw_text, str):
        raise ValueError("Phản hồi AI trống.")
    cleaned = re.sub(r"^```(?:json|JSON)?\s*", "", raw_text.strip())
    cleaned = re.sub(r"\s*```$", "", cleaned).strip()
    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        pass

    start_dict, start_list = cleaned.find("{"), cleaned.find("[")
    if start_dict == -1 and start_list == -1:
        raise ValueError("Không tìm thấy JSON hợp lệ trong phản hồi AI.")

    if start_dict != -1 and (start_list == -1 or start_dict < start_list):
        end_idx = cleaned.rfind("}")
        if end_idx > start_dict:
            return json.loads(cleaned[start_dict:end_idx + 1])
    else:
        end_idx = cleaned.rfind("]")
        if end_idx > start_list:
            return json.loads(cleaned[start_list:end_idx + 1])
    raise ValueError("Chuỗi JSON từ AI bị cắt cụt hoặc sai cú pháp.")

async def call_gemini_api(
    payload_body: dict,
    timeout: float = 25.0,
    models: Optional[List[str]] = None
) -> str:
    if not GEMINI_API_KEY:
        raise HTTPException(status_code=503, detail="Chưa cấu hình GEMINI_API_KEY trên máy chủ.")

    last_error = "Gemini API không phản hồi."
    async with httpx.AsyncClient() as client:
        for model_name in (models or GEMINI_MODELS_FALLBACK):
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent?key={GEMINI_API_KEY}"
            for attempt in range(2):
                try:
                    res = await client.post(url, json=payload_body, timeout=timeout)
                    if res.status_code == 200:
                        data = res.json()
                        candidates = data.get("candidates") or []
                        if candidates:
                            parts = (candidates[0].get("content") or {}).get("parts") or []
                            texts = [p.get("text", "") for p in parts if p.get("text")]
                            if texts:
                                return "\n".join(texts).strip()
                        last_error = "AI trả về nội dung rỗng hoặc bị chặn bộ lọc."
                        break

                    err_msg = ""
                    try:
                        err_msg = res.json().get("error", {}).get("message", "")
                    except Exception:
                        pass
                    last_error = err_msg or f"HTTP {res.status_code}"

                    if res.status_code in (429, 500, 502, 503, 504):
                        await asyncio.sleep(0.7 * (attempt + 1))
                        continue
                    break
                except httpx.TimeoutException:
                    last_error = "Quá thời gian chờ phản hồi AI (Timeout)."
                    await asyncio.sleep(0.5)
                except Exception as req_err:
                    last_error = str(req_err)
                    await asyncio.sleep(0.4)

    raise HTTPException(status_code=503, detail=f"AI tạm quá tải ({last_error})")

@app.post("/api/ai/smart-search")
async def ai_smart_search(payload: SmartSearchRequest, db: Session = Depends(get_db)):
    search_query = payload.query.strip()
    if not search_query:
        return {"type": "empty", "data": []}

    try:
        lessons = db.query(Lesson).all()
        lessons_pool = [{"id": l.id, "title": l.title, "summary": l.summary} for l in lessons]

        prompt = f"""
        Bạn là trợ lý học tiếng Anh. Phân tích cụm từ: "{search_query}"
        Bước 1: Phân loại từ khóa này thuộc về VOCABULARY (Từ vựng) hay GRAMMAR (Ngữ pháp - khớp với bài học: {json.dumps(lessons_pool, ensure_ascii=False)}).

        Bước 2: CHỈ trả về 1 object JSON duy nhất, không kèm bất kỳ lời giải thích hay markdown nào.
        - Nếu là GRAMMAR, trả về định dạng: {{"type": "grammar", "matched_ids": [danh sách id liên quan]}}
        - Nếu là VOCABULARY, yêu cầu tìm kiếm từ nguồn chính thống (Oxford/Cambridge), trả về định dạng: {{"type": "vocabulary", "word": "{search_query}", "phonetic": "/phiên âm IPA chuẩn/", "pos": "Từ loại", "meaning": "Nghĩa tiếng Việt", "synonyms": ["từ1", "từ2"], "example": "Câu ví dụ - Dịch"}}
        """

        payload_body = {
            "contents": [{"role": "user", "parts": [{"text": prompt}]}],
            "generationConfig": {"response_mime_type": "application/json"}
        }

        ai_text = await call_gemini_api(payload_body, timeout=20.0)
        
        #! BỘ LỌC JSON NÂNG CAO: Tự động tìm và cắt đúng chuỗi JSON, bỏ qua text thừa
        start_dict = ai_text.find('{')
        start_list = ai_text.find('[')
        
        if start_dict != -1 and start_list != -1:
            start_idx = min(start_dict, start_list)

        else:
            start_idx = max(start_dict, start_list)
            
        if start_idx == start_dict and start_dict != -1:
            end_idx = ai_text.rfind('}')

        elif start_idx == start_list and start_list != -1:
            end_idx = ai_text.rfind(']')

        else:
            end_idx = -1

        if start_idx != -1 and end_idx != -1:
            clean_json_str = ai_text[start_idx:end_idx+1]

            result_json = json.loads(clean_json_str)

        else:
            #! Nếu AI không trả về JSON, tạo một response lỗi mặc định để không sập server
            result_json = {"type": "error", "message": "Dữ liệu AI trả về không hợp lệ."}

        #! Xử lý trường hợp AI tự động bọc kết quả trong một List/Array
        if isinstance(result_json, list):
            result_json = result_json[0] if len(result_json) > 0 else {}

        if result_json.get("type") == "grammar":
            matched_ids = result_json.get("matched_ids", [])
            grammar_lessons = db.query(Lesson).filter(Lesson.id.in_(matched_ids)).all()
            lesson_map = {l.id: l for l in grammar_lessons}
            sorted_lessons = [lesson_map[l_id] for l_id in matched_ids if l_id in lesson_map]
            return {"type": "grammar", "data": sorted_lessons}

        elif result_json.get("type") == "vocabulary":
            return {"type": "vocabulary", "data": result_json}

        return {"type": "empty", "data": []}
    except Exception as e:
        print(f"❌ Lỗi Smart Search: {str(e)}")
        return {"type": "error", "message": "Có lỗi xảy ra khi xử lý tìm kiếm."}



@app.post("/api/ai/chat")
async def ai_chat_assistant(payload: ChatRequest, db: Session = Depends(get_db)):
    token = payload.token.replace("Bearer ", "").strip()
    user_message = payload.message.strip()

    if not user_message:
        raise HTTPException(status_code=400, detail="Nội dung tin nhắn không được để trống.")

    try:
        decoded_token = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
        user_id = decoded_token.get("user_id")
        if not user_id:
            raise jwt.PyJWTError()
    except jwt.PyJWTError:
        raise HTTPException(status_code=401, detail="Token không hợp lệ hoặc đã hết hạn.")

    # Lấy 10 tin nhắn gần nhất để AI nhớ ngữ cảnh hội thoại
    recent_chats = (
        db.query(ChatHistory)
        .filter(ChatHistory.user_id == user_id)
        .order_by(ChatHistory.timestamp.desc())
        .limit(10)
        .all()
    )
    recent_chats.reverse()

    system_prompt = (
        "You are MOES AI, a smart English learning assistant.\n"
        "CRITICAL LANGUAGE RULE (HIGHEST PRIORITY):\n"
        "- Ignore the language used in previous chat history. Match ONLY the language of the user's LATEST message.\n"
        "- If the latest message is in English (even a short phrase or with typos like 'Present symble tense'), reply 100% in English.\n"
        "- If the latest message is in Vietnamese, reply in Vietnamese (keep English examples/terms).\n"
        "- Explain grammar, vocabulary, and writing corrections clearly with concrete examples."
    )

    contents = []
    for chat in recent_chats:
        contents.append({
            "role": "model" if chat.role == "ai" else "user",
            "parts": [{"text": chat.message}],
        })

    # Ép AI xét ngôn ngữ của riêng tin nhắn cuối, không bị history kéo theo
    guided_prompt = f"{user_message}\n\n[System note: Reply strictly in the same language as the message above.]"
    contents.append({"role": "user", "parts": [{"text": guided_prompt}]})

    
    payload_body = {
        "system_instruction": {
            "parts": [{"text": system_prompt}]
        },
        "contents": contents,
    }

    try:
        ai_reply = await call_gemini_api(payload_body, timeout=30.0)

        db.add(ChatHistory(user_id=user_id, role="user", message=user_message))
        db.add(ChatHistory(user_id=user_id, role="ai", message=ai_reply))
        db.commit()

        streak_update = update_user_streak(db, user_id)
        return {"response": ai_reply, "streak": streak_update}

    except HTTPException as http_e:
        raise http_e
    except Exception as e:
        print("❌ Lỗi AI Chat:", str(e))
        raise HTTPException(status_code=500, detail="Không thể kết nối với trợ lý AI.")
#! ==========================================
#! LOGIN
#! ==========================================

@app.post("/api/ai/quiz")
async def generate_quiz_by_ai(payload_data: QuizRequest, db: Session = Depends(get_db)):
    token = payload_data.token.replace("Bearer ", "").strip()
    topic = payload_data.topic.strip()
    num_questions = max(3, min(payload_data.num_questions, 20))
    level = payload_data.level or "THPT (B1 - B2)"

    try:
        jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
    except jwt.PyJWTError:
        raise HTTPException(status_code=401, detail="Token không hợp lệ hoặc đã hết hạn.")

    quiz_prompt = (
        f"Tạo bộ câu hỏi trắc nghiệm tiếng Anh trình độ {level} gồm {num_questions} câu về chủ đề: '{topic}'.\n"
        f"Trả về JSON Array sạch, mỗi phần tử gồm: 'question' (câu hỏi), 'options' (mảng 4 đáp án dạng 'A. ...', 'B. ...', 'C. ...', 'D. ...'), "
        f"'correct_answer' (khớp chính xác 100% với 1 phần tử trong options), 'explanation' (giải thích ngắn gọn bằng tiếng Việt)."
    )

    payload = {
        "contents": [{"role": "user", "parts": [{"text": quiz_prompt}]}],
        "generationConfig": {"response_mime_type": "application/json"}
    }

    try:
        raw_json_text = await call_gemini_api(payload, timeout=35.0)
        quiz_list = _extract_clean_json(raw_json_text)
        if not isinstance(quiz_list, list):
            raise ValueError("Danh sách câu hỏi không đúng định dạng mảng.")
        return {
            "topic": topic,
            "total_questions": len(quiz_list),
            "quiz": quiz_list,
            "questions": quiz_list,
        }
    except HTTPException as http_e:
        raise http_e
    except Exception as e:
        print("❌ Lỗi Quiz AI:", str(e))
        raise HTTPException(status_code=500, detail="Tạo đề thi thất bại. Vui lòng thử lại.")

@app.post("/api/ai/quiz/score")
async def save_quiz_score(payload: QuizScoreSaveSchema, db: Session = Depends(get_db)):
    token = payload.token.replace("Bearer ", "").strip()
    try:
        decoded_token = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
        user_id = decoded_token.get("user_id")
        if not user_id:
            raise jwt.PyJWTError()
    except jwt.PyJWTError:
        raise HTTPException(status_code=401, detail="Token không hợp lệ hoặc đã hết hạn.")
    
    try:
        new_history = QuizHistory(
            user_id=user_id,
            topic=payload.topic,
            correct_answers=payload.correct_answers,
            total_questions=payload.total_questions,
            percentage=payload.percentage
        )
        db.add(new_history)
        db.commit()
        db.refresh(new_history)

        streak_update = update_user_streak(db, user_id)

        return {"message": "Lưu điểm thành công!", "data_id": new_history.id, "streak": streak_update}
    except Exception as e:
        print("❌ Lỗi lưu điểm:", str(e))
        raise HTTPException(status_code=500, detail="Không thể lưu lịch sử làm bài.")

@app.get("/api/ai/quiz/history", response_model=List[QuizHistoryResponseSchema])
async def get_quiz_history(credentials: HTTPAuthorizationCredentials = Depends(security), db: Session = Depends(get_db)):
    token = credentials.credentials
    try:
        decoded_token = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
        user_id = decoded_token.get("user_id")
        if not user_id:
            raise HTTPException(status_code=401, detail="Xác thực không hợp lệ.")
            
        return db.query(QuizHistory).filter(QuizHistory.user_id == user_id).order_by(QuizHistory.created_at.desc()).all()
    except jwt.PyJWTError:
        raise HTTPException(status_code=401, detail="Token không hợp lệ hoặc đã hết hạn.")



#! ==========================================
#! KIỂM TRA QUYỀN ADMIN & QUẢN LÝ NGƯỜI DÙNG
#! ==========================================

class RoleUpdateRequest(BaseModel):
    role: str  # "admin" | "student" | "user"

def get_admin_user(
    request: Request,
    token: Optional[str] = None,
    access_token: Optional[str] = Cookie(None),
    db: Session = Depends(get_db)
):
    actual_token = None
    auth_header = request.headers.get("Authorization")
    if auth_header and auth_header.startswith("Bearer "):
        actual_token = auth_header.split(" ")[1]
    if not actual_token:
        actual_token = token or access_token

    if not actual_token:
        raise HTTPException(status_code=401, detail="Phiên làm việc đã hết hạn.")

    actual_token = actual_token.replace("Bearer ", "").strip()

    try:
        decoded_token = jwt.decode(actual_token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
        email = decoded_token.get("email")
        user_id = decoded_token.get("user_id")
        
        db_user = db.query(User).filter(User.id == user_id).first()
        is_admin = (email in ADMIN_EMAILS) or (db_user and db_user.role == "admin")
        
        if not is_admin:
            raise HTTPException(status_code=403, detail="Tài khoản không có quyền Admin!")
            
        return user_id
    except jwt.PyJWTError:
        raise HTTPException(status_code=401, detail="Mã xác thực Admin không hợp lệ.")


#! ==========================================
# !FLASHCARD ENDPOINTS
# !==========================================

async def fetch_illustration_image(query: str) -> Optional[str]:
    if not PEXELS_API_KEY:
        return None
    try:
        async with httpx.AsyncClient() as client:
            res = await client.get(
                "https://api.pexels.com/v1/search",
                headers={"Authorization": PEXELS_API_KEY},
                params={"query": query, "per_page": 1, "orientation": "landscape"},
                timeout=10.0,
            )
        data = res.json()
        photos = data.get("photos", [])
        if photos:
            return photos[0]["src"]["medium"]
    except Exception as e:
        print(f"⚠️ Lỗi tải ảnh minh họa ({query}):", str(e))
    return None

@app.post("/api/ai/flashcards/generate")
async def generate_flashcards(payload: FlashcardGenerateRequest, db: Session = Depends(get_db)):
    topic = payload.topic.strip()
    count = max(1, min(payload.count, 20))

    if not topic:
        raise HTTPException(status_code=400, detail="Vui lòng nhập chủ đề từ vựng.")

    existing = db.query(Flashcard).filter(Flashcard.topic.ilike(topic)).all()
    if len(existing) >= count:
        return {"topic": topic, "total": len(existing), "cards": existing, "source": "cache"}

    prompt = f"""
    Bạn là chuyên gia biên soạn từ vựng tiếng Anh cho học sinh THPT Việt Nam.
    Hãy tạo {count} từ vựng tiếng Anh chủ đề: "{topic}".
    Với MỖI từ, trả về đầy đủ các trường sau:
    - "word": từ tiếng Anh
    - "phonetic": phiên âm quốc tế IPA, có dấu / / (ví dụ: /ˈæp.əl/)
    - "part_of_speech": từ loại viết tắt (n, v, adj, adv...)
    - "meaning": nghĩa tiếng Việt ngắn gọn
    - "example_en": 1 câu ví dụ tiếng Anh dùng từ đó
    - "example_vi": bản dịch tiếng Việt của câu ví dụ
    - "image_query": 1-2 từ khóa tiếng Anh đơn giản, cụ thể, dùng để tìm ảnh minh họa thực tế cho từ này (ví dụ từ "happy" -> "smiling person")

    Chỉ trả về JSON Array sạch, không markdown, không giải thích thêm.
    """


    payload_body = {
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "generationConfig": {"response_mime_type": "application/json"},
    }

    try:
        raw_text = await call_gemini_api(payload_body, timeout=30.0)
        word_list = json.loads(raw_text)
    except HTTPException as http_e:
        raise http_e
    except Exception as e:
        print("❌ Lỗi Flashcard AI:", str(e))
        raise HTTPException(status_code=500, detail="Tạo bộ flashcard thất bại. Vui lòng thử lại.")

    
    existing_words = {c.word.lower() for c in existing}
    created_cards = list(existing)

    for item in word_list:
        word = str(item.get("word", "")).strip()
        if not word or word.lower() in existing_words:
            continue
        existing_words.add(word.lower())

        image_query = item.get("image_query") or word
        image_url = await fetch_illustration_image(image_query)

        card = Flashcard(
            topic=topic,
            word=word,
            phonetic=item.get("phonetic"),
            part_of_speech=item.get("part_of_speech"),
            meaning=item.get("meaning"),
            example_en=item.get("example_en"),
            example_vi=item.get("example_vi"),
            image_url=image_url,
            image_query=image_query,
        )
        db.add(card)
        created_cards.append(card)

    db.commit()
    for c in created_cards:
        db.refresh(c)

    return {"topic": topic, "total": len(created_cards), "cards": created_cards, "source": "generated"}

@app.get("/api/flashcards/topics")
def get_flashcard_topics(db: Session = Depends(get_db)):
    topics = db.query(Flashcard.topic).distinct().all()
    result = []
    for (topic_name,) in topics:
        total = db.query(Flashcard).filter(Flashcard.topic == topic_name).count()
        result.append({"topic": topic_name, "total": total})
    return result

@app.get("/api/flashcards", response_model=List[FlashcardResponseSchema])
def get_flashcards(topic: Optional[str] = None, db: Session = Depends(get_db)):
    query = db.query(Flashcard)
    if topic:
        query = query.filter(Flashcard.topic.ilike(topic))
    return query.order_by(Flashcard.id.asc()).all()

@app.post("/api/flashcards/progress")
def save_flashcard_progress(payload: FlashcardProgressRequest, db: Session = Depends(get_db)):
    token = payload.token.replace("Bearer ", "").strip()
    try:
        decoded_token = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
        user_id = decoded_token.get("user_id")
        if not user_id:
            raise jwt.PyJWTError()
    except jwt.PyJWTError:
        raise HTTPException(status_code=401, detail="Token không hợp lệ hoặc đã hết hạn.")

    entry = db.query(FlashcardProgress).filter(
        FlashcardProgress.user_id == user_id,
        FlashcardProgress.flashcard_id == payload.flashcard_id,
    ).first()

    if entry:
        entry.status = payload.status
        entry.last_reviewed = datetime.now()
    else:
        entry = FlashcardProgress(user_id=user_id, flashcard_id=payload.flashcard_id, status=payload.status)
        db.add(entry)

    db.commit()
    streak_update = update_user_streak(db, user_id)

    return {"status": "ok", "streak": streak_update}

@app.get("/api/flashcards/progress")
def get_flashcard_progress(credentials: HTTPAuthorizationCredentials = Depends(security), db: Session = Depends(get_db)):
    token = credentials.credentials
    try:
        decoded_token = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
        user_id = decoded_token.get("user_id")
        if not user_id:
            raise HTTPException(status_code=401, detail="Xác thực không hợp lệ.")
    except jwt.PyJWTError:
        raise HTTPException(status_code=401, detail="Token không hợp lệ hoặc đã hết hạn.")

    entries = db.query(FlashcardProgress).filter(FlashcardProgress.user_id == user_id).all()
    return {e.flashcard_id: e.status for e in entries}


class AdminFlashcardSchema(BaseModel):
    topic: str
    word: str
    phonetic: Optional[str] = ""
    part_of_speech: Optional[str] = ""
    meaning: str
    example_en: Optional[str] = ""
    example_vi: Optional[str] = ""
    image_url: Optional[str] = ""

@app.post("/api/admin/flashcards", response_model=FlashcardResponseSchema)
async def admin_create_flashcard(
    payload: AdminFlashcardSchema,
    admin_id: int = Depends(get_admin_user),
    db: Session = Depends(get_db)
):
    topic = payload.topic.strip()
    word = payload.word.strip()
    meaning = payload.meaning.strip()

    if not topic or not word or not meaning:
        raise HTTPException(status_code=400, detail="Chủ đề, từ vựng và nghĩa tiếng Việt không được để trống.")

    image_url = (payload.image_url or "").strip()
    if not image_url:
        image_url = await fetch_illustration_image(word)

    new_card = Flashcard(
        topic=topic,
        word=word,
        phonetic=(payload.phonetic or "").strip(),
        part_of_speech=(payload.part_of_speech or "").strip(),
        meaning=meaning,
        example_en=(payload.example_en or "").strip(),
        example_vi=(payload.example_vi or "").strip(),
        image_url=image_url,
        image_query=word,
    )
    db.add(new_card)
    db.commit()
    db.refresh(new_card)
    return new_card

@app.put("/api/admin/flashcards/{card_id}", response_model=FlashcardResponseSchema)
async def admin_update_flashcard(
    card_id: int,
    payload: AdminFlashcardSchema,
    admin_id: int = Depends(get_admin_user),
    db: Session = Depends(get_db)
):
    card = db.query(Flashcard).filter(Flashcard.id == card_id).first()
    if not card:
        raise HTTPException(status_code=404, detail="Không tìm thấy thẻ flashcard.")

    card.topic = payload.topic.strip() or card.topic
    card.word = payload.word.strip() or card.word
    card.phonetic = (payload.phonetic or "").strip()
    card.part_of_speech = (payload.part_of_speech or "").strip()
    card.meaning = payload.meaning.strip() or card.meaning
    card.example_en = (payload.example_en or "").strip()
    card.example_vi = (payload.example_vi or "").strip()

    new_img = (payload.image_url or "").strip()
    if new_img:
        card.image_url = new_img

    db.commit()
    db.refresh(card)
    return card

@app.delete("/api/admin/flashcards/{card_id}")
def admin_delete_flashcard(
    card_id: int,
    admin_id: int = Depends(get_admin_user),
    db: Session = Depends(get_db)
):
    card = db.query(Flashcard).filter(Flashcard.id == card_id).first()
    if not card:
        raise HTTPException(status_code=404, detail="Không tìm thấy thẻ flashcard.")

    db.delete(card)
    db.commit()
    return {"status": "ok", "message": f"Đã xóa từ '{card.word}'."}


@app.delete("/api/admin/flashcard-topics")
def delete_flashcard_topic(
    topic: str,
    _admin_id: int = Depends(get_admin_user),
    db: Session = Depends(get_db)
):
    clean_topic = topic.strip()
    if not clean_topic:
        raise HTTPException(status_code=400, detail="Thiếu tên chủ đề cần xóa.")

    cards = db.query(Flashcard).filter(Flashcard.topic == clean_topic).all()
    if not cards:
        raise HTTPException(status_code=404, detail="Không tìm thấy chủ đề flashcard này.")

    deleted_count = len(cards)
    for card in cards:
        db.delete(card)

    db.commit()
    return {"status": "ok", "message": f"Đã xóa bộ thẻ '{clean_topic}' ({deleted_count} thẻ)."}


#! ==========================================
#! SPEAKING AI EVALUATION & ADMIN AUDIO UPLOAD
#! ==========================================

@app.post("/api/ai/speaking/evaluate")
async def evaluate_speaking_audio(
    audio: Optional[UploadFile] = File(None),
    recognized_text: str = Form(""),
    prompt_text: str = Form(...),
    mode: str = Form("qa"),
    sample_answer: str = Form(""),
    token: str = Form(...)
):
    clean_token = token.replace("Bearer ", "").strip()
    try:
        jwt.decode(clean_token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
    except jwt.PyJWTError:
        raise HTTPException(status_code=401, detail="Vui lòng đăng nhập để sử dụng chấm điểm Speaking AI.")

    MAX_SPEAKING_MP3_BYTES = 10 * 1024 * 1024  # 10MB
    audio_bytes = b""
    mime_type = "audio/webm"

    if audio and audio.filename:
        ext = os.path.splitext(audio.filename)[1].lower()
        ctype = (audio.content_type or "").split(";")[0].strip().lower()
        if ext not in (".mp3", ".wav", ".m4a", ".ogg", ".webm") and not ctype.startswith("audio/"):
            raise HTTPException(status_code=400, detail="Chỉ hỗ trợ nộp file âm thanh MP3/WAV/M4A.")
        audio_bytes = await audio.read()
        if len(audio_bytes) > MAX_SPEAKING_MP3_BYTES:
            raise HTTPException(status_code=400, detail="File âm thanh nộp bài vượt quá 10MB.")
        mime_type = "audio/mpeg" if (ext == ".mp3" or ctype in ("audio/mpeg", "audio/mp3")) else (ctype or "audio/webm")

    clean_rec_text = recognized_text.strip()
    if len(audio_bytes) < 500 and not clean_rec_text:
        raise HTTPException(status_code=400, detail="File âm thanh quá ngắn hoặc chưa có nội dung bài nói.")

    eval_instruction = f"""
    Bạn là giám khảo chấm thi Speaking tiếng Anh (chuẩn THPT Quốc gia & IELTS) cho học sinh Việt Nam.
    - Chế độ bài thi: {"Đọc thành tiếng (Read Aloud)" if mode == "read_aloud" else "Trả lời câu hỏi / Trình bày (Q&A)"}
    - Đề bài / Văn bản gốc: "{prompt_text}"
    - Bài mẫu tham khảo: "{sample_answer}"
    - Văn bản nhận diện bổ sung (nếu có): "{clean_rec_text}"

    Quy tắc chấm điểm (Thang 10):
    1. Nghe kỹ toàn bộ file âm thanh học sinh nộp lên. Nếu file im lặng, chỉ có tiếng ồn hoặc không nói tiếng Anh liên quan đề bài, chấm "score": 0.0.
    2. Chép lại chính xác lời nói của học sinh vào "transcript".
    3. Đánh giá chi tiết phát âm (từ sai, âm cuối), ngữ điệu, độ trôi chảy, ngữ pháp, từ vựng và mức độ trả lời đủ ý của đề bài vào "pronunciation_feedback".
    4. Trả về DUY NHẤT 1 object JSON sạch:
    {{
        "transcript": "Nội dung tiếng Anh học sinh đã nói",
        "score": 8.0,
        "pronunciation_feedback": "Nhận xét chi tiết bằng tiếng Việt",
        "improved_answer": "Gợi ý câu trả lời tự nhiên, chuẩn xác hơn bằng tiếng Anh"
    }}
    """

    parts = [{"text": eval_instruction}]
    if len(audio_bytes) >= 500:
        b64_audio = base64.b64encode(audio_bytes).decode("utf-8")
        parts.append({"inlineData": {"mimeType": mime_type, "data": b64_audio}})

    payload_body = {
        "contents": [{"role": "user", "parts": parts}],
        "generationConfig": {"response_mime_type": "application/json"}
    }

    try:
        raw_res = await call_gemini_api(
            payload_body,
            timeout=45.0,
            models=["gemini-2.5-flash", "gemini-2.5-flash-lite"],
        )
        parsed = _extract_clean_json(raw_res)
        if not isinstance(parsed, dict):
            raise ValueError("JSON không hợp lệ từ AI")
        feedback_text = parsed.get("pronunciation_feedback") or parsed.get("feedback") or ""
        parsed["pronunciation_feedback"] = feedback_text
        parsed["feedback"] = feedback_text
        return parsed
    except HTTPException as http_e:
        raise http_e
    except Exception as e:
        print("❌ Lỗi chấm Speaking AI:", str(e))
        raise HTTPException(status_code=500, detail="Không thể phân tích file âm thanh lúc này. Vui lòng thử lại.")


#! ==========================================
#! CẤU HÌNH TRANG CHỦ (ADMIN CHỈNH SỬA)
#! ==========================================

DEFAULT_HOME_INTRO = {
    "title": "Chào mừng đến với MOES — Nền tảng học Tiếng Anh thông minh cùng AI",
    "subtitle": "Lộ trình cá nhân hóa, luyện đề chuẩn cấu trúc, học từ vựng qua Flashcard trực quan và trợ lý AI giải đáp 24/7.",
    "overview": (
        "MOES (My Online English Study) được xây dựng giúp học sinh hệ thống hóa toàn bộ kiến thức Ngữ pháp, "
        "mở rộng vốn Từ vựng theo chủ đề và rèn luyện kỹ năng làm bài thi qua hệ thống đề tự động chấm điểm. "
        "Mọi tiến độ học tập và chuỗi ngày kiên trì (Streak) đều được lưu lại để đồng hành cùng bạn mỗi ngày."
    )
}


AUDIO_STREAM_CACHE: dict[str, tuple[bytes, str]] = {}
AUDIO_CACHE_LOCK = threading.Lock()
MAX_STREAM_CHUNK_BYTES = 2 * 1024 * 1024

def _iter_bytes(data: bytes, chunk_size: int = 524288):
    for i in range(0, len(data), chunk_size):
        yield data[i:i + chunk_size]

@app.get("/api/audio/{drive_file_id}")
def stream_drive_audio(drive_file_id: str, request: Request):
    try:
        with AUDIO_CACHE_LOCK:
            cached = AUDIO_STREAM_CACHE.get(drive_file_id)
        if cached:
            audio_bytes, mime_type = cached
        else:
            service = _get_drive_service()
            meta = service.files().get(fileId=drive_file_id, fields="mimeType, name").execute()
            name = (meta.get("name") or "").lower()
            mime_type = meta.get("mimeType") or "audio/mpeg"
            if name.endswith(".mp3"):
                mime_type = "audio/mpeg"
            elif name.endswith(".wav"):
                mime_type = "audio/wav"
            elif name.endswith(".m4a"):
                mime_type = "audio/mp4"
            elif name.endswith(".ogg"):
                mime_type = "audio/ogg"

            audio_bytes = service.files().get_media(fileId=drive_file_id).execute()
            with AUDIO_CACHE_LOCK:
                if len(AUDIO_STREAM_CACHE) > 30:
                    AUDIO_STREAM_CACHE.pop(next(iter(AUDIO_STREAM_CACHE)))
                AUDIO_STREAM_CACHE[drive_file_id] = (audio_bytes, mime_type)

        total_size = len(audio_bytes)
        range_header = request.headers.get("range")

        if range_header:
            range_val = range_header.replace("bytes=", "").strip()
            parts = range_val.split("-")
            start = int(parts[0]) if parts[0] else 0
            req_end = int(parts[1]) if len(parts) > 1 and parts[1] else total_size - 1
            end = min(req_end, start + MAX_STREAM_CHUNK_BYTES - 1, total_size - 1)
            chunk = audio_bytes[start:end + 1]

            return StreamingResponse(
                _iter_bytes(chunk),
                status_code=206,
                media_type=mime_type,
                headers={
                    "Content-Range": f"bytes {start}-{end}/{total_size}",
                    "Accept-Ranges": "bytes",
                    "Content-Length": str(len(chunk)),
                    "Cache-Control": "public, max-age=86400",
                },
            )

        return StreamingResponse(
            _iter_bytes(audio_bytes),
            status_code=200,
            media_type=mime_type,
            headers={
                "Accept-Ranges": "bytes",
                "Content-Length": str(total_size),
                "Cache-Control": "public, max-age=86400",
            },
        )
    except Exception as e:
        print(f"❌ Lỗi stream audio Drive ({drive_file_id}): {e}")
        raise HTTPException(status_code=404, detail="Không thể tải luồng âm thanh từ Drive.")


@app.post("/api/admin/upload-audio")
async def admin_upload_listening_audio(
    file: UploadFile = File(...),
    _admin_id: int = Depends(get_admin_user)
):
    if not file or not file.filename:
        raise HTTPException(status_code=400, detail="Chưa chọn file âm thanh.")
    file_bytes = await file.read()
    validate_upload(file.filename, file.content_type, len(file_bytes))
    res = upload_file_to_drive(file_bytes, file.filename, file.content_type)
    direct_url = f"/api/audio/{res['drive_file_id']}"
    return {"audio_url": direct_url, "file_name": res["file_name"]}


@app.post("/api/admin/drive-upload-session")
def create_drive_resumable_session(
    payload: DriveUploadSessionRequest,
    request: Request,
    _admin_id: int = Depends(get_admin_user)
):
    validate_upload(payload.filename, payload.mime_type, payload.file_size)
    creds = _get_drive_credentials()
    creds.refresh(GoogleAuthRequest())

    metadata = {"name": payload.filename}
    if GOOGLE_DRIVE_FOLDER_ID:
        metadata["parents"] = [GOOGLE_DRIVE_FOLDER_ID]

    origin = request.headers.get("origin") or BASE_URL
    init_res = requests.post(
        "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,webViewLink,webContentLink",
        headers={
            "Authorization": f"Bearer {creds.token}",
            "Content-Type": "application/json; charset=UTF-8",
            "X-Upload-Content-Type": payload.mime_type,
            "X-Upload-Content-Length": str(payload.file_size),
            "Origin": origin,
        },
        json=metadata,
        timeout=15.0,
    )
    if init_res.status_code not in (200, 201):
        raise HTTPException(status_code=502, detail="Không khởi tạo được phiên tải lên Google Drive.")

    upload_uri = init_res.headers.get("Location")
    return {"upload_uri": upload_uri}


@app.post("/api/admin/drive-finalize/{drive_file_id}")
def finalize_drive_direct_upload(
    drive_file_id: str,
    _admin_id: int = Depends(get_admin_user)
):
    service = _get_drive_service()
    service.permissions().create(
        fileId=drive_file_id,
        body={"role": "reader", "type": "anyone"},
    ).execute()
    meta = service.files().get(
        fileId=drive_file_id,
        fields="id, name, mimeType, webViewLink, webContentLink"
    ).execute()
    return {
        "drive_file_id": meta.get("id"),
        "file_name": meta.get("name"),
        "mime_type": meta.get("mimeType"),
        "web_view_link": meta.get("webViewLink"),
        "web_content_link": meta.get("webContentLink"),
        "audio_url": f"/api/audio/{meta.get('id')}",
    }

@app.get("/api/settings/home")
def get_home_intro(db: Session = Depends(get_db)):
    setting = db.query(SiteSetting).filter(SiteSetting.key == "home_intro").first()
    if not setting:
        return DEFAULT_HOME_INTRO
    try:
        return json.loads(setting.value)
    except Exception:
        return DEFAULT_HOME_INTRO

@app.put("/api/settings/home")
def update_home_intro(
    payload: HomeIntroUpdateSchema,
    admin_id: int = Depends(get_admin_user),
    db: Session = Depends(get_db)
):
    data = {
        "title": payload.title.strip() or DEFAULT_HOME_INTRO["title"],
        "subtitle": payload.subtitle.strip() or DEFAULT_HOME_INTRO["subtitle"],
        "overview": payload.overview.strip() or DEFAULT_HOME_INTRO["overview"],
    }
    setting = db.query(SiteSetting).filter(SiteSetting.key == "home_intro").first()
    if setting:
        setting.value = json.dumps(data, ensure_ascii=False)
    else:
        setting = SiteSetting(key="home_intro", value=json.dumps(data, ensure_ascii=False))
        db.add(setting)
    db.commit()
    return {"status": "ok", "data": data}


@app.get("/api/admin/users")
def admin_get_all_users(admin_id: int = Depends(get_admin_user), db: Session = Depends(get_db)):
    users = db.query(User).order_by(User.id.asc()).all()
    result = []
    for u in users:
        # ?Tính điểm trung bình từ lịch sử làm bài của từng học viên
        histories = db.query(QuizHistory).filter(QuizHistory.user_id == u.id).all()
        total_q = sum(h.total_questions for h in histories)
        total_c = sum(h.correct_answers for h in histories)
        avg_score = round((total_c / total_q) * 100, 1) if total_q > 0 else None

        result.append({
            "id": u.id,
            "name": u.name,
            "email": u.email,
            "picture": u.picture,
            "role": "admin" if u.email in ADMIN_EMAILS else (u.role or "user"),
            "current_streak": u.current_streak or 0,
            "longest_streak": u.longest_streak or 0,
            "avg_score": avg_score,
            "total_quizzes": len(histories),
            "created_at": u.created_at.isoformat() if u.created_at else None,
        })
    return result


@app.get("/api/admin/users/{target_user_id}/scores", response_model=List[QuizHistoryResponseSchema])
def admin_get_user_scores(
    target_user_id: int,
    admin_id: int = Depends(get_admin_user),
    db: Session = Depends(get_db)
):
    user = db.query(User).filter(User.id == target_user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="Không tìm thấy người dùng.")

    return (
        db.query(QuizHistory)
        .filter(QuizHistory.user_id == target_user_id)
        .order_by(QuizHistory.created_at.desc())
        .all()
    )


@app.put("/api/admin/users/{target_user_id}/role")
def admin_update_user_role(
    target_user_id: int,
    payload: RoleUpdateRequest,
    admin_id: int = Depends(get_admin_user),
    db: Session = Depends(get_db)
):
    user = db.query(User).filter(User.id == target_user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="Không tìm thấy người dùng.")

    if user.email in ADMIN_EMAILS:
        raise HTTPException(status_code=400, detail="Không thể thay đổi quyền của Quản trị viên gốc (Super Admin).")

    new_role = payload.role.strip().lower()
    if new_role not in ("admin", "student", "user"):
        raise HTTPException(status_code=400, detail="Vai trò không hợp lệ.")

    user.role = "admin" if new_role == "admin" else "user"
    db.commit()
    db.refresh(user)

    return {"status": "ok", "message": f"Đã cập nhật vai trò của {user.email} thành {user.role}."}


@app.delete("/api/admin/users/{target_user_id}")
def admin_delete_user(
    target_user_id: int,
    admin_id: int = Depends(get_admin_user),
    db: Session = Depends(get_db)
):
    user = db.query(User).filter(User.id == target_user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="Không tìm thấy người dùng.")

    if user.email in ADMIN_EMAILS:
        raise HTTPException(status_code=400, detail="Không thể xóa tài khoản Quản trị viên gốc (Super Admin).")

    if user.id == admin_id:
        raise HTTPException(status_code=400, detail="Bạn không thể tự xóa tài khoản của chính mình.")

    #? Xóa sạch tiến độ học Flashcard, Lịch sử Chat và Lịch sử Quiz trước khi xóa User
    db.query(FlashcardProgress).filter(FlashcardProgress.user_id == target_user_id).delete()
    db.query(ChatHistory).filter(ChatHistory.user_id == target_user_id).delete()
    db.query(QuizHistory).filter(QuizHistory.user_id == target_user_id).delete()

    db.delete(user)
    db.commit()

    return {"status": "ok", "message": f"Đã xóa vĩnh viễn người dùng {user.email}."}


@app.get("/api/lessons")
def get_all_lessons(db: Session = Depends(get_db)):
    return db.query(Lesson).all()

@app.get("/api/lessons/{lesson_id}")
def get_lesson_by_id(lesson_id: int, db: Session = Depends(get_db)):
    lesson = db.query(Lesson).filter(Lesson.id == lesson_id).first()
    if not lesson:
        raise HTTPException(status_code=404, detail="Không tìm thấy bài học.")
    
    #? Ép kiểu dữ liệu để serialize chứa relationship document trả về cho Frontend
    result = {
        "id": lesson.id,
        "title": lesson.title,
        "level": lesson.level,
        "summary": lesson.summary,
        "content": lesson.content,
        "keywords": lesson.keywords,
        "type": lesson.type,
        "time_limit": lesson.time_limit,
        "quiz_data": lesson.quiz_data,
        "document": None
    }
    
    if lesson.document:
        result["document"] = {
            "file_name": lesson.document.file_name,
            "web_view_link": lesson.document.web_view_link,
            "web_content_link": lesson.document.web_content_link
        }
        
    return result

def _extract_runs_with_highlight(runs) -> str:
    merged_segments = []
    for run in runs:
        txt = (run.text or "").replace("\xa0", " ")
        if not txt:
            continue

        is_marked = False
        try:
            if run.font.highlight_color is not None:
                is_marked = True
        except ValueError:
            pass

        rPr = run._r.rPr
        xml_str = rPr.xml if rPr is not None else ""
        if xml_str and not is_marked:
            if ('w:highlight' in xml_str and 'w:val="none"' not in xml_str) or (
                'w:shd' in xml_str and 'w:fill="auto"' not in xml_str and 'w:fill="FFFFFF"' not in xml_str
            ):
                is_marked = True

        try:
            if not is_marked and run.font.color and run.font.color.rgb:
                if str(run.font.color.rgb).upper() not in ("000000", "NONE"):
                    is_marked = True
        except Exception:
            pass

        has_xml_underline = ('w:u ' in xml_str and 'w:val="none"' not in xml_str)
        is_underlined = (bool(run.underline) or has_xml_underline) and not bool(re.fullmatch(r'[\s_]+', txt))

        state = (is_marked, is_underlined)
        if merged_segments and merged_segments[-1][0] == state:
            merged_segments[-1][1] += txt
        else:
            merged_segments.append([state, txt])

    line_parts = []
    for (is_marked, is_underlined), seg_txt in merged_segments:
        lead = seg_txt[:len(seg_txt) - len(seg_txt.lstrip())]
        trail = seg_txt[len(seg_txt.rstrip()):]
        core = seg_txt.strip()

        if not core:
            line_parts.append(seg_txt)
            continue

        formatted = f"<u>{core}</u>" if is_underlined else core
        if is_marked:
            formatted = f"[[HIGHLIGHTED_ANSWER: {formatted}]]"

        line_parts.append(f"{lead}{formatted}{trail}")

    line = "".join(line_parts).strip()

    # Gộp chữ cái A/B/C/D vào trong thẻ nếu chỉ bôi màu từ dấu chấm (VD: "B [[HIGHLIGHTED_ANSWER: . official]]")
    line = re.sub(
        r'(?:^|(?<=[\s\|]))([A-D])\s*\[\[HIGHLIGHTED_ANSWER:\s*(.*?)\s*\]\]',
        r'[[HIGHLIGHTED_ANSWER: \1\2]]',
        line,
    )
    # Gộp phần nội dung phía sau nếu chỉ bôi màu chữ cái "C." (VD: "[[HIGHLIGHTED_ANSWER: C.]] to join")
    line = re.sub(
        r'\[\[HIGHLIGHTED_ANSWER:\s*([A-D]\s*[\.\)]?)\s*\]\](\s+[^\n\t\|]+?)(?=(?:\s+[A-D]\s*[\.\)]|\s*\[\[HIGHLIGHTED_ANSWER:|\n|\t|\||$))',
        lambda m: f"[[HIGHLIGHTED_ANSWER: {m.group(1)} {m.group(2).strip()}]]",
        line,
    )
    # Chuẩn hóa khoảng trắng thừa trước dấu chấm phương án: "A . useful" -> "A. useful"
    line = re.sub(r'(?:^|(?<=[\s\|]))([A-D])\s+([\.\)])\s*', r'\1\2 ', line)
    return line.strip()


def _extract_text_from_bytes(file_bytes: bytes, filename: str) -> str:
    ext = os.path.splitext(filename or "")[1].lower()
    extracted_text = ""
    if ext == ".pdf":
        pdf_reader = PyPDF2.PdfReader(io.BytesIO(file_bytes))
        for page in pdf_reader.pages:
            extracted_text += (page.extract_text() or "").replace("\xa0", " ") + "\n"
    elif ext == ".docx":
        from docx.table import Table
        from docx.text.paragraph import Paragraph

        doc = docx.Document(io.BytesIO(file_bytes))
        for child in doc.element.body.iterchildren():
            if child.tag.endswith("p"):
                para = Paragraph(child, doc)
                full_line = _extract_runs_with_highlight(para.runs)
                if full_line:
                    extracted_text += full_line + "\n"
            elif child.tag.endswith("tbl"):
                table = Table(child, doc)
                for row in table.rows:
                    row_cells = []
                    for cell in row.cells:
                        cell_lines = [_extract_runs_with_highlight(p.runs) for p in cell.paragraphs]
                        cell_txt = " ".join(ln for ln in cell_lines if ln).strip()
                        row_cells.append(cell_txt)
                    if any(row_cells):
                        extracted_text += " | ".join(row_cells) + "\n"
    else:
        raise HTTPException(
            status_code=400,
            detail="Định dạng đề bài chỉ hỗ trợ .pdf hoặc .docx (nếu là file .doc cũ hãy lưu lại thành .docx)."
        )
    return extracted_text.strip()


def _split_exam_body_and_key(extracted_text: str) -> tuple[str, str]:
    """Tách phần đề bài (câu 1-40) và phần Bảng đáp án / Lời giải chi tiết ở cuối file."""
    search_start = len(extracted_text) // 3
    tail_text = extracted_text[search_start:]
    match = re.search(
        r'(?im)^\s*(?:BẢNG\s+ĐÁP\s+ÁN|ĐÁP\s+ÁN(?:\s+(?:VÀ\s+)?(?:HƯỚNG\s+DẪN\s+GIẢI|CHI\s+TIẾT))?|HƯỚNG\s+DẪN\s+GIẢI(?:\s+CHI\s+TIẾT)?|LỜI\s+GIẢI(?:\s+CHI\s+TIẾT)?|KEY\s+CHI\s+TIẾT|ANSWER\s+KEY)\s*[:\-]?\s*$',
        tail_text,
    )
    if match:
        split_idx = search_start + match.start()
        return extracted_text[:split_idx].strip(), extracted_text[split_idx:].strip()
    return extracted_text.strip(), ""


def _extract_answer_key_map(key_text: str) -> dict[int, str]:
    """Tách nhanh bảng đáp án cuối file dạng: 1. A | 2-B | Câu 3: C | Question 4: Đáp án D"""
    if not key_text:
        return {}
    pairs = re.findall(
        r'(?:Question|Câu)?\s*(\d{1,2})\s*[\.\:\-\)]\s*(?:Đáp\s*án|Chọn)?\s*([A-D])\b',
        key_text,
        flags=re.I,
    )
    return {int(num): ans.upper() for num, ans in pairs}


def _split_blocks_into_chunks(body_text: str, max_chars: int = 8500) -> list[str]:
    """Ưu tiên chia theo ranh giới đoạn văn / section lớn để không tách rời passage khỏi câu hỏi đi kèm."""
    capped_text = body_text[:60000]
    major_sections = re.split(
        r'(?=\n\s*(?:<u>)?\s*(?:Read the following|Mark the letter|Circle the letter|Complete the following|Fill in each|SECTION\s+[A-Z0-9]+|PART\s+[IVX0-9]+|Part\s+[IVX0-9]+))',
        capped_text,
        flags=re.I,
    )
    chunks = []
    current = ""
    for sec in major_sections:
        if not sec.strip():
            continue
        if len(sec) > max_chars:
            if current.strip():
                chunks.append(current.strip())
                current = ""
            sub_blocks = re.split(r'(?=\n\s*(?:Question|Câu)\s+\d{1,2}\s*[\.\:\)])', sec, flags=re.I)
            sub_curr = ""
            for sb in sub_blocks:
                if len(sub_curr) + len(sb) > max_chars and sub_curr.strip():
                    chunks.append(sub_curr.strip())
                    sub_curr = sb
                else:
                    sub_curr += sb
            if sub_curr.strip():
                chunks.append(sub_curr.strip())
        elif len(current) + len(sec) > max_chars and current.strip():
            chunks.append(current.strip())
            current = sec
        else:
            current += sec

    if current.strip():
        chunks.append(current.strip())
    return chunks or [capped_text]

def _is_valid_regex_parse(items: list) -> bool:
    """Chỉ chấp nhận regex khi câu hỏi liên tục, đủ phương án và không lẫn dạng bài bị hỏng."""
    q_items = [i for i in items if i.get("type") in ("question", "writing")]
    if len(q_items) < 5:
        return False
    q_nums = []
    for it in q_items:
        m = re.search(r'(?:Question|Câu)?\s*(\d{1,2})\b', it.get("question", ""), flags=re.I)
        if not m:
            return False
        q_nums.append(int(m.group(1)))
        if it.get("type") == "question":
            opts = it.get("options") or []
            ans = (it.get("correct_answer") or "").strip()
            if len(opts) < 2 or not ans:
                return False
        else:
            if re.search(r'(?:^|\n|\s)A[\.\)]\s+.*?(?:^|\n|\s)B[\.\)]\s+', it.get("question", ""), flags=re.S):
                return False
    return len(set(q_nums)) == len(q_nums) and len(q_nums) == (max(q_nums) - min(q_nums) + 1)



def _extract_key_explanations_map(key_text: str) -> dict[int, str]:
    """Tách lời giải chi tiết có sẵn ở cuối file (nếu file có mục KEY CHI TIẾT / HƯỚNG DẪN GIẢI)."""
    if not key_text:
        return {}
    exp_map = {}
    blocks = re.split(r'(?=(?:^|\n)\s*(?:Question|Câu)\s*\d{1,2}\s*[\.\:\)])', key_text, flags=re.I)
    for b in blocks:
        m_num = re.match(r'^\s*(?:Question|Câu)\s*(\d{1,2})\s*[\.\:\)]\s*(.*)', b.strip(), flags=re.S | re.I)
        if not m_num:
            continue
        q_num = int(m_num.group(1))
        rest = m_num.group(2).strip()
        m_exp = re.search(
            r'(?:Giải\s*thích|Hướng\s*dẫn|Dịch|Tạm\s*dịch|Note)\s*[:\-]\s*(.+)',
            rest,
            flags=re.S | re.I,
        )
        if m_exp:
            exp_text = re.sub(r'\s+', ' ', m_exp.group(1)).strip()
            exp_map[q_num] = exp_text[:320]
    return exp_map


async def _enrich_explanations_with_ai(items: list) -> list:
    """Tạo giải thích ngắn gọn bằng tiếng Việt theo lô 15 câu/lần (không làm lỗi lưu bài nếu AI bận)."""
    targets = []
    for idx, item in enumerate(items):
        if item.get("type") in ("question", "writing") and not (item.get("explanation") or "").strip():
            targets.append({
                "idx": idx,
                "q": (item.get("question") or "")[:380],
                "opts": item.get("options") or [],
                "ans": item.get("correct_answer") or "",
            })

    if not targets:
        return items

    batches = [targets[i:i + 15] for i in range(0, len(targets), 15)]
    semaphore = asyncio.Semaphore(3)

    async def explain_batch(batch: list):
        async with semaphore:
            prompt = (
                "Viết giải thích đáp án tiếng Anh ngắn gọn (1 câu dưới 22 từ bằng tiếng Việt, nêu rõ quy tắc ngữ pháp/từ vựng/vị trí thông tin) "
                "cho danh sách câu hỏi sau. Trả về JSON Array sạch dạng [{\"idx\": 0, \"explanation\": \"...\"}]:\n"
                + json.dumps(batch, ensure_ascii=False)
            )
            payload_body = {
                "contents": [{"role": "user", "parts": [{"text": prompt}]}],
                "generationConfig": {
                    "response_mime_type": "application/json",
                    "thinkingConfig": {"thinkingBudget": 0},
                },
            }
            raw = await call_gemini_api(payload_body, timeout=22.0)
            s, e = raw.find("["), raw.rfind("]")
            parsed = json.loads(raw[s:e + 1] if (s != -1 and e != -1) else raw)
            for entry in parsed:
                t_idx = entry.get("idx")
                exp = (entry.get("explanation") or "").strip()
                if isinstance(t_idx, int) and 0 <= t_idx < len(items) and exp:
                    items[t_idx]["explanation"] = exp

    await asyncio.gather(*(explain_batch(b) for b in batches), return_exceptions=True)
    return items


SECTION_INSTRUCTION_RE = re.compile(
    r'(?:<u>)?\s*(?:Circle the letter|Choose the (?:best|correct) answer|Mark the letter|Read the following|Complete the following|Fill in each|SECTION\s+[A-Z0-9]+|PART\s+[IVX0-9]+|Part\s+[IVX0-9]+)\b.*',
    flags=re.S | re.I,
)


def _strip_trailing_instruction(text: str) -> str:
    """Cắt bỏ phần tiêu đề/hướng dẫn của section kế tiếp nếu bị dính vào cuối câu hoặc đáp án D."""
    m = SECTION_INSTRUCTION_RE.search(text)
    if m and m.start() > 0:
        return text[:m.start()].rstrip()
    return text.strip()


def _find_true_option_a_split(block: str):
    """Tìm vị trí bắt đầu phương án A. đầu tiên có B. theo sau (bỏ qua (A) trong ngoặc hoặc A. giả)."""
    candidates = list(
        re.finditer(r'(?:^|\n|\t|\||(?<!ANSWER:)(?<!\()\s+)(?=(?:\[\[HIGHLIGHTED_ANSWER:\s*)?A\s*[\.\)]\s*(?!\s*,))', block)
    )
    valid = [
        m for m in candidates
        if re.search(r'(?:^|\n|\t|\||(?<!ANSWER:)(?<!\()\s+)(?:\[\[HIGHLIGHTED_ANSWER:\s*)?B\s*[\.\)]\s*(?!\s*,)', block[m.end():])
    ]
    if not valid:
        return None
    chosen = valid[0]
    return block[:chosen.start()], block[chosen.start():]


def _parse_single_question_block(
    q_num: int,
    raw_block: str,
    answer_map: dict[int, str],
    exp_map: Optional[dict[int, str]] = None,
) -> list[dict]:
    exp_map = exp_map or {}
    results = []
    pending = [(q_num, raw_block)]

    while pending:
        curr_num, block = pending.pop(0)
        block = _strip_trailing_instruction(block)
        split_res = _find_true_option_a_split(block)

        if not split_res:
            clean_block = re.sub(r'\[\[HIGHLIGHTED_ANSWER:\s*(.*?)\s*\]\]', r'\1', block)
            clean_block = clean_block.replace("[[HIGHLIGHTED_ANSWER:", "").replace("]]", "").strip()
            if not clean_block:
                continue

            if re.search(r'\(A\).*\(B\).*\(C\).*\(D\)', clean_block, flags=re.S):
                hl_match = re.search(r'\[\[HIGHLIGHTED_ANSWER:\s*\(?([A-D])\)?[^\]]*\]\]', block, flags=re.I)
                letter = (hl_match.group(1).upper() if hl_match else "") or answer_map.get(curr_num, "A")
                results.append({
                    "type": "question",
                    "question": f"Question {curr_num}: {clean_block}",
                    "options": ["A", "B", "C", "D"],
                    "correct_answer": letter,
                    "explanation": exp_map.get(curr_num, ""),
                })
                continue

            results.append({
                "type": "writing",
                "question": f"Question {curr_num}: {clean_block}",
                "correct_answer": "",
                "explanation": exp_map.get(curr_num, ""),
            })
            continue

        stem_raw, opts_raw = split_res
        q_stem = re.sub(r'\[\[HIGHLIGHTED_ANSWER:\s*(.*?)\s*\]\]', r'\1', stem_raw).strip()
        q_stem = q_stem.replace("[[HIGHLIGHTED_ANSWER:", "").replace("]]", "").strip()

        raw_opts = re.split(
            r'(?:^|\n|\t|\||(?<!ANSWER:)(?<!\()\s+)(?=(?:\[\[HIGHLIGHTED_ANSWER:\s*)?[B-D]\s*[\.\)]\s*(?!\s*,))',
            opts_raw.strip(),
        )
        clean_opts = []
        correct_ans = ""
        seen_letters = set()

        for ro in raw_opts:
            ro = ro.strip()
            if not ro:
                continue
            is_highlighted = "[[HIGHLIGHTED_ANSWER:" in ro
            clean_opt = re.sub(r'\[\[HIGHLIGHTED_ANSWER:\s*(.*?)\s*\]\]', r'\1', ro).strip()
            clean_opt = clean_opt.replace("[[HIGHLIGHTED_ANSWER:", "").replace("]]", "").strip()
            m_letter = re.match(r'^([A-D])\s*[\.\)]\s*', clean_opt)
            if m_letter:
                letter = m_letter.group(1).upper()
                # Nếu gặp lại chữ cái A-D đã có -> đó là phương án của câu kế tiếp bị dính vào
                if letter in seen_letters:
                    break
                seen_letters.add(letter)
                clean_opt = re.sub(r'^([A-D])\s*[\.\)]\s*', r'\1. ', clean_opt)
                clean_opt = _strip_trailing_instruction(clean_opt)
                clean_opts.append(clean_opt)
                if is_highlighted:
                    correct_ans = clean_opt

        if len(clean_opts) < 2:
            continue

        last_opt = clean_opts[-1]
        if "\n" in last_opt:
            first_line, rest_lines = last_opt.split("\n", 1)
            if _find_true_option_a_split(rest_lines):
                clean_opts[-1] = _strip_trailing_instruction(first_line)
                if correct_ans == last_opt:
                    correct_ans = clean_opts[-1]
                pending.insert(0, (curr_num + 1, rest_lines.strip()))

        if not correct_ans and curr_num in answer_map:
            target_letter = answer_map[curr_num]
            correct_ans = next(
                (o for o in clean_opts if re.match(rf'^{target_letter}[\.\)]\s*', o, flags=re.I)),
                "",
            )

        results.append({
            "type": "question",
            "question": f"Question {curr_num}: {q_stem}" if q_stem else f"Question {curr_num}",
            "options": clean_opts,
            "correct_answer": correct_ans or clean_opts[0],
            "explanation": exp_map.get(curr_num, ""),
        })

    return results


def _fast_regex_parse_quiz(extracted_text: str) -> list:
    body_text, key_text = _split_exam_body_and_key(extracted_text)
    body_text = re.sub(r'(?:^|(?<=[\s\|\n]))([A-D])\s+([\.\)])\s*', r'\1\2 ', body_text)
    answer_map = _extract_answer_key_map(key_text)
    exp_map = _extract_key_explanations_map(key_text)

    # Tách ranh giới rõ ràng trước mỗi yêu cầu phần thi (kể cả khi có thẻ <u> hoặc dính liền cuối dòng)
    sections = re.split(
        r'(?=(?:^|\n|(?<=\w)|(?<=[\.\?\!]))\s*(?:<u>)?\s*(?:Read the following|Mark the letter|Circle the letter|Choose the (?:best|correct) answer|Complete the following|Fill in each|SECTION\s+[A-Z0-9]+|PART\s+[IVX0-9]+|Part\s+[IVX0-9]+|(?:Question|Câu)\s*1\b))',
        body_text,
        flags=re.I,
    )

    items = []
    q_prefix_header = r'(?:(?:^|\n|\||\s+)(?:\[\[HIGHLIGHTED_ANSWER:\s*)?(?:Question|Câu)\s*(\d{1,2})\s*(?:\]\])?(?:\s*[\.\:\)]|\s+(?=(?:\[\[HIGHLIGHTED_ANSWER:\s*)?[A-Z0-9_"\'\(\[\n\r\t])))'
    num_only_header = r'(?:(?:^|\n)\s*(?:\[\[HIGHLIGHTED_ANSWER:\s*)?([1-4]?\d|50)\s*(?:\]\])?\s*[\.\:\)]\s*(?=(?:(?!(?:^|\n)\s*(?:[1-4]?\d|50)\s*[\.\:\)]\s*).)*?(?:^|\n|\t|\||\s+)(?:\[\[HIGHLIGHTED_ANSWER:\s*)?A\s*[\.\)]\s*.*?(?:^|\n|\t|\||\s+)(?:\[\[HIGHLIGHTED_ANSWER:\s*)?B\s*[\.\)]\s*))'

    for sec in sections:
        sec = sec.strip()
        if not sec:
            continue

        sec_has_q_prefix = bool(re.search(r'(?:^|\n|\||\s+)(?:Question|Câu)\s*\d{1,2}\b', sec, flags=re.I))
        active_header = q_prefix_header if sec_has_q_prefix else num_only_header
        q_pattern = re.compile(rf'{active_header}(.*?)(?=(?:{active_header}|\Z))', flags=re.S | re.I)

        q_matches = list(q_pattern.finditer(sec))
        if not q_matches:
            continue

        intro_text = sec[:q_matches[0].start()].strip()
        first_q_num = int(q_matches[0].group(1))

        unnumbered_q_block = ""
        split_intro = _find_true_option_a_split(intro_text)
        if split_intro and first_q_num > 1:
            before_a, tail_opts = split_intro
            before_a = before_a.rstrip()
            if "\n" in before_a:
                passage_part, stem_part = before_a.rsplit("\n", 1)
                intro_text = passage_part.strip()
                unnumbered_q_block = f"{stem_part.strip()}\n{tail_opts.strip()}"

        if len(intro_text) >= 25:
            clean_passage = re.sub(r'\[\[HIGHLIGHTED_ANSWER:\s*(.*?)\s*\]\]', r'\1', intro_text)
            clean_passage = clean_passage.replace("[[HIGHLIGHTED_ANSWER:", "").replace("]]", "").strip()
            items.append({"type": "passage", "content": clean_passage})

        if unnumbered_q_block:
            items.extend(_parse_single_question_block(first_q_num - 1, unnumbered_q_block, answer_map, exp_map))

        for m in q_matches:
            q_num = int(m.group(1))
            raw_block = m.group(2).strip()
            items.extend(_parse_single_question_block(q_num, raw_block, answer_map, exp_map))

    return items

async def _parse_quiz_with_chunking(extracted_text: str, exercise_type: str) -> list:
    if exercise_type in ("mixed", "reading", "thptqg"):
        fast_items = _fast_regex_parse_quiz(extracted_text)
        if _is_valid_regex_parse(fast_items):
            return await _enrich_explanations_with_ai(fast_items)

    body_text, key_text = _split_exam_body_and_key(extracted_text)
    body_text = re.sub(r'(?:^|(?<=[\s\|\n]))([A-D])\s+([\.\)])\s*', r'\1\2 ', body_text)
    answer_map = _extract_answer_key_map(key_text)
    exp_map = _extract_key_explanations_map(key_text)
    chunks = _split_blocks_into_chunks(body_text, max_chars=8500)
    semaphore = asyncio.Semaphore(4)

    base_rules = """
    QUY TẮC BẮT BUỘC:
    1. Trích xuất NGUYÊN VĂN yêu cầu phần thi (CLOSEST/OPPOSITE in meaning...), đoạn văn, câu hỏi và lựa chọn (A/B/C/D). Giữ nguyên thẻ `[[U]]...[[/U]]` quanh từ gạch chân.
    2. Nếu có thẻ `[[HIGHLIGHTED_ANSWER: ...]]`, đó chắc chắn là đáp án đúng (xóa thẻ này khi xuất JSON).
    3. Với câu trắc nghiệm, "correct_answer" khớp chính xác 1 phần tử trong "options" (VD: "A. ...").
    4. Chỉ dùng `"type": "writing"` khi câu hỏi hoàn toàn KHÔNG có các lựa chọn A/B/C/D.
    5. Trường `"explanation"` viết 1 câu giải thích ngắn gọn (dưới 22 từ) bằng tiếng Việt. Chỉ trả về JSON Array hợp lệ.
    """

    schema_map = {
        "thptqg": '[{"type":"passage","content":"..."},{"type":"question","question":"Question 1: ...","options":["A. ...","B. ...","C. ...","D. ..."],"correct_answer":"A. ...","explanation":"Giải thích ngắn gọn tiếng Việt"}]',
        "mixed": '[{"type":"passage","content":"..."},{"type":"question","question":"...","options":["A. ...","B. ...","C. ...","D. ..."],"correct_answer":"A. ...","explanation":"Giải thích tiếng Việt"},{"type":"writing","question":"...","correct_answer":"...","explanation":"Giải thích tiếng Việt"}]',
        "listening": '[{"type":"listening","audio_url":"","transcript":"","max_plays":2},{"type":"passage","content":"..."},{"type":"question","question":"...","options":["A. True","B. False"],"correct_answer":"A. True","explanation":"..."},{"type":"writing","question":"...","correct_answer":"...","explanation":"..."}]',
        "speaking": '[{"type":"speaking","mode":"qa","prompt":"...","sample_answer":"...","explanation":"..."}]',
        "reading": '[{"type":"passage","content":"..."},{"type":"question","question":"...","options":["A. ...","B. ...","C. ...","D. ..."],"correct_answer":"...","explanation":"..."}]',
        "writing": '[{"type":"writing","question":"...","correct_answer":"...","explanation":"..."}]',
    }
    schema_hint = schema_map.get(exercise_type, schema_map["mixed"])

    async def parse_one_chunk(chunk_text: str) -> list:
        async with semaphore:
            prompt = f"{base_rules}\nĐịnh dạng JSON mẫu:\n{schema_hint}\n\nNội dung cụm:\n{chunk_text}"
            payload_body = {
                "contents": [{"role": "user", "parts": [{"text": prompt}]}],
                "generationConfig": {
                    "response_mime_type": "application/json",
                    "thinkingConfig": {"thinkingBudget": 0},
                },
            }
            raw_json = await call_gemini_api(payload_body, timeout=25.0)
            start_arr = raw_json.find("[")
            end_arr = raw_json.rfind("]")
            clean_json = raw_json[start_arr:end_arr + 1] if (start_arr != -1 and end_arr != -1) else raw_json
            return json.loads(clean_json)

    chunk_results = await asyncio.gather(*(parse_one_chunk(c) for c in chunks))
    merged = []
    seen_questions = set()

    for idx, items in enumerate(chunk_results):
        for item in items:
            if item.get("type") in ("question", "writing"):
                q_text = (item.get("question") or "").strip()
                num_match = re.search(r'(?:Question|Câu)?\s*(\d{1,2})\b', q_text, flags=re.I)
                q_n = int(num_match.group(1)) if num_match else 0

                # Tự động cứu nếu AI nhầm câu trắc nghiệm A/B/C/D thành "writing"
                if item.get("type") == "writing" or not isinstance(item.get("options"), list) or len(item.get("options", [])) < 2:
                    repaired = _parse_single_question_block(q_n or 1, q_text, answer_map, exp_map)
                    if repaired and repaired[0].get("type") == "question":
                        repaired[0]["explanation"] = item.get("explanation") or repaired[0]["explanation"]
                        item = repaired[0]
                        q_text = item["question"]

                q_sig = re.sub(r'\s+', ' ', q_text.lower())[:90]
                if q_sig and q_sig in seen_questions:
                    continue
                seen_questions.add(q_sig)

                if q_n and isinstance(item.get("options"), list) and item["options"]:
                    if q_n in answer_map:
                        letter = answer_map[q_n]
                        matched_opt = next(
                            (o for o in item["options"] if re.match(rf'^{letter}[\.\)]\s*', str(o).strip(), flags=re.I)),
                            None,
                        )
                        if matched_opt:
                            item["correct_answer"] = matched_opt
                    if not (item.get("correct_answer") or "").strip():
                        item["correct_answer"] = item["options"][0]

                if q_n and not (item.get("explanation") or "").strip() and q_n in exp_map:
                    item["explanation"] = exp_map[q_n]

            merged.append(item)
    return await _enrich_explanations_with_ai(merged)

@app.post("/api/lessons")
async def create_lesson(
    title: str = Form(...),
    level: str = Form(...),
    summary: str = Form(""),
    keywords: str = Form(""),
    lesson_type: str = Form("theory"),
    time_limit: Optional[int] = Form(None),
    question_count: Optional[int] = Form(None),
    exercise_type: Optional[str] = Form("mixed"),
    preuploaded_audio_url: str = Form(""),
    preuploaded_audio_urls: str = Form("[]"),
    file: Optional[UploadFile] = File(None),
    audio_file: Optional[UploadFile] = File(None),
    admin_id: int = Depends(get_admin_user),
    db: Session = Depends(get_db)
):
    has_main_file = bool(file and file.filename)
    has_audio_file = bool(audio_file and audio_file.filename)

    try:
        audio_urls = [u.strip() for u in json.loads(preuploaded_audio_urls or "[]") if str(u).strip()]
    except Exception:
        audio_urls = []

    if preuploaded_audio_url.strip() and preuploaded_audio_url.strip() not in audio_urls:
        audio_urls.insert(0, preuploaded_audio_url.strip())

    if not has_main_file and not has_audio_file and not audio_urls:
        raise HTTPException(status_code=400, detail="Vui lòng chọn ít nhất 1 file tài liệu hoặc file âm thanh.")

    file_bytes = b""
    upload_res = None
    ai_warning = ""

    try:
        if has_main_file:
            file_bytes = await file.read()
            validate_upload(file.filename, file.content_type, len(file_bytes))

        if has_audio_file and not audio_urls:
            audio_bytes = await audio_file.read()
            validate_upload(audio_file.filename, audio_file.content_type, len(audio_bytes))
            audio_res = await asyncio.to_thread(
                upload_file_to_drive,
                audio_bytes,
                audio_file.filename,
                audio_file.content_type or "audio/mpeg",
            )
            audio_urls.append(f"/api/audio/{audio_res['drive_file_id']}")
            if not has_main_file:
                upload_res = audio_res
    except DriveServiceError as d_err:
        raise HTTPException(status_code=400, detail=str(d_err))

    def _attach_audio_urls_to_items(items_list: list, urls: list) -> list:
        if not urls:
            return items_list
        listening_indices = [i for i, it in enumerate(items_list) if it.get("type") == "listening"]
        remaining_urls = []
        for idx_u, u in enumerate(urls):
            if idx_u < len(listening_indices):
                items_list[listening_indices[idx_u]]["audio_url"] = u
            else:
                remaining_urls.append(u)

        if not remaining_urls:
            return items_list

        # Nếu file đề chưa có sẵn khối listening, tự chèn vào trước từng khối passage (Part 1, Part 2...)
        passage_indices = [i for i, it in enumerate(items_list) if it.get("type") == "passage"]
        inserted_offset = 0
        for idx_r, u in enumerate(remaining_urls):
            new_block = {"type": "listening", "audio_url": u, "transcript": "", "max_plays": 2}
            if idx_r < len(passage_indices):
                pos = passage_indices[idx_r] + inserted_offset
                items_list.insert(pos, new_block)
                inserted_offset += 1
            elif idx_r == 0 and not listening_indices:
                items_list.insert(0, new_block)
                inserted_offset += 1
            else:
                items_list.append(new_block)
        return items_list

    quiz_data_json = None
    actual_question_count = question_count

    is_theory_exercise = (lesson_type == "theory")
    if lesson_type in ("exercise", "placement", "skill_practice", "assessment", "thptqg") or is_theory_exercise:
        main_ext = os.path.splitext(file.filename or "")[1].lower() if has_main_file else ""
        is_main_audio = has_main_file and (
            (file.content_type and file.content_type.startswith("audio/"))
            or main_ext in (".mp3", ".wav", ".m4a", ".ogg")
        )

        if is_main_audio or (not has_main_file and (has_audio_file or audio_urls)):
            if has_main_file and not upload_res:
                try:
                    upload_res = await asyncio.to_thread(
                        upload_file_to_drive,
                        file_bytes,
                        file.filename,
                        file.content_type or "application/octet-stream",
                    )
                except DriveServiceError as d_err:
                    raise HTTPException(status_code=400, detail=str(d_err))
            final_urls = audio_urls or [f"/api/audio/{upload_res['drive_file_id']}"]
            quiz_data_json = json.dumps(
                [{"type": "listening", "audio_url": u, "transcript": "", "max_plays": 2} for u in final_urls],
                ensure_ascii=False,
            )
            actual_question_count = 0
        else:
            extracted_text = _extract_text_from_bytes(file_bytes, file.filename)
            if not extracted_text:
                raise HTTPException(status_code=400, detail="File không có nội dung văn bản.")

            drive_task = (
                asyncio.to_thread(
                    upload_file_to_drive,
                    file_bytes,
                    file.filename,
                    file.content_type or "application/octet-stream",
                )
                if (has_main_file and not upload_res)
                else asyncio.sleep(0, result=upload_res)
            )
            effective_ex_type = "thptqg" if lesson_type == "thptqg" else (exercise_type or "mixed")
            ai_task = _parse_quiz_with_chunking(extracted_text, effective_ex_type)

            drive_out, ai_out = await asyncio.gather(drive_task, ai_task, return_exceptions=True)

            if isinstance(drive_out, Exception):
                raise HTTPException(status_code=400, detail=f"Lỗi Google Drive: {drive_out}")
            upload_res = drive_out

            if isinstance(ai_out, Exception):
                ai_warning = "AI đang quá tải nên hệ thống đã lưu sẵn file lên Drive. Hãy mở 'Sửa đề' và bấm 'AI bóc đề lại'."
                fallback_items = [{"type": "listening", "audio_url": u, "transcript": "", "max_plays": 2} for u in audio_urls]
                quiz_data_json = json.dumps(fallback_items, ensure_ascii=False)
                actual_question_count = 0
            else:
                parsed_items = _attach_audio_urls_to_items(ai_out, audio_urls)
                quiz_data_json = json.dumps(parsed_items, ensure_ascii=False)
                actual_question_count = sum(1 for item in parsed_items if item.get("type") not in ("passage", "listening"))

    if has_main_file and not upload_res:
        try:
            upload_res = await asyncio.to_thread(
                upload_file_to_drive,
                file_bytes,
                file.filename,
                file.content_type or "application/octet-stream",
            )
        except DriveServiceError as d_err:
            raise HTTPException(status_code=400, detail=str(d_err))

    db_lesson = Lesson(
        title=title,
        level=level,
        summary=ai_warning or summary,
        keywords=keywords,
        content="",
        type=lesson_type,
        time_limit=time_limit,
        question_count=actual_question_count,
        quiz_data=quiz_data_json,
    )
    db.add(db_lesson)
    db.commit()
    db.refresh(db_lesson)

    if upload_res:
        db.add(LessonDocument(
            lesson_id=db_lesson.id,
            file_name=upload_res["file_name"],
            mime_type=upload_res["mime_type"],
            drive_file_id=upload_res["drive_file_id"],
            web_view_link=upload_res["web_view_link"],
            web_content_link=upload_res["web_content_link"],
        ))
        db.commit()

    return {
        "status": "Thành công",
        "message": ai_warning or "Bài học/Bài tập đã được tạo!",
        "warning": bool(ai_warning),
        "lesson_id": db_lesson.id,
    }


@app.post("/api/lessons/{lesson_id}/retry-extract")
async def retry_extract_lesson_quiz(
    lesson_id: int,
    exercise_type: str = Form("mixed"),
    _admin_id: int = Depends(get_admin_user),
    db: Session = Depends(get_db)
):
    db_lesson = db.query(Lesson).filter(Lesson.id == lesson_id).first()
    if not db_lesson or not db_lesson.document:
        raise HTTPException(status_code=404, detail="Không tìm thấy file tài liệu gốc của bài này.")

    service = _get_drive_service()
    file_bytes = await asyncio.to_thread(
        lambda: service.files().get_media(fileId=db_lesson.document.drive_file_id).execute()
    )
    extracted_text = _extract_text_from_bytes(file_bytes, db_lesson.document.file_name)
    effective_ex_type = (
        "thptqg"
        if (db_lesson.type == "thptqg" or db_lesson.keywords == "mock-test")
        else (exercise_type or "mixed")
    )
    parsed_items = await _parse_quiz_with_chunking(extracted_text, effective_ex_type)

    old_items = json.loads(db_lesson.quiz_data or "[]")
    old_audios = [i.get("audio_url") for i in old_items if i.get("type") == "listening" and i.get("audio_url")]
    if old_audios:
        listening_indices = [i for i, it in enumerate(parsed_items) if it.get("type") == "listening"]
        passage_indices = [i for i, it in enumerate(parsed_items) if it.get("type") == "passage"]
        inserted_offset = 0
        for idx_a, url in enumerate(old_audios):
            if idx_a < len(listening_indices):
                parsed_items[listening_indices[idx_a]]["audio_url"] = url
            else:
                new_block = {"type": "listening", "audio_url": url, "transcript": "", "max_plays": 2}
                if idx_a < len(passage_indices):
                    parsed_items.insert(passage_indices[idx_a] + inserted_offset, new_block)
                    inserted_offset += 1
                elif idx_a == 0 and not listening_indices:
                    parsed_items.insert(0, new_block)
                    inserted_offset += 1
                else:
                    parsed_items.append(new_block)

    db_lesson.quiz_data = json.dumps(parsed_items, ensure_ascii=False)
    db_lesson.question_count = sum(1 for i in parsed_items if i.get("type") not in ("passage", "listening"))
    if "AI đang quá tải" in (db_lesson.summary or ""):
        db_lesson.summary = ""
    db.commit()
    return {"status": "ok", "quiz_data": db_lesson.quiz_data}

@app.put("/api/lessons/{lesson_id}")
async def update_lesson(
    lesson_id: int,
    title: str = Form(...),
    level: str = Form(...),
    summary: str = Form(""),
    keywords: str = Form(""),
    time_limit: Optional[int] = Form(None),
    content: Optional[str] = Form(None),
    quiz_data: Optional[str] = Form(None),
    file: Optional[UploadFile] = File(None),
    admin_id: int = Depends(get_admin_user),
    db: Session = Depends(get_db)
):
    db_lesson = db.query(Lesson).filter(Lesson.id == lesson_id).first()
    if not db_lesson:
        raise HTTPException(status_code=404, detail="Không tìm thấy bài học.")
    
    db_lesson.title = title
    db_lesson.level = level
    db_lesson.summary = summary
    db_lesson.keywords = keywords
    if time_limit is not None:
        db_lesson.time_limit = time_limit
    if content is not None:
        db_lesson.content = content
    if quiz_data is not None:
        db_lesson.quiz_data = quiz_data

    #! Xử lý cập nhật file
    if file and file.filename:
        #? Xóa file cũ trên Drive và DB nếu đã có
        if db_lesson.document:
            if db_lesson.document.drive_file_id:
                delete_file_from_drive(db_lesson.document.drive_file_id)
            db.delete(db_lesson.document)
            db.commit()

        #? Upload file mới
        file_bytes = await file.read()
        validate_upload(file.filename, file.content_type, len(file_bytes))
        upload_res = upload_file_to_drive(file_bytes, file.filename, file.content_type)
        
        db_doc = LessonDocument(
            lesson_id=db_lesson.id,
            file_name=upload_res["file_name"],
            mime_type=upload_res["mime_type"],
            drive_file_id=upload_res["drive_file_id"],
            web_view_link=upload_res["web_view_link"],
            web_content_link=upload_res["web_content_link"]
        )
        db.add(db_doc)

    db.commit()
    return {"status": "Thành công", "message": f"Đã cập nhật bài học {lesson_id}"}

@app.delete("/api/lessons/{lesson_id}")
def delete_lesson(lesson_id: int, admin_id: int = Depends(get_admin_user), db: Session = Depends(get_db)):
    db_lesson = db.query(Lesson).filter(Lesson.id == lesson_id).first()
    if not db_lesson:
        raise HTTPException(status_code=404, detail="Không tìm thấy bài học.")
    
    # !Xóa file đính kèm trên Google Drive (nếu có) thông qua LessonDocument
    if db_lesson.document and db_lesson.document.drive_file_id:
        delete_file_from_drive(db_lesson.document.drive_file_id)

    #! Lệnh xóa db_lesson sẽ tự động xóa bản ghi trong bảng LessonDocument do thiết lập cascade
    db.delete(db_lesson)
    db.commit()
    return {"status": "Thành công", "message": f"Đã xóa bài học {lesson_id}"}