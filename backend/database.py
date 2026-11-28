import os
from datetime import datetime
from dotenv import load_dotenv
from sqlalchemy import Column, Date, DateTime, Float, ForeignKey, Integer, String, Text, create_engine
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.declarative import declarative_base
from sqlalchemy.orm import relationship, sessionmaker
from sqlalchemy.pool import NullPool

load_dotenv(os.path.join(os.path.dirname(__file__), ".env"))
DATABASE_URL = os.getenv("DATABASE_URL", "sqlite:///./app_data.db")

# Chuẩn hóa prefix cho SQLAlchemy 2.0 khi dùng Supabase
if DATABASE_URL.startswith("postgres://"):
    DATABASE_URL = DATABASE_URL.replace("postgres://", "postgresql://", 1)

if DATABASE_URL.startswith("sqlite"):
    engine = create_engine(DATABASE_URL, connect_args={"check_same_thread": False})
else:
    engine = create_engine(
        DATABASE_URL,
        poolclass=NullPool,
        connect_args={"prepare_threshold": None},
    )

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


class User(Base):
    __tablename__ = "users"
    id = Column(Integer, primary_key=True, index=True)
    email = Column(String, unique=True, index=True, nullable=False)
    name = Column(String, nullable=True)
    role = Column(String, default="user")
    picture = Column(String, nullable=True)
    created_at = Column(DateTime, default=datetime.now)

    #! Chuỗi học tập (streak): số ngày học liên tiếp, kỷ lục dài nhất, ngày học gần nhất
    current_streak = Column(Integer, default=0)
    longest_streak = Column(Integer, default=0)
    last_active_date = Column(Date, nullable=True)

    #! Quan hệ tự động xóa dữ liệu liên quan khi xóa User
    chat_histories = relationship("ChatHistory", back_populates="user", cascade="all, delete-orphan")
    quiz_histories = relationship("QuizHistory", back_populates="user", cascade="all, delete-orphan")
    flashcard_progresses = relationship("FlashcardProgress", back_populates="user", cascade="all, delete-orphan")

class ChatHistory(Base):
    __tablename__ = "chat_history"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    role = Column(String, nullable=False)
    message = Column(Text, nullable=False)
    timestamp = Column(DateTime, default=datetime.now, index=True)

    user = relationship("User", back_populates="chat_histories")


class Lesson(Base):
    __tablename__ = "lessons"
    id = Column(Integer, primary_key=True, index=True)
    title = Column(String, nullable=False)
    level = Column(String)
    summary = Column(String)
    keywords = Column(String)
    content = Column(Text)
    # Thêm vào trong class Lesson:
    type = Column(String, default="theory") 
    time_limit = Column(Integer, nullable=True) 
    question_count = Column(Integer, nullable=True) 
    quiz_data = Column(Text, nullable=True)
    
    #! Tài liệu đính kèm (PDF/DOCX/PPTX) lưu trên Google Drive - 1 bài học có tối đa 1 tài liệu
    document = relationship(
        "LessonDocument",
        back_populates="lesson",
        uselist=False,
        cascade="all, delete-orphan",
    )


class LessonDocument(Base):
    """
    Tài liệu đính kèm của 1 bài học, được upload lên Google Drive của Admin.
    File thực tế nằm trên Drive; ở đây chỉ lưu lại các link/tham chiếu.
    """
    __tablename__ = "lesson_documents"

    id = Column(Integer, primary_key=True, index=True)
    lesson_id = Column(Integer, ForeignKey("lessons.id", ondelete="CASCADE"), nullable=False, unique=True, index=True)
    file_name = Column(String, nullable=False)
    mime_type = Column(String, nullable=True)
    drive_file_id = Column(String, nullable=False)
    web_view_link = Column(String, nullable=True)     #! Link xem trực tuyến trên Drive
    web_content_link = Column(String, nullable=True)  # !Link tải trực tiếp
    uploaded_at = Column(DateTime, default=datetime.now)

    lesson = relationship("Lesson", back_populates="document")


class QuizHistory(Base):
    __tablename__ = "quiz_history"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    topic = Column(String, nullable=False)
    correct_answers = Column(Integer, nullable=False)
    total_questions = Column(Integer, nullable=False)
    percentage = Column(Float, nullable=False)
    created_at = Column(DateTime, default=datetime.now, index=True)

    user = relationship("User", back_populates="quiz_histories")


class Flashcard(Base):
    __tablename__ = "flashcards"

    id = Column(Integer, primary_key=True, index=True)
    topic = Column(String, nullable=False, index=True)
    word = Column(String, nullable=False, index=True)
    phonetic = Column(String, nullable=True)
    part_of_speech = Column(String, nullable=True)
    meaning = Column(Text, nullable=True)
    example_en = Column(Text, nullable=True)
    example_vi = Column(Text, nullable=True)
    image_url = Column(String, nullable=True)
    image_query = Column(String, nullable=True)
    created_at = Column(DateTime, default=datetime.now, index=True)

    progress_entries = relationship("FlashcardProgress", back_populates="flashcard", cascade="all, delete-orphan")


class FlashcardProgress(Base):
    __tablename__ = "flashcard_progress"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    flashcard_id = Column(Integer, ForeignKey("flashcards.id", ondelete="CASCADE"), nullable=False, index=True)
    status = Column(String, default="new")  #! new | known | learning
    last_reviewed = Column(DateTime, default=datetime.now)

    user = relationship("User", back_populates="flashcard_progresses")
    flashcard = relationship("Flashcard", back_populates="progress_entries")

class SiteSetting(Base):
    __tablename__ = "site_settings"

    key = Column(String, primary_key=True, index=True)
    value = Column(Text, nullable=False)
    updated_at = Column(DateTime, default=datetime.now, onupdate=datetime.now)

def init_db():
    try:
        Base.metadata.create_all(bind=engine)
    except IntegrityError:
        pass

def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()