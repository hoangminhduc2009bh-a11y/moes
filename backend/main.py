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
        
        token_response = requests.post(token_uri, data=payload)
        token_data = token_response.json()
        
        if "error" in token_data:
            raise HTTPException(status_code=400, detail=token_data.get('error_description', 'Xác thực token thất bại.'))
            
        access_token = token_data.get("access_token")
        userinfo_response = requests.get(USERINFO_URL, headers={"Authorization": f"Bearer {access_token}"})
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

        expire = datetime.utcnow() + timedelta(hours=24)
        token_payload = {"user_id": db_user.id, "email": db_user.email, "exp": expire}
        system_token = jwt.encode(token_payload, JWT_SECRET, algorithm=JWT_ALGORITHM)

        user_data = {
            "id": db_user.id,
            "email": db_user.email,
            "name": db_user.name,
            "picture": db_user.picture,
            "role": "admin" if db_user.email in ADMIN_EMAILS else db_user.role
        }
        encoded_user_info = urllib.parse.quote(json.dumps(user_data, ensure_ascii=False))

        is_https = BASE_URL.startswith("https://")
        response = RedirectResponse(url=BASE_URL, status_code=303)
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
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite",
    "gemini-2.0-flash",
]

async def call_gemini_api(payload_body: dict, timeout: float = 35.0) -> str:
    last_error = "Gemini API không phản hồi."
    async with httpx.AsyncClient() as client:
        for model_name in GEMINI_MODELS_FALLBACK:
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent?key={GEMINI_API_KEY}"
            for attempt in range(2):
                try:
                    res = await client.post(url, json=payload_body, timeout=timeout)
                    data = res.json()
                    if res.status_code == 200 and "candidates" in data:
                        return data["candidates"][0]["content"]["parts"][0]["text"].strip()

                    last_error = data.get("error", {}).get("message", f"HTTP {res.status_code}")
                    # Nếu server quá tải (503) hoặc giới hạn tốc độ (429), đợi 1.5s rồi thử lại / đổi model
                    if res.status_code in (429, 503):
                        await asyncio.sleep(1.5)
                        continue
                    break
                except Exception as req_err:
                    last_error = str(req_err)
                    await asyncio.sleep(1.0)

    raise HTTPException(status_code=503, detail=f"Hệ thống AI đang quá tải, vui lòng thử lại sau ít phút ({last_error})")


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
        "Bạn là trợ lý học tiếng Anh thông minh của nền tảng MOES. "
        "QUY TẮC NGÔN NGỮ BẮT BUỘC:\n"
        "- Nếu người dùng nhắn bằng tiếng Việt: trả lời hoàn toàn bằng tiếng Việt (giữ nguyên các ví dụ, từ vựng hoặc mẫu câu tiếng Anh cần minh họa).\n"
        "- Nếu người dùng nhắn bằng tiếng Anh: trả lời hoàn toàn bằng tiếng Anh tự nhiên, rõ ràng.\n"
        "- Nếu người dùng yêu cầu dịch thuật: thực hiện dịch chính xác theo ngôn ngữ được yêu cầu.\n"
        "Luôn giải thích ngữ pháp, từ vựng và sửa lỗi viết mạch lạc, dễ hiểu kèm ví dụ cụ thể."
    )

    contents = []
    for chat in recent_chats:
        contents.append({
            "role": "model" if chat.role == "ai" else "user",
            "parts": [{"text": chat.message}],
        })

    contents.append({"role": "user", "parts": [{"text": user_message}]})

    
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
        quiz_list = json.loads(raw_json_text)
        return {"topic": topic, "total_questions": len(quiz_list), "quiz": quiz_list}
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
    audio: UploadFile = File(...),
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

    audio_bytes = await audio.read()
    if not audio_bytes or len(audio_bytes) < 500:
        raise HTTPException(status_code=400, detail="File ghi âm quá ngắn hoặc không có âm thanh.")

    b64_audio = base64.b64encode(audio_bytes).decode("utf-8")
    mime_type = (audio.content_type or "audio/webm").split(";")[0].strip()
    
    eval_instruction = f"""
    Bạn là giám khảo chấm thi Speaking tiếng Anh (chuẩn THPT Quốc gia & IELTS) cho học sinh Việt Nam.
    - Chế độ bài thi: {"Đọc thành tiếng (Read Aloud)" if mode == "read_aloud" else "Trả lời câu hỏi / Trình bày (Q&A)"}
    - Đề bài / Văn bản gốc: "{prompt_text}"
    - Bài mẫu tham khảo: "{sample_answer}"

    Hãy nghe kỹ đoạn ghi âm của học sinh và trả về DUY NHẤT 1 object JSON sạch với cấu trúc sau:
    {{
        "transcript": "Chép lại chính xác những gì học sinh đã nói bằng tiếng Anh (nếu không nghe rõ ghi '[Không rõ âm thanh]')",
        "score": 8.0,
        "pronunciation_feedback": "Nhận xét chi tiết bằng tiếng Việt về phát âm từng từ (chỉ rõ từ nào phát âm sai/thiếu âm cuối), ngữ điệu, độ trôi chảy và mức độ bám sát đề bài.",
        "improved_answer": "Gợi ý câu trả lời tự nhiên, chuẩn xác hơn bằng tiếng Anh"
    }}
    Lưu ý: "score" là số thực thang điểm từ 0.0 đến 10.0.
    """

    payload_body = {
        "contents": [{
            "role": "user",
            "parts": [
                {"text": eval_instruction},
                {"inlineData": {"mimeType": mime_type, "data": b64_audio}}
            ]
        }],
        "generationConfig": {"response_mime_type": "application/json"}
    }

    try:
        raw_res = await call_gemini_api(payload_body, timeout=45.0)
        start_idx = raw_res.find("{")
        end_idx = raw_res.rfind("}")
        if start_idx != -1 and end_idx != -1:
            return json.loads(raw_res[start_idx:end_idx + 1])
        raise ValueError("JSON không hợp lệ từ AI")
    except HTTPException as http_e:
        raise http_e
    except Exception as e:
        print("❌ Lỗi chấm Speaking AI:", str(e))
        raise HTTPException(status_code=500, detail="Không thể phân tích giọng nói lúc này. Vui lòng thử lại.")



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

@app.get("/api/audio/{drive_file_id}")
def stream_drive_audio(drive_file_id: str, request: Request):
    try:
        if drive_file_id in AUDIO_STREAM_CACHE:
            audio_bytes, mime_type = AUDIO_STREAM_CACHE[drive_file_id]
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
            if len(AUDIO_STREAM_CACHE) > 20:
                AUDIO_STREAM_CACHE.clear()
            AUDIO_STREAM_CACHE[drive_file_id] = (audio_bytes, mime_type)

        total_size = len(audio_bytes)
        range_header = request.headers.get("range")

        if range_header:
            # Xử lý yêu cầu tua (bytes=start-end) của trình duyệt
            range_val = range_header.replace("bytes=", "").strip()
            parts = range_val.split("-")
            start = int(parts[0]) if parts[0] else 0
            end = int(parts[1]) if len(parts) > 1 and parts[1] else total_size - 1
            end = min(end, total_size - 1)
            chunk = audio_bytes[start:end + 1]

            return Response(
                content=chunk,
                status_code=206,
                media_type=mime_type,
                headers={
                    "Content-Range": f"bytes {start}-{end}/{total_size}",
                    "Accept-Ranges": "bytes",
                    "Content-Length": str(len(chunk)),
                    "Cache-Control": "public, max-age=86400",
                },
            )

        return Response(
            content=audio_bytes,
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
    file: Optional[UploadFile] = File(None),
    audio_file: Optional[UploadFile] = File(None),
    admin_id: int = Depends(get_admin_user),
    db: Session = Depends(get_db)
):
    has_main_file = bool(file and file.filename)
    has_audio_file = bool(audio_file and audio_file.filename)

    if not has_main_file and not has_audio_file:
        raise HTTPException(status_code=400, detail="Vui lòng chọn ít nhất 1 file tài liệu hoặc file âm thanh.")

    try:
        upload_res = None
        if has_main_file:
            file_bytes = await file.read()
            validate_upload(file.filename, file.content_type, len(file_bytes))
            upload_res = upload_file_to_drive(file_bytes, file.filename, file.content_type or "application/octet-stream")

        uploaded_audio_url = ""
        if has_audio_file:
            audio_bytes = await audio_file.read()
            validate_upload(audio_file.filename, audio_file.content_type, len(audio_bytes))
            audio_res = upload_file_to_drive(audio_bytes, audio_file.filename, audio_file.content_type or "audio/mpeg")
            uploaded_audio_url = f"/api/audio/{audio_res['drive_file_id']}"
            if not upload_res:
                upload_res = audio_res
    except DriveServiceError as d_err:
        raise HTTPException(status_code=400, detail=str(d_err))
    
    quiz_data_json = None
    actual_question_count = question_count

    if lesson_type in ("exercise", "placement", "skill_practice", "assessment", "thptqg"):
        main_ext = os.path.splitext(file.filename or "")[1].lower() if has_main_file else ""
        is_main_audio = has_main_file and (
            (file.content_type and file.content_type.startswith("audio/"))
            or main_ext in (".mp3", ".wav", ".m4a", ".ogg")
        )
        if is_main_audio or (not has_main_file and has_audio_file):
            direct_url = uploaded_audio_url or f"/api/audio/{upload_res['drive_file_id']}"
            default_listening = [{
                "type": "listening",
                "audio_url": direct_url,
                "transcript": "",
                "max_plays": 2
            }]
            quiz_data_json = json.dumps(default_listening, ensure_ascii=False)
            actual_question_count = 0
        else:
            extracted_text = ""
            try:
                if main_ext == ".pdf":
                    pdf_reader = PyPDF2.PdfReader(io.BytesIO(file_bytes))
                    for page in pdf_reader.pages:
                        extracted_text += (page.extract_text() or "") + "\n"
                elif main_ext == ".docx":
                    doc = docx.Document(io.BytesIO(file_bytes))
                    for para in doc.paragraphs:
                        line_parts = []
                        for run in para.runs:
                            txt = run.text or ""
                            if not txt:
                                continue

                            is_marked = False
                            try:
                                if run.font.highlight_color is not None:
                                    is_marked = True
                            except ValueError:
                                pass

                            rPr = run._r.rPr
                            if rPr is not None and not is_marked:
                                xml_str = rPr.xml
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

                            # Bọc trực tiếp phương án được tô sáng để không bị nhầm với các đáp án cùng dòng
                            if is_marked and txt.strip():
                                line_parts.append(f" [[HIGHLIGHTED_ANSWER: {txt.strip()}]] ")
                            else:
                                line_parts.append(txt)

                        full_line = "".join(line_parts).strip()
                        if full_line:
                            extracted_text += full_line + "\n"

                    for table in doc.tables:
                        for row in table.rows:
                            extracted_text += " | ".join(cell.text.strip() for cell in row.cells) + "\n"
                else:
                    raise HTTPException(status_code=400, detail="Định dạng đề bài chỉ hỗ trợ .pdf hoặc .docx (nếu là file .doc cũ hãy lưu lại thành .docx).")
            except HTTPException:
                raise
            except Exception as parse_err:
                print("❌ Lỗi đọc nội dung file:", repr(parse_err))
                raise HTTPException(status_code=400, detail=f"Không thể đọc file '{file.filename}': {str(parse_err)}")

            if not extracted_text.strip():
                raise HTTPException(status_code=400, detail="File không có nội dung văn bản.")

            base_rules = """
            QUY TẮC BẮT BUỘC:
            1. Trích xuất nguyên văn toàn bộ hướng dẫn từng phần (Part 1, Part 2...), câu hỏi, các lựa chọn (A/B/C/D hoặc True/False) và kịch bản bài nghe (nếu có). Không tự bịa thêm câu hỏi mới.
            2. Về đáp án ("correct_answer"):
               - Nếu một lựa chọn có gắn thẻ `[[HIGHLIGHTED_ANSWER: ...]]`, đó CHẮC CHẮN là đáp án đúng của câu hỏi đó (tuyệt đối ưu tiên theo thẻ đánh dấu này, bỏ qua thẻ `[[HIGHLIGHTED_ANSWER: ...]]` khi xuất chuỗi ra JSON).
               - Chỉ khi cả câu không có thẻ `[[HIGHLIGHTED_ANSWER: ...]]` và không có bảng Answer Key cuối file thì bạn mới tự giải.
            3. Với câu trắc nghiệm (kể cả 2 lựa chọn True/False hay 3-4 lựa chọn A/B/C/D), "correct_answer" PHẢI khớp chính xác từng ký tự với 1 phần tử trong mảng "options" (ví dụ: "A. True" hoặc "B. False").
            4. Luôn viết giải thích kiến thức tiếng Việt ngắn gọn, rõ ràng (từ vựng/ngữ cảnh/cấu trúc) lý giải vì sao đáp án đó đúng vào trường "explanation", KHÔNG viết "Đáp án đã được đánh dấu trong tài liệu".
            5. Chỉ trả về JSON Array hợp lệ.
            """

            if exercise_type == "listening":
                prompt = f"""
                {base_rules}
                Đây là đề bài nghe (Listening) có thể gồm nhiều phần (Part 1, Part 2...) với các dạng câu khác nhau (True/False, trắc nghiệm A/B/C/D, hoặc điền từ/trả lời ngắn).
                Hãy trích xuất theo đúng thứ tự trong tài liệu:
                [
                    {{"type": "listening", "audio_url": "", "transcript": "Nguyên văn bài nghe/hội thoại (nếu có trong file, không có thì để chuỗi rỗng)", "max_plays": 2}},
                    {{"type": "passage", "content": "Tiêu đề & hướng dẫn của từng phần (VD: Part one: You will hear...)"}},
                    {{"type": "question", "question": "Nguyên văn câu hỏi trắc nghiệm hoặc True/False", "options": ["A. True", "B. False"], "correct_answer": "A. True", "explanation": "Giải thích tiếng Việt"}},
                    {{"type": "writing", "question": "Nguyên văn câu hỏi điền từ / trả lời ngắn (nếu câu đó không có các lựa chọn A/B/C)", "correct_answer": "Từ/cụm từ đáp án đúng", "explanation": "Giải thích tiếng Việt"}}
                ]
                Nội dung tài liệu:
                {extracted_text[:30000]}
                """
            elif exercise_type == "speaking":
                prompt = f"""
                {base_rules}
                Trích xuất các đề bài luyện nói (đọc thành tiếng hoặc trả lời câu hỏi) kèm bài mẫu:
                [
                    {{"type": "speaking", "mode": "qa", "prompt": "Nguyên văn yêu cầu/câu hỏi nói", "sample_answer": "Câu trả lời mẫu tiếng Anh", "explanation": "Gợi ý từ vựng & cấu trúc"}}
                ]
                Nội dung tài liệu:
                {extracted_text[:30000]}
                """
            elif exercise_type == "reading":
                prompt = f"""
                {base_rules}
                Trích xuất đoạn văn đọc hiểu và toàn bộ câu hỏi kèm đáp án:
                [
                    {{"type": "passage", "content": "Nguyên văn đoạn văn đọc hiểu"}},
                    {{"type": "question", "question": "Nguyên văn câu hỏi", "options": ["A. ...", "B. ...", "C. ...", "D. ..."], "correct_answer": "Chuỗi khớp 1 lựa chọn", "explanation": "Giải thích tiếng Việt"}}
                ]
                Nội dung tài liệu:
                {extracted_text[:30000]}
                """
            elif exercise_type == "writing":
                prompt = f"""
                {base_rules}
                Trích xuất toàn bộ câu hỏi tự luận / viết lại câu kèm đáp án:
                [
                    {{"type": "writing", "question": "Nguyên văn câu hỏi hoặc câu gốc", "correct_answer": "Đáp án đúng lấy từ file", "explanation": "Giải thích cấu trúc tiếng Việt"}}
                ]
                Nội dung tài liệu:
                {extracted_text[:30000]}
                """
            else:
                prompt = f"""
                {base_rules}
                Trích xuất toàn bộ câu hỏi trắc nghiệm (4 đáp án hoặc True/False) kèm đáp án:
                [
                    {{"type": "question", "question": "Nguyên văn câu hỏi", "options": ["A. ...", "B. ...", "C. ...", "D. ..."], "correct_answer": "Chuỗi khớp 1 lựa chọn", "explanation": "Giải thích tiếng Việt"}}
                ]
                Nội dung tài liệu:
                {extracted_text[:30000]}
                """

            payload_body = {
                "contents": [{"role": "user", "parts": [{"text": prompt}]}],
                "generationConfig": {"response_mime_type": "application/json"},
            }

            try:
                raw_json = await call_gemini_api(payload_body, timeout=60.0)
                parsed_items = json.loads(raw_json)

                # Tự động gắn link file MP3/WAV vừa upload vào khối listening
                if uploaded_audio_url:
                    has_listening_block = False
                    for item in parsed_items:
                        if item.get("type") == "listening":
                            item["audio_url"] = uploaded_audio_url
                            has_listening_block = True
                    if not has_listening_block:
                        parsed_items.insert(0, {
                            "type": "listening",
                            "audio_url": uploaded_audio_url,
                            "transcript": "",
                            "max_plays": 2
                        })

                quiz_data_json = json.dumps(parsed_items, ensure_ascii=False)
                actual_question_count = sum(1 for item in parsed_items if item.get("type") not in ("passage", "listening"))
            except HTTPException as http_e:
                raise http_e
            except Exception as e:
                print("❌ Lỗi trích xuất đề từ file:", str(e))
                raise HTTPException(status_code=500, detail="Lỗi khi trích xuất câu hỏi từ file.")

    db_lesson = Lesson(
        title=title,
        level=level,
        summary=summary,
        keywords=keywords,
        content="",
        type=lesson_type,
        time_limit=time_limit,
        question_count=actual_question_count,
        quiz_data=quiz_data_json
    )
    db.add(db_lesson)
    db.commit()
    db.refresh(db_lesson)

    if upload_res:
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

    return {"status": "Thành công", "message": "Bài học/Bài tập đã được tạo!", "lesson_id": db_lesson.id}


@app.put("/api/lessons/{lesson_id}")
async def update_lesson(
    lesson_id: int,
    title: str = Form(...),
    level: str = Form(...),
    summary: str = Form(""),
    keywords: str = Form(""),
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