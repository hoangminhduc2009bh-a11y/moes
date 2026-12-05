//! ==========================================
//! CONFIG & CÁC BIẾN TOÀN CỤC
//! ==========================================
const API_BASE = typeof CONFIG !== 'undefined'
    ? CONFIG.API_BASE
    : (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1"
        ? "http://localhost:8000"
        : window.location.origin);

let currentFlashcards = [];
let currentFlashcardIndex = 0;
let currentFlashcardTopic = "";
let currentFlashcardProgress = {};
let allTopicFlashcards = [];
let currentFlashcardFilter = "all";
let exerciseTimerInterval = null;
let editingQuizItems = [];
let pendingExerciseSession = null;

const MOES_GRADES = [
    { id: "lop-10", label: "Lớp 10", icon: "📗" },
    { id: "lop-11", label: "Lớp 11", icon: "📘" },
    { id: "lop-12", label: "Lớp 12", icon: "📙" }
];

const THEORY_SUBS = [
    { id: "vocab", label: "Từ vựng", icon: "🔤" },
    { id: "grammar", label: "Ngữ pháp", icon: "📐" }
];

const SKILL_SUBS = [
    { id: "reading", label: "Reading", icon: "📖" },
    { id: "speaking", label: "Speaking", icon: "🎙️" },
    { id: "listening", label: "Listening", icon: "🎧" },
    { id: "writing", label: "Writing", icon: "✍️" }
];

const THPTQG_SUBS = [
    { id: "mock-test", label: "Đề luyện thi THPTQG", icon: "🎓" }
];

const TEST_SKILL_SUBS = [
    { id: "listening", label: "Listening", icon: "🎧" },
    { id: "language-reading", label: "Language & Reading", icon: "📖" },
    { id: "writing", label: "Writing", icon: "✍️" },
    { id: "speaking", label: "Speaking", icon: "🎙️" }
];

let cachedAllLessons = [];
let activeTreeState = { section: null, gradeId: null, subId: null };
let activeMediaRecorder = null;
let speakingRecordings = {};
let isSubmittingExercise = false;
let currentActiveExerciseLesson = null;

const AI_QUIZ_TOPICS_BY_LEVEL = {
    "Elementary": [
        "Present Simple & Present Continuous",
        "Past Simple (Regular & Irregular Verbs)",
        "Countable & Uncountable Nouns (Some/Any)",
        "Prepositions of Time & Place (In/On/At)",
        "Basic Daily Routine & Family Vocabulary"
    ],
    "Pre-Intermediate": [
        "Present Perfect vs Past Simple",
        "Future Forms (Will vs Be going to)",
        "First & Second Conditionals",
        "Modal Verbs (Must, Have to, Should, Might)",
        "Comparatives & Superlatives"
    ],
    "Intermediate": [
        "Passive Voice & Causative Forms",
        "Relative Clauses (Defining & Non-defining)",
        "Reported Speech & Verb Patterns",
        "Third Conditional & Mixed Conditionals",
        "Common Phrasal Verbs & Collocations"
    ]
};

//! ==========================================
//! 1. CHUẨN HÓA TOKEN & COOKIE
//! ==========================================
function getCookie(name) {
    const value = `; ${document.cookie}`;
    const parts = value.split(`; ${name}=`);
    if (parts.length === 2) return parts.pop().split(';').shift();
    return null;
}

function getCleanToken() {
    let rawToken = localStorage.getItem('access_token') || localStorage.getItem('token') || getCookie('access_token') || "";
    let token = String(rawToken).trim();

    if (token.startsWith('Bearer ')) token = token.replace('Bearer ', '');
    if (token.startsWith('"')) token = token.substring(1);
    if (token.endsWith('"')) token = token.substring(0, token.length - 1);
    return token.trim();
}

function escapeHtml(str) {
    if (!str) return "";
    return String(str)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

function sanitizeHtml(dirtyHtml) {
    if (!dirtyHtml) return "";
    const tpl = document.createElement("template");
    tpl.innerHTML = String(dirtyHtml);
    tpl.content.querySelectorAll("script, iframe, object, embed, form, meta, link, base").forEach(el => el.remove());
    tpl.content.querySelectorAll("*").forEach(el => {
        Array.from(el.attributes).forEach(attr => {
            const name = attr.name.toLowerCase();
            const val = attr.value.trim().toLowerCase();
            if (name.startsWith("on") || ((name === "href" || name === "src") && val.startsWith("javascript:"))) {
                el.removeAttribute(attr.name);
            }
        });
    });
    return tpl.innerHTML;
}

function formatExamRichText(str) {
    if (!str) return "";
    return escapeHtml(str)
        .replace(/&lt;u&gt;(.*?)&lt;\/u&gt;/gi, '<u style="text-decoration-thickness: 2px; text-underline-offset: 3px; font-weight: 700;">$1</u>')
        .replace(/\[\[U\]\](.*?)\[\[\/U\]\]/g, '<u style="text-decoration-thickness: 2px; text-underline-offset: 3px; font-weight: 700;">$1</u>');
}

//! ==========================================
//! CHẾ ĐỘ SÁNG / TỐI (LIGHT & DARK THEME)
//! ==========================================

function syncThemeButtonIcon() {
    const currentTheme = document.documentElement.getAttribute('data-theme') || 'light';
    const btn = document.getElementById('theme-toggle-btn');
    if (btn) {
        btn.innerText = currentTheme === 'dark' ? '☀️' : '🌙';
        btn.title = currentTheme === 'dark' ? 'Chuyển sang Chế độ Sáng' : 'Chuyển sang Chế độ Tối';
    }
}

function toggleTheme() {
    const currentTheme = document.documentElement.getAttribute('data-theme') || 'light';
    const nextTheme = currentTheme === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', nextTheme);
    localStorage.setItem('moes_theme', nextTheme);
    syncThemeButtonIcon();
}

//! ==========================================
//! 2. TẢI VÀ CHUYỂN ĐỔI BÀI HỌC
//! ==========================================

async function switchLessonView(lessonId) {
    if (exerciseTimerInterval) {
        clearInterval(exerciseTimerInterval);
    }

    const menuItems = document.querySelectorAll('.menu-item');
    menuItems.forEach(item => item.classList.remove('active'));

    const currentLi = document.querySelector(`.menu-item[data-id="${lessonId}"]`);
    if (currentLi) currentLi.classList.add('active');

    const viewport = document.getElementById('lesson-viewport') || document.getElementById('lessonDetailContent');
    if (!viewport) return;
    viewport.classList.remove('bare-canvas');

    closeSidebarExplicitly();

    if (lessonId === 'all') {
        await renderHomeDashboard(viewport);
        return;
    }

    try {
        const response = await fetch(`${API_BASE}/api/lessons/${lessonId}`);
        let lesson;

        if (response.ok) {
            lesson = await response.json();
        } else {
            const resAll = await fetch(`${API_BASE}/api/lessons`);
            const allLessons = await resAll.json();
            lesson = allLessons.find(l => Number(l.id) === Number(lessonId));
        }

        if (lesson) {
            const isAdmin = isCurrentUserAdmin();
            const sec = getLessonSection(lesson);
            const grd = normalizeLessonCategory(lesson.level);
            const sub = getLessonSubCategory(lesson, sec);
            activeTreeState = { section: sec, gradeId: grd, subId: sub };
            restoreActiveTreeNodes();


            if (isInteractiveExerciseLesson(lesson)) {
                let parsedItems = [];
                try { parsedItems = JSON.parse(lesson.quiz_data || "[]"); } catch (e) {}

                if (Array.isArray(parsedItems) && parsedItems.length > 0) {
                    renderExerciseLobby(lesson, viewport, isAdmin);
                    return;
                }

                // Nếu là chuyên đề ngữ pháp cũ chưa bóc câu hỏi từ file
                const isVocabTopic = String(lesson.keywords || "").toLowerCase().trim() === "vocab";
                viewport.innerHTML = `
                    <div class="exam-lobby-wrapper">
                        <div class="exam-lobby-header">
                            <div class="exam-lobby-badge">${isVocabTopic ? '🔤 Chuyên đề Từ vựng • Bài tập luyện tập' : '📐 Chuyên đề Ngữ pháp • Bài tập luyện tập'}</div>
                            <h1 class="exam-lobby-title">${escapeHtml(lesson.title)}</h1>
                        </div>
                        <div class="exam-lobby-body" style="text-align:center;">
                            <p style="color:var(--text-muted); margin-bottom:1.25rem;">
                                Đề bài này chưa được bóc tách thành câu hỏi tương tác.
                            </p>
                            ${isAdmin ? `
                                <button class="btn btn-primary" onclick="convertGrammarFileToExercise(${lesson.id})">
                                    🤖 Bóc file thành bài tập ngay
                                </button>
                            ` : `<button class="btn btn-secondary" onclick="switchLessonView('all')">← Quay lại Trang chủ</button>`}
                        </div>
                    </div>
                `;
                return;
            }

            let adminActionsHtml = "";
            if (isAdmin) {
                adminActionsHtml = `
                    <div style="display: flex; gap: 6px; flex-shrink: 0;">
                        <button class="btn btn-sm" style="background-color: var(--warning); color: #fff;" onclick="showEditForm(${lesson.id})">✏️ Sửa</button>
                        <button class="btn btn-sm btn-danger" onclick="deleteLesson(${lesson.id})">🗑️ Xóa</button>
                    </div>
                `;
            }

            let attachmentHtml = "";
            if (lesson.document) {
                attachmentHtml = `
                    <div class="themed-panel-box" style="margin-top:20px;">
                        <h3 style="margin-top:0; color:var(--text-main);">📎 Tài liệu đính kèm</h3>
                        <p style="word-break: break-all; color:var(--text-secondary);">${escapeHtml(lesson.document.file_name)}</p>
                        <div style="display:flex; gap:10px; margin-top:10px; flex-wrap: wrap;">
                            <a href="${lesson.document.web_view_link}" target="_blank" rel="noopener noreferrer" class="btn btn-primary" style="text-decoration:none;">
                                👁️ Xem trực tuyến
                            </a>
                            <a href="${lesson.document.web_content_link}" target="_blank" rel="noopener noreferrer" class="btn btn-success" style="text-decoration:none;">
                                📥 Tải file về
                            </a>
                        </div>
                    </div>
                `;
            }

            const bodyHtml = lesson.content && lesson.content.trim()
                ? `<div id="dynamic-content-area" style="color:var(--text-main); line-height:1.65;">${sanitizeHtml(lesson.content)}</div>`
                : lesson.document
                ? `<p style="color:var(--text-muted);">Bài học này sử dụng tài liệu đính kèm bên dưới.</p>`
                : `<p style="color:var(--text-muted);">Bài học chưa có nội dung.</p>`;

            viewport.innerHTML = `
                <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; flex-wrap: wrap; margin-bottom: 15px;">
                    <h1 style="margin:0;">${escapeHtml(lesson.title)}</h1>
                    ${adminActionsHtml}
                </div>
                <p style="color: var(--text-muted); font-size: 0.9rem;"><b>Phân loại:</b> Bài học Ngữ pháp | <b>Trình độ:</b> ${escapeHtml(lesson.level) || 'Mọi cấp độ'}</p>
                <blockquote class="themed-quote-box">
                    <b>Tóm tắt:</b> ${escapeHtml(lesson.summary) || 'Chưa có tóm tắt'}
                </blockquote>
                <hr class="themed-divider">
                ${bodyHtml}
                ${attachmentHtml}
            `;
        } else {
            viewport.innerHTML = `<p style="color:var(--danger)">❌ Không tìm thấy bài học ID ${lessonId}.</p>`;
        }
    } catch (error) {
        console.error("Lesson pipeline crash:", error);
        viewport.innerHTML = `<p style="color:var(--danger)">⚠️ Lỗi kết nối đồng bộ kho dữ liệu bài học.</p>`;
    }
}

async function convertGrammarFileToExercise(lessonId) {
    const token = getCleanToken();
    const viewport = document.getElementById("lesson-viewport");
    if (viewport) {
        viewport.innerHTML = `<div style="text-align:center; padding:3rem; color:var(--primary);">🤖 Đang bóc tách câu hỏi bài tập từ file chuyên đề...</div>`;
    }
    const fd = new FormData();
    fd.append("exercise_type", "mixed");
    try {
        const res = await fetch(`${API_BASE}/api/lessons/${lessonId}/retry-extract`, {
            method: "POST",
            headers: { "Authorization": `Bearer ${token}` },
            body: fd
        });
        if (!res.ok) throw new Error("Không thể bóc bài tập từ file.");
        await switchLessonView(lessonId);
    } catch (e) {
        alert("❌ " + e.message);
    }
}


let cachedHomeIntro = {
    title: "Chào mừng đến với MOES — Nền tảng học Tiếng Anh thông minh cùng AI",
    subtitle: "Lộ trình cá nhân hóa, luyện đề chuẩn cấu trúc, học từ vựng qua Flashcard trực quan và trợ lý AI giải đáp 24/7.",
    overview: "MOES giúp bạn hệ thống hóa toàn bộ kiến thức Ngữ pháp, mở rộng vốn Từ vựng theo chủ đề và rèn luyện kỹ năng làm bài thi qua hệ thống đề tự động chấm điểm."
};

async function renderHomeDashboard(viewport) {
    const isAdmin = isCurrentUserAdmin();
    const token = getCleanToken();

    viewport.innerHTML = `<div style="text-align:center; padding:3rem; color:var(--text-muted);">Đang tải không gian Trang chủ...</div>`;

    try {
        const [introRes, lessonsRes, topicsRes, historyRes] = await Promise.all([
            fetch(`${API_BASE}/api/settings/home`).catch(() => null),
            fetch(`${API_BASE}/api/lessons`).catch(() => null),
            fetch(`${API_BASE}/api/flashcards/topics`).catch(() => null),
            token ? fetch(`${API_BASE}/api/ai/quiz/history`, { headers: { 'Authorization': `Bearer ${token}` } }).catch(() => null) : Promise.resolve(null)
        ]);

        if (introRes && introRes.ok) cachedHomeIntro = await introRes.json();
        const allLessons = (lessonsRes && lessonsRes.ok) ? await lessonsRes.json() : [];
        const flashcardTopics = (topicsRes && topicsRes.ok) ? await topicsRes.json() : [];
        const quizHistory = (historyRes && historyRes.ok) ? await historyRes.json() : [];

        const theories = allLessons.filter(l => !isTestLessonType(l.type));
        const exercises = allLessons.filter(l => isTestLessonType(l.type));

        const completedCount = quizHistory.length;
        const totalAvailable = Math.max(exercises.length + theories.length, 1);
        const progressPercent = Math.min(100, Math.round((completedCount / totalAvailable) * 100));
        const avgScore = quizHistory.length > 0
            ? Math.round(quizHistory.reduce((acc, item) => acc + (item.percentage || 0), 0) / quizHistory.length)
            : 0;

        const adminEditBtn = isAdmin
            ? `<button class="btn" style="background:rgba(255,255,255,0.2); color:#fff; border:1px solid rgba(255,255,255,0.35);" onclick="openEditHomeIntroModal()">✏️ Chỉnh sửa giới thiệu</button>`
            : "";

        const recommendedLessonsHtml = allLessons.slice(0, 4).map(item => `
         <div class="home-rec-item" onclick="switchLessonView(${item.id})">
             <div style="min-width:0;">
                 <div style="font-weight:700; font-size:0.9rem; color:var(--text-main); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
                     ${isTestLessonType(item.type) ? '📝' : '📘'} ${escapeHtml(item.title)}
                 </div>
                 <div style="font-size:0.78rem; color:var(--text-muted); margin-top:2px;">
                     ${isTestLessonType(item.type) ? `Đề luyện tập • ${item.time_limit || 15} phút` : `Chuyên đề • ${escapeHtml(item.level || 'Tổng hợp')}`}
                 </div>
             </div>
             <span style="color:var(--primary); font-weight:700; font-size:0.82rem; flex-shrink:0;">Học ngay →</span>
         </div>
     `).join('') || `<div style="color:var(--text-muted); font-size:0.85rem;">Chưa có bài học nào được đăng tải.</div>`;

        const recentHistoryHtml = quizHistory.slice(0, 3).map(h => `
            <div class="home-history-item" style="padding:8px 10px; font-size:0.84rem;">
                <span style="font-weight:600; color:var(--text-main); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:65%;">✅ ${escapeHtml(h.topic)}</span>
                <span style="font-weight:700; color:${h.percentage >= 70 ? 'var(--success)' : 'var(--warning)'};">${h.correct_answers}/${h.total_questions} (${h.percentage}%)</span>
            </div>
        `).join('') || `<div style="color:var(--text-muted); font-size:0.84rem;">Bạn chưa hoàn thành bài luyện tập nào. Hãy bắt đầu với một đề gợi ý bên cạnh nhé!</div>`;

        viewport.innerHTML = `
            <div class="home-hero-card">
                <div class="home-hero-top">
                    <span class="home-hero-badge">🚀 MY ONLINE ENGLISH STUDY</span>
                    ${adminEditBtn}
                </div>
                <h1 class="home-hero-title">${escapeHtml(cachedHomeIntro.title)}</h1>
                <p class="home-hero-subtitle">${escapeHtml(cachedHomeIntro.subtitle)}</p>
                <div class="home-hero-overview">
                    <div style="font-weight:700; margin-bottom:4px; color:#fde047;">📌 Tổng quan nền tảng</div>
                    <div>${escapeHtml(cachedHomeIntro.overview)}</div>
                </div>
            </div>

            <div class="home-section-title">
                <span>⚡ Các tính năng nổi bật</span>
            </div>
            <div class="home-features-grid">
                <div class="home-feature-card" onclick="showFlashcardView()">
                    <div class="home-feature-icon" style="background:var(--primary-soft); color:var(--primary);">🗂️</div>
                    <div style="font-weight:700; font-size:0.95rem;">Flashcard Từ vựng AI</div>
                    <div style="font-size:0.82rem; color:var(--text-muted); line-height:1.45;">Tạo bộ thẻ từ vựng kèm phiên âm IPA, hình ảnh minh họa và lưu tiến độ thuộc bài.</div>
                </div>
                <div class="home-feature-card" onclick="showCustomQuizView()">
                    <div class="home-feature-icon" style="background:var(--success-soft); color:var(--success);">✨</div>
                    <div style="font-weight:700; font-size:0.95rem;">Tự tạo bài tập AI</div>
                    <div style="font-size:0.82rem; color:var(--text-muted); line-height:1.45;">Tự chọn chủ đề, trình độ và số câu hỏi để AI thiết kế đề luyện tập tức thì.</div>
                </div>
                <div class="home-feature-card" onclick="toggleGradeFolderOnly('skills', 'lop-10'); document.querySelector('aside')?.classList.add('sidebar-active');">
                    <div class="home-feature-icon" style="background:var(--warning-soft); color:var(--warning);">📝</div>
                    <div style="font-weight:700; font-size:0.95rem;">Luyện tập 4 Kỹ năng</div>
                    <div style="font-size:0.82rem; color:var(--text-muted); line-height:1.45;">Luyện nghe, nói, đọc, viết phân theo từng khối lớp kèm chấm điểm tự động.</div>
                </div>
                <div class="home-feature-card" onclick="toggleAISidebar()">
                    <div class="home-feature-icon" style="background:rgba(168, 85, 247, 0.16); color:#a855f7;">🤖</div>
                    <div style="font-weight:700; font-size:0.95rem;">Trợ lý Gia sư AI</div>
                    <div style="font-size:0.82rem; color:var(--text-muted); line-height:1.45;">Giải đáp thắc mắc ngữ pháp, dịch thuật và phân tích cấu trúc câu mọi lúc.</div>
                </div>
            </div>

            <div class="home-two-col">
                <div class="home-panel-box">
                    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
                        <h3 style="margin:0; font-size:1.02rem; color:var(--text-main);">🎯 Đề cử học tập cho bạn</h3>
                        <span style="font-size:0.78rem; color:var(--primary); font-weight:600;">${flashcardTopics.length} bộ từ vựng</span>
                    </div>
                    <div style="display:flex; flex-direction:column; gap:8px;">
                        ${recommendedLessonsHtml}
                    </div>
                </div>

                <div class="home-panel-box">
                    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
                        <h3 style="margin:0; font-size:1.02rem; color:var(--text-main);">📈 Lộ trình đã học</h3>
                        <button class="btn btn-sm btn-secondary" onclick="showProfileView()">Chi tiết</button>
                    </div>
                    <div style="display:flex; gap:12px; margin:10px 0;">
                        <div class="home-stat-mini">
                            <div style="font-size:1.25rem; font-weight:800; color:var(--primary);">${completedCount}</div>
                            <div style="font-size:0.75rem; color:var(--text-muted);">Bài đã hoàn thành</div>
                        </div>
                        <div class="home-stat-mini">
                            <div style="font-size:1.25rem; font-weight:800; color:var(--success);">${avgScore}%</div>
                            <div style="font-size:0.75rem; color:var(--text-muted);">Độ chính xác TB</div>
                        </div>
                    </div>
                    <div style="font-size:0.8rem; color:var(--text-secondary); display:flex; justify-content:space-between;">
                        <span>Tiến độ chương trình</span>
                        <b>${progressPercent}%</b>
                    </div>
                    <div class="roadmap-progress-bar">
                        <div class="roadmap-progress-fill" style="width:${progressPercent}%;"></div>
                    </div>
                    <div style="font-size:0.82rem; font-weight:700; color:var(--text-secondary); margin:12px 0 6px 0;">Hoạt động gần đây:</div>
                    <div style="display:flex; flex-direction:column; gap:6px;">
                        ${recentHistoryHtml}
                    </div>
                </div>
            </div>
        `;
    } catch (err) {
        console.error("Lỗi tải trang chủ:", err);
        viewport.innerHTML = `<div style="color:var(--danger); padding:1.5rem;">⚠️ Không thể tải dữ liệu Trang chủ.</div>`;
    }
}

function openEditHomeIntroModal() {
    if (!isCurrentUserAdmin()) return;
    const overlay = document.createElement("div");
    overlay.className = "admin-modal-overlay";
    overlay.id = "edit-home-intro-modal";
    overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };

    overlay.innerHTML = `
        <div class="admin-modal">
            <div class="admin-modal-header">
                <h3 style="margin:0; font-size:1.05rem;">✏️ Chỉnh sửa Giới thiệu & Tổng quan Trang chủ</h3>
                <button class="close-sidebar-btn" onclick="document.getElementById('edit-home-intro-modal')?.remove()">✕</button>
            </div>
            <div class="admin-modal-body">
                <div class="form-group">
                    <label>Tiêu đề chính (Banner)</label>
                    <input type="text" id="intro-edit-title" class="form-control" value="${escapeHtml(cachedHomeIntro.title)}">
                </div>
                <div class="form-group">
                    <label>Mô tả ngắn (Subtitle)</label>
                    <textarea id="intro-edit-subtitle" class="form-control" rows="2">${escapeHtml(cachedHomeIntro.subtitle)}</textarea>
                </div>
                <div class="form-group">
                    <label>Nội dung Tổng quan & Giới thiệu Web</label>
                    <textarea id="intro-edit-overview" class="form-control" rows="5">${escapeHtml(cachedHomeIntro.overview)}</textarea>
                </div>
                <div style="display:flex; justify-content:flex-end; gap:8px;">
                    <button class="btn btn-secondary" onclick="document.getElementById('edit-home-intro-modal')?.remove()">Hủy</button>
                    <button class="btn btn-success" id="btn-save-home-intro" onclick="saveHomeIntroChanges()">💾 Lưu nội dung</button>
                </div>
            </div>
        </div>
    `;
    document.body.appendChild(overlay);
}

async function saveHomeIntroChanges() {
    const token = getCleanToken();
    const title = document.getElementById("intro-edit-title")?.value.trim();
    const subtitle = document.getElementById("intro-edit-subtitle")?.value.trim();
    const overview = document.getElementById("intro-edit-overview")?.value.trim();

    const btn = document.getElementById("btn-save-home-intro");
    if (btn) { btn.disabled = true; btn.innerText = "Đang lưu..."; }

    try {
        const res = await fetch(`${API_BASE}/api/settings/home`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`
            },
            body: JSON.stringify({ title, subtitle, overview })
        });
        if (res.ok) {
            const result = await res.json();
            cachedHomeIntro = result.data;
            document.getElementById("edit-home-intro-modal")?.remove();
            switchLessonView('all');
        } else {
            alert("⚠️ Không thể lưu thay đổi.");
        }
    } catch (e) {
        alert("❌ Lỗi kết nối máy chủ.");
    } finally {
        if (btn) { btn.disabled = false; btn.innerText = "💾 Lưu nội dung"; }
    }
}

//! Dom Loaded Init


document.addEventListener("DOMContentLoaded", function () {
    syncThemeButtonIcon();
    
    if (window.innerWidth >= 1024 && localStorage.getItem('moes_sidebar_collapsed') === 'true') {
        document.body.classList.add('sidebar-collapsed');
    }
    syncSidebarEdgeIcon();
    try {
        const tokenFromCookie = getCookie('access_token');
        let userFromCookie = getCookie('user_info');

        if (tokenFromCookie) {
            localStorage.setItem('access_token', tokenFromCookie);
        }

        if (userFromCookie && userFromCookie !== "undefined" && userFromCookie !== "null") {
            try {
                let decodedUser = decodeURIComponent(userFromCookie).trim();
                if (decodedUser.startsWith('"')) decodedUser = decodedUser.substring(1);
                if (decodedUser.endsWith('"')) decodedUser = decodedUser.substring(0, decodedUser.length - 1);
                localStorage.setItem('user_info', JSON.stringify(JSON.parse(decodedUser.trim())));
            } catch (error) {
                console.error("❌ Chuỗi cookie user_info lỗi:", error);
                localStorage.removeItem('user_info');
            }
        }
    } catch (globalError) {
        console.error("❌ Lỗi DOMContentLoaded:", globalError);
    }

    const mainContentArea = document.querySelector('.main-content');
    if (mainContentArea) {
        mainContentArea.addEventListener('click', (e) => {
            if (e.target.closest('#sidebar-toggle')) return;
            closeSidebarExplicitly();
        });
    }

    document.addEventListener('mousemove', (e) => {
        const hoverZone = document.getElementById('ai-hover-zone');
        const sidebar = document.getElementById('ai-sidebar-panel');
        if (!hoverZone || (sidebar && sidebar.classList.contains('open'))) return;

        const distX = window.innerWidth - e.clientX;
        const distY = window.innerHeight - e.clientY;
        const isNearCorner = distX < 180 && distY < 160;
        hoverZone.classList.toggle('is-near', isNearCorner);
    });

    setTimeout(() => {
        syncThemeButtonIcon();
        checkLoginStatus();
        switchLessonView('all');
        loadSidebarLessons();
    }, 100);
});

function syncSidebarEdgeIcon() {
    const edgeBtn = document.getElementById('sidebar-edge-btn');
    if (!edgeBtn) return;
    const isCollapsed = document.body.classList.contains('sidebar-collapsed');
    edgeBtn.innerText = isCollapsed ? '▶' : '◀';
    edgeBtn.title = isCollapsed ? 'Mở thanh công cụ' : 'Thu gọn thanh công cụ';
}

function toggleSidebar(event) {
    if (event) event.stopPropagation();

    // Trên máy tính (>= 1024px): thu gọn / mở rộng mượt mà và đẩy rộng nội dung chính
    if (window.innerWidth >= 1024) {
        const isCollapsed = document.body.classList.toggle('sidebar-collapsed');
        localStorage.setItem('moes_sidebar_collapsed', String(isCollapsed));
        syncSidebarEdgeIcon();
        return;
    }

    // Trên điện thoại / tablet (< 1024px): mở dạng ngăn kéo phủ màn hình
    const sidebar = document.querySelector('aside');
    const overlay = document.getElementById('sidebar-overlay');
    if (sidebar) {
        sidebar.classList.toggle('sidebar-active');
        if (overlay) overlay.classList.toggle('active', sidebar.classList.contains('sidebar-active'));
    }
}

function closeSidebarExplicitly() {
    // Chỉ tự động đóng menu khi đang dùng trên điện thoại / màn hình nhỏ
    if (window.innerWidth >= 1024) return;

    const sidebar = document.querySelector('aside');
    const overlay = document.getElementById('sidebar-overlay');
    if (sidebar) sidebar.classList.remove('sidebar-active');
    if (overlay) overlay.classList.remove('active');
}

function checkLoginStatus() {
    const token = getCleanToken();
    const userInfoRaw = localStorage.getItem('user_info');
    const btnLogin = document.getElementById("btn-login");
    const userInfoArea = document.getElementById("user-info-area");

    if (!btnLogin || !userInfoArea) return;

    if (token && userInfoRaw && userInfoRaw !== "undefined" && userInfoRaw !== "null") {
        try {
            const user = JSON.parse(userInfoRaw);
            btnLogin.classList.add("hidden");
            userInfoArea.classList.remove("hidden");

            const avatarEl = document.getElementById("user-avatar");
            const nameEl = document.getElementById("user-name");

            if (avatarEl) avatarEl.src = user.picture || "https://api.dicebear.com/7.x/bottts/svg?seed=Felix";
            if (nameEl) nameEl.innerText = user.name || "Học viên";

            const isAdmin = user.email === 'hoangminhduc2009.bh@gmail.com' || user.role === 'admin';
            document.querySelectorAll('.admin-only').forEach(el => {
                el.style.display = isAdmin ? 'block' : 'none';
            });

            loadStreakStatus();
        } catch (e) {
            console.error("Lỗi parse JSON user_info:", e);
            localStorage.removeItem('user_info');
            btnLogin.classList.remove("hidden");
            userInfoArea.classList.add("hidden");
        }
    } else {
        btnLogin.classList.remove("hidden");
        userInfoArea.classList.add("hidden");
        document.getElementById("streak-badge")?.classList.add("hidden");
    }
}

//! ==========================================
//! CHUỖI HỌC TẬP (STREAK)
//! ==========================================


async function loadStreakStatus() {
    const token = getCleanToken();
    const badge = document.getElementById("streak-badge");
    if (!token || !badge) return;

    try {
        const response = await fetch(`${API_BASE}/api/streak`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (!response.ok) {
            badge.classList.add("hidden");
            return;
        }
        const data = await response.json();
        renderStreakBadge(data.current_streak || 0);
    } catch (err) {
        console.error("Lỗi tải trạng thái chuỗi học tập:", err);
    }
}

function renderStreakBadge(currentStreak) {
    const badge = document.getElementById("streak-badge");
    const countEl = document.getElementById("streak-count");
    if (!badge || !countEl) return;

    countEl.innerText = currentStreak;
    if (currentStreak > 0) {
        badge.classList.remove("hidden");
    } else {
        badge.classList.add("hidden");
    }
}

function handleStreakUpdate(streakData) {
    if (!streakData) return;
    renderStreakBadge(streakData.current_streak || 0);
    if (streakData.milestone_hit) {
        showStreakCongrats(streakData.milestone_hit);
    }
}

function showStreakCongrats(days) {
    const messages = {
        3: { title: "🔥 3 ngày liên tiếp!", desc: "Khởi đầu tuyệt vời! Duy trì thói quen học mỗi ngày là bí quyết tiến bộ nhanh nhất." },
        7: { title: "🔥 7 ngày rực lửa!", desc: "Một tuần kiên trì trọn vẹn! Vốn từ và ngữ pháp của bạn chắc chắn đang tiến bộ rõ rệt." },
        30: { title: "🔥 30 ngày bứt phá!", desc: "Cả một tháng không bỏ lỡ ngày nào! Đây là dấu hiệu của một người học nghiêm túc." },
        100: { title: "🔥 100 ngày huyền thoại!", desc: "100 ngày liên tục là một cột mốc phi thường. Bạn đã biến việc học thành thói quen sống!" },
    };

    const info = messages[days] || { title: `🔥 ${days} ngày liên tiếp!`, desc: "Hãy tiếp tục duy trì chuỗi học tập này nhé!" };

    const overlay = document.getElementById("streak-congrats-overlay");
    const titleEl = document.getElementById("streak-modal-title");
    const descEl = document.getElementById("streak-modal-desc");
    if (!overlay || !titleEl || !descEl) return;

    titleEl.innerText = info.title;
    descEl.innerText = info.desc;
    overlay.classList.remove("hidden");
}

function closeStreakCongrats() {
    document.getElementById("streak-congrats-overlay")?.classList.add("hidden");
}

async function loginWithGoogle() {
    try {
        const response = await fetch(`${API_BASE}/api/auth/url`);
        const data = await response.json();
        if (data.login_url) window.location.href = data.login_url;
    } catch (error) { alert("Lỗi lấy liên kết xác thực."); }
}

function logout() {
    localStorage.removeItem('access_token');
    localStorage.removeItem('token');
    localStorage.removeItem('user_info');
    document.cookie = "access_token=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;";
    document.cookie = "user_info=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;";
    window.location.replace(window.location.origin);
}

function toggleAISidebar() {
    const sidebar = document.getElementById("ai-sidebar-panel");
    const floatBtn = document.querySelector(".ai-floating-btn");

    if (sidebar) {
        sidebar.classList.toggle("open");
        if (floatBtn) {
            floatBtn.style.display = sidebar.classList.contains("open") ? "none" : "flex";
        }
    }
}
function normalizeLessonCategory(levelStr) {
    const val = String(levelStr || "").toLowerCase().trim();
    if (val.includes("10")) return "lop-10";
    if (val.includes("11")) return "lop-11";
    if (val.includes("12")) return "lop-12";
    return "on-thptqg";
}

function isTestLessonType(type) {
    return ["exercise", "placement", "skill_practice", "assessment", "thptqg"].includes(type);
}

let cachedFourSkillsReport = null;

function isGrammarExerciseLesson(lesson) {
    if (!lesson) return false;
    const isThptqg = normalizeLessonCategory(lesson.level) === "on-thptqg" || lesson.type === "thptqg";
    return !isThptqg && lesson.type === "theory";
}

function isInteractiveExerciseLesson(lesson) {
    if (!lesson) return false;
    return isTestLessonType(lesson.type) || isGrammarExerciseLesson(lesson);
}

function isMustCompleteAllQuestionsLesson(lesson) {
    if (!lesson) return false;
    return (
        lesson.type === "placement" ||
        lesson.type === "assessment" ||
        lesson.type === "skill_practice" ||
        lesson.type === "exercise" ||
        isGrammarExerciseLesson(lesson)
    );
}

async function fetchFourSkillsReport() {
    const token = getCleanToken();
    if (!token) return null;
    try {
        const res = await fetch(`${API_BASE}/api/tests/skill-summary`, {
            headers: { "Authorization": `Bearer ${token}` }
        });
        if (res.ok) {
            cachedFourSkillsReport = await res.json();
            return cachedFourSkillsReport;
        }
    } catch (e) {
        console.error("Lỗi tải tổng hợp 4 kỹ năng:", e);
    }
    return cachedFourSkillsReport;
}

function renderFourSkillsScorecardHtml(section, reportData) {
    if (section !== "placement" && section !== "assessment") return "";
    const groupLabel = section === "placement" ? "ĐẦU VÀO (PLACEMENT TEST)" : "ĐẦU RA (ASSESSMENT TEST)";
    const groupData = reportData?.[section] || { skills: {}, completed_count: 0, all_completed: false, average_10: null, classification: "" };
    const skillsMap = groupData.skills || {};

    const skillCardsHtml = TEST_SKILL_SUBS.map(sub => {
        const item = skillsMap[sub.id];
        const done = Boolean(item && item.score_10 !== undefined && item.score_10 !== null);
        return `
            <div class="home-stat-mini" style="text-align:left; padding:12px; border-color:${done ? 'var(--success)' : 'var(--border-color)'};">
                <div style="font-size:0.82rem; font-weight:700; color:var(--text-secondary);">${sub.icon} ${sub.label}</div>
                <div style="font-size:1.25rem; font-weight:800; margin-top:4px; color:${done ? 'var(--success)' : 'var(--text-muted)'};">
                    ${done ? `${Number(item.score_10).toFixed(2)} / 10` : 'Chưa làm'}
                </div>
                <div style="font-size:0.74rem; color:var(--text-muted); margin-top:2px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
                    ${done ? escapeHtml(item.lesson_title || 'Đã hoàn thành') : 'Chọn đề ở thư mục để làm'}
                </div>
            </div>
        `;
    }).join("");

    let finalBannerHtml = "";
    if (groupData.all_completed) {
        const deltaHtml = (section === "assessment" && typeof groupData.progress_delta === "number")
            ? `<span style="margin-left:10px; padding:3px 10px; border-radius:999px; font-size:0.82rem; font-weight:700; background:${groupData.progress_delta >= 0 ? 'var(--success-soft)' : 'var(--danger-soft)'}; color:${groupData.progress_delta >= 0 ? 'var(--success)' : 'var(--danger)'};">
                ${groupData.progress_delta >= 0 ? `📈 Tăng +${groupData.progress_delta.toFixed(2)} điểm so với Đầu vào` : `📉 Giảm ${groupData.progress_delta.toFixed(2)} điểm so với Đầu vào`}
              </span>`
            : "";

        const aiEvalContent = groupData.ai_evaluation
            ? formatAIResponse(groupData.ai_evaluation)
            : escapeHtml(groupData.classification);

        finalBannerHtml = `
            <div style="margin-top:14px; padding:14px 16px; border-radius:12px; background:var(--success-soft); border:1.5px solid var(--success);">
                <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
                    <div style="font-weight:800; font-size:1.05rem; color:var(--success);">
                        🏆 ĐIỂM TỔNG HỢP 4 KỸ NĂNG (${groupLabel}): ${Number(groupData.average_10).toFixed(2)} / 10
                        ${deltaHtml}
                    </div>
                    <button type="button" class="btn btn-sm btn-secondary" onclick="resetFourSkillsGroup('${section}')">🔄 Làm lại đợt mới</button>
                </div>
                <div style="margin-top:8px; font-size:0.88rem; color:var(--text-main);">
                    <b>Xếp loại:</b> ${escapeHtml(groupData.classification)}
                </div>
                <div style="margin-top:10px; padding:12px 14px; border-radius:10px; background:var(--bg-surface); border:1px solid var(--primary-border); font-size:0.9rem; line-height:1.6; color:var(--text-main);">
                    <div style="font-weight:700; color:var(--primary); margin-bottom:4px;">🤖 Đánh giá & Lộ trình đề xuất từ AI:</div>
                    <div>${aiEvalContent}</div>
                </div>
            </div>
        `;
    } else {
        finalBannerHtml = `
            <div style="margin-top:12px; font-size:0.85rem; color:var(--warning); font-weight:600;">
                ⏳ Tiến độ: Đã hoàn thành <b>${groupData.completed_count}/4</b> kỹ năng. Hoàn thành đủ cả 4 kỹ năng để hệ thống tự động chấm điểm tổng hợp theo thang 10!
            </div>
        `;
    }

    return `
        <div class="themed-panel-box" style="margin-bottom:1.25rem; border:1.5px solid var(--primary-border);">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:10px;">
                <h3 style="margin:0; font-size:1rem; color:var(--primary);">📊 Bảng điểm 4 Kỹ năng — ${groupLabel} (Thang 10)</h3>
                <span class="custom-quiz-badge" style="margin:0;">${groupData.completed_count}/4 kỹ năng</span>
            </div>
            <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap:10px;">
                ${skillCardsHtml}
            </div>
            ${finalBannerHtml}
        </div>
    `;
}

async function resetFourSkillsGroup(testGroup) {
    if (!confirm("Bạn có chắc muốn đặt lại bảng điểm 4 kỹ năng này để thi lại đợt mới không?")) return;
    const token = getCleanToken();
    try {
        const res = await fetch(`${API_BASE}/api/tests/skill-reset`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "Authorization": `Bearer ${token}` },
            body: JSON.stringify({ test_group: testGroup })
        });
        if (res.ok) {
            cachedFourSkillsReport = await res.json();
            renderCategoryViewport(testGroup, "all-levels", activeTreeState.subId || "listening");
        }
    } catch (e) {
        alert("❌ Lỗi đặt lại bảng điểm.");
    }
}

function getLessonSection(lesson) {
    const t = lesson.type || "theory";
    const isThptqg = normalizeLessonCategory(lesson.level) === "on-thptqg" || t === "thptqg";
    if (isThptqg) return "thptqg";
    if (t === "placement") return "placement";
    if (t === "skill_practice" || t === "exercise") return "skills";
    if (t === "assessment") return "assessment";
    return "theory";
}

function getTestSkillSubCategory(lesson) {
    const kw = String(lesson.keywords || "").toLowerCase().trim();
    if (kw === "listening") return "listening";
    if (kw === "writing") return "writing";
    if (kw === "speaking") return "speaking";
    if (["language-reading", "language & reading", "reading", "language", "vocab", "grammar"].includes(kw)) {
        return "language-reading";
    }
    return "language-reading";
}

function getLessonSubCategory(lesson, section) {
    if (section === "placement" || section === "assessment") {
        return getTestSkillSubCategory(lesson);
    }
    const kw = String(lesson.keywords || "").toLowerCase().trim();
    if (section === "theory") {
        return kw === "vocab" ? "vocab" : "grammar";
    }
    if (section === "skills") {
        if (["reading", "speaking", "listening", "writing"].includes(kw)) return kw;
        return "reading";
    }
    if (section === "thptqg") {
        return (lesson.type === "theory" && kw !== "mock-test") ? "theory" : "mock-test";
    }
    return "all";
}

async function loadSidebarLessons(keepTreeState = false) {
    try {
        const response = await fetch(`${API_BASE}/api/lessons`);
        const matchedLessons = await response.json();
        cachedAllLessons = Array.isArray(matchedLessons) ? matchedLessons : [];

        renderSkillTreeForTestSection("placement", "dynamic-menu-placement");
        renderNestedGradeTree("theory", "dynamic-menu-theory", THEORY_SUBS);
        renderNestedGradeTree("skills", "dynamic-menu-skills", SKILL_SUBS);
        renderSkillTreeForTestSection("assessment", "dynamic-menu-assessment");
        renderThptqgTree("dynamic-menu-thptqg");

        if (keepTreeState && activeTreeState.section) {
            restoreActiveTreeNodes();
        }
    } catch (error) {
        console.error("Lỗi menu sidebar:", error);
    }
}


function renderSkillTreeForTestSection(section, containerId) {
    const container = document.getElementById(containerId);
    if (!container) return;

    const sectionItems = cachedAllLessons.filter(l => getLessonSection(l) === section);

    container.innerHTML = TEST_SKILL_SUBS.map(sub => {
        const items = sectionItems.filter(l => getTestSkillSubCategory(l) === sub.id);
        const leafHtml = items.length > 0
            ? items.map(lesson => `
                <li class="menu-item" data-id="${lesson.id}">
                    <a href="#" onclick="switchLessonView(${lesson.id}); return false;">
                        <span class="menu-icon">${sub.icon}</span>
                        <span>${escapeHtml(lesson.title)} (${lesson.time_limit || 15}p)</span>
                    </a>
                </li>
            `).join("")
            : `<li class="menu-placeholder">Chưa có bài.</li>`;

        return `
            <li class="tree-folder-item" data-section="${section}" data-sub="${sub.id}">
                <button type="button" class="tree-folder-btn" onclick="handleFolderClick('${section}', 'all-levels', '${sub.id}')">
                    <span class="tree-folder-left"><span>${sub.icon}</span><span>${sub.label}</span></span>
                    <span class="tree-folder-meta">
                        <span class="tree-count-badge">${items.length}</span>
                        <span class="tree-arrow">▶</span>
                    </span>
                </button>
                <ul class="tree-sublist">${leafHtml}</ul>
            </li>
        `;
    }).join("");
}


function renderFlatGradeTree(section, containerId, itemIcon) {
    const container = document.getElementById(containerId);
    if (!container) return;

    const sectionItems = cachedAllLessons.filter(l => getLessonSection(l) === section);

    container.innerHTML = MOES_GRADES.map(grade => {
        const items = sectionItems.filter(l => normalizeLessonCategory(l.level) === grade.id);
        const leafHtml = items.length > 0
            ? items.map(lesson => `
                <li class="menu-item" data-id="${lesson.id}">
                    <a href="#" onclick="switchLessonView(${lesson.id}); return false;">
                        <span class="menu-icon">${itemIcon}</span>
                        <span>${escapeHtml(lesson.title)} (${lesson.time_limit || 15}p)</span>
                    </a>
                </li>
            `).join("")
            : `<li class="menu-placeholder">Chưa có đề.</li>`;

        return `
            <li class="tree-folder-item" data-section="${section}" data-grade="${grade.id}">
                <button type="button" class="tree-folder-btn" onclick="handleFolderClick('${section}', '${grade.id}', 'all')">
                    <span class="tree-folder-left"><span>${grade.icon}</span><span>${grade.label}</span></span>
                    <span class="tree-folder-meta">
                        <span class="tree-count-badge">${items.length}</span>
                        <span class="tree-arrow">▶</span>
                    </span>
                </button>
                <ul class="tree-sublist">${leafHtml}</ul>
            </li>
        `;
    }).join("");
}

function renderNestedGradeTree(section, containerId, subList) {
    const container = document.getElementById(containerId);
    if (!container) return;

    const sectionItems = cachedAllLessons.filter(l => getLessonSection(l) === section);

    container.innerHTML = MOES_GRADES.map(grade => {
        const gradeItems = sectionItems.filter(l => normalizeLessonCategory(l.level) === grade.id);

        const subFoldersHtml = subList.map(sub => {
            const items = gradeItems.filter(l => getLessonSubCategory(l, section) === sub.id);
            const leafHtml = items.length > 0
                ? items.map(lesson => `
                    <li class="menu-item" data-id="${lesson.id}">
                        <a href="#" onclick="switchLessonView(${lesson.id}); return false;">
                            <span class="menu-icon">${sub.icon}</span>
                            <span>${escapeHtml(lesson.title)}</span>
                        </a>
                    </li>
                `).join("")
                : `<li class="menu-placeholder">Trống</li>`;

            return `
                <li class="tree-sub-folder" data-section="${section}" data-grade="${grade.id}" data-sub="${sub.id}">
                    <button type="button" class="tree-sub-btn" onclick="handleSubFolderClick('${section}', '${grade.id}', '${sub.id}')">
                        <span class="tree-folder-left"><span>${sub.icon}</span><span>${sub.label}</span></span>
                        <span class="tree-folder-meta">
                            <span class="tree-count-badge">${items.length}</span>
                            <span class="tree-arrow">▶</span>
                        </span>
                    </button>
                    <ul class="tree-leaf-list">${leafHtml}</ul>
                </li>
            `;
        }).join("");

        return `
            <li class="tree-folder-item" data-section="${section}" data-grade="${grade.id}">
                <button type="button" class="tree-folder-btn" onclick="toggleGradeFolderOnly('${section}', '${grade.id}')">
                    <span class="tree-folder-left"><span>${grade.icon}</span><span>${grade.label}</span></span>
                    <span class="tree-folder-meta">
                        <span class="tree-count-badge">${gradeItems.length}</span>
                        <span class="tree-arrow">▶</span>
                    </span>
                </button>
                <ul class="tree-sublist">${subFoldersHtml}</ul>
            </li>
        `;
    }).join("");
}

function renderThptqgTree(containerId) {
    const container = document.getElementById(containerId);
    if (!container) return;

    const thptqgItems = cachedAllLessons.filter(l => getLessonSection(l) === "thptqg");

    container.innerHTML = THPTQG_SUBS.map(sub => {
        const items = thptqgItems.filter(l => getLessonSubCategory(l, "thptqg") === sub.id);
        const leafHtml = items.length > 0
            ? items.map(lesson => `
                <li class="menu-item" data-id="${lesson.id}">
                    <a href="#" onclick="switchLessonView(${lesson.id}); return false;">
                        <span class="menu-icon">${sub.icon}</span>
                        <span>${escapeHtml(lesson.title)}</span>
                    </a>
                </li>
            `).join("")
            : `<li class="menu-placeholder">Chưa có nội dung.</li>`;

        return `
            <li class="tree-folder-item" data-section="thptqg" data-grade="on-thptqg" data-sub="${sub.id}">
                <button type="button" class="tree-folder-btn" onclick="handleFolderClick('thptqg', 'on-thptqg', '${sub.id}')">
                    <span class="tree-folder-left"><span>${sub.icon}</span><span>${sub.label}</span></span>
                    <span class="tree-folder-meta">
                        <span class="tree-count-badge">${items.length}</span>
                        <span class="tree-arrow">▶</span>
                    </span>
                </button>
                <ul class="tree-sublist">${leafHtml}</ul>
            </li>
        `;
    }).join("");
}

function toggleGradeFolderOnly(section, gradeId) {
    const target = document.querySelector(`.tree-folder-item[data-section="${section}"][data-grade="${gradeId}"]`);
    const wasOpen = target && target.classList.contains("open");
    document.querySelectorAll(".tree-folder-item").forEach(el => el.classList.remove("open"));
    if (!wasOpen && target) {
        target.classList.add("open");
    }
}

function handleSubFolderClick(section, gradeId, subId) {
    const subEl = document.querySelector(`.tree-sub-folder[data-section="${section}"][data-grade="${gradeId}"][data-sub="${subId}"]`);
    const wasOpen = subEl && subEl.classList.contains("open");
    document.querySelectorAll(".tree-sub-folder").forEach(el => el.classList.remove("open"));

    if (wasOpen) {
        activeTreeState = { section: null, gradeId: null, subId: null };
        return;
    }
    if (subEl) subEl.classList.add("open");
    renderCategoryViewport(section, gradeId, subId);
}

function handleFolderClick(section, gradeId, subId) {
    const selector = subId !== "all"
        ? `.tree-folder-item[data-section="${section}"][data-sub="${subId}"]`
        : `.tree-folder-item[data-section="${section}"][data-grade="${gradeId}"]`;
    const folderEl = document.querySelector(selector);
    const wasOpen = folderEl && folderEl.classList.contains("open");

    document.querySelectorAll(".tree-folder-item").forEach(el => el.classList.remove("open"));
    if (wasOpen) {
        activeTreeState = { section: null, gradeId: null, subId: null };
        return;
    }
    if (folderEl) folderEl.classList.add("open");
    renderCategoryViewport(section, gradeId, subId);
}

function restoreActiveTreeNodes() {
    const { section, gradeId, subId } = activeTreeState;
    document.querySelectorAll(".tree-folder-item, .tree-sub-folder").forEach(el => el.classList.remove("open"));

    const folderSelector = (section === "thptqg" && subId)
        ? `.tree-folder-item[data-section="thptqg"][data-sub="${subId}"]`
        : `.tree-folder-item[data-section="${section}"][data-grade="${gradeId}"]`;
    document.querySelector(folderSelector)?.classList.add("open");

    if (subId && subId !== "all" && section !== "thptqg") {
        document.querySelector(`.tree-sub-folder[data-section="${section}"][data-grade="${gradeId}"][data-sub="${subId}"]`)?.classList.add("open");
    }
}

async function renderCategoryViewport(section, gradeId, subId) {
    activeTreeState = { section, gradeId, subId };
    document.querySelectorAll(".menu-item").forEach(item => item.classList.remove("active"));
    closeSidebarExplicitly();

    const viewport = document.getElementById("lesson-viewport");
    if (!viewport) return;
    viewport.classList.remove("bare-canvas");

    const sectionTitles = {
        placement: "🎯 KIỂM TRA TRÌNH ĐỘ",
        theory: "📚 CHUYÊN ĐỀ TỪ VỰNG & NGỮ PHÁP",
        skills: "🧩 LUYỆN TẬP 4 KỸ NĂNG",
        assessment: "🏆 ĐÁNH GIÁ KẾT QUẢ HỌC TẬP",
        thptqg: "🎓 ÔN LUYỆN THPT QUỐC GIA"
    };

    const gradeObj = MOES_GRADES.find(g => g.id === gradeId) || { label: "Ôn THPTQG", icon: "🎓" };
    const isTestSkillSection = (section === "placement" || section === "assessment");
    const allSubs = [...THEORY_SUBS, ...SKILL_SUBS, ...THPTQG_SUBS, ...TEST_SKILL_SUBS];
    const subObj = allSubs.find(s => s.id === subId);

    const items = cachedAllLessons.filter(l => {
        if (getLessonSection(l) !== section) return false;
        if (!isTestSkillSection && section !== "thptqg" && normalizeLessonCategory(l.level) !== gradeId) return false;
        if (subId && subId !== "all" && getLessonSubCategory(l, section) !== subId) return false;
        return true;
    });

    let scorecardHtml = "";
    if (isTestSkillSection) {
        await fetchFourSkillsReport();
        scorecardHtml = renderFourSkillsScorecardHtml(section, cachedFourSkillsReport);
    }

    const isAdmin = isCurrentUserAdmin();
    const headingText = isTestSkillSection && subObj
        ? `${subObj.icon} ${subObj.label}`
        : (subObj ? `${gradeObj.label} — ${subObj.icon} ${subObj.label}` : `${gradeObj.icon} ${gradeObj.label}`);

    const cardsHtml = items.length > 0
        ? `<div class="category-lessons-grid">
            ${items.map(item => {
                const isTest = isInteractiveExerciseLesson(item);
                const isGrammarEx = isGrammarExerciseLesson(item);
                return `
                    <div class="category-lesson-card" onclick="switchLessonView(${item.id})">
                        <div>
                            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:8px;">
                                <span class="custom-quiz-badge" style="margin:0;">${subObj ? subObj.label : gradeObj.label}</span>
                                ${isTest ? `<span style="font-size:0.78rem; font-weight:700; color:var(--warning);">⏱️ ${item.time_limit || 15} phút</span>` : ""}
                            </div>
                            <div style="font-weight:700; font-size:1rem; color:var(--text-main); line-height:1.4; margin-bottom:6px;">
                                ${escapeHtml(item.title)}
                            </div>
                            <div style="font-size:0.83rem; color:var(--text-muted); line-height:1.45;">
                                ${escapeHtml(item.summary) || (isGrammarEx ? (subId === "vocab" ? "Bài tập thực hành chuyên đề từ vựng." : "Bài tập thực hành chuyên đề ngữ pháp.") : (isTest ? "Nhấn để xem cấu trúc đề và bắt đầu làm bài." : "Nhấn để xem nội dung chi tiết."))}
                            </div>
                        </div>
                        <div style="display:flex; justify-content:space-between; align-items:center; padding-top:8px; border-top:1px solid var(--border-color);">
                            <span style="color:var(--primary); font-weight:700; font-size:0.84rem;">${isTest ? "Vào làm bài →" : "Xem bài học →"}</span>
                            ${isAdmin ? `<button type="button" class="btn btn-sm btn-danger" onclick="event.stopPropagation(); deleteLesson(${item.id})">🗑️</button>` : ""}
                        </div>
                    </div>
                `;
            }).join("")}
        </div>`
        : `<div class="themed-panel-box" style="text-align:center; padding:2.5rem 1rem; margin-top:1rem; color:var(--text-muted);">
            Chưa có nội dung nào trong mục <b>${headingText}</b>.
            ${isAdmin ? `<div style="margin-top:12px;"><button class="btn btn-primary btn-sm" onclick="showUploadForm()">➕ Đăng tải ngay</button></div>` : ""}
        </div>`;

    viewport.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
            <div>
                <span class="custom-quiz-badge">${sectionTitles[section] || ""}</span>
                <h1 style="margin:0;">${headingText}</h1>
            </div>
            <span style="font-size:0.88rem; font-weight:700; color:var(--text-muted);">Tổng cộng: ${items.length} mục</span>
        </div>
        <hr class="themed-divider">
        ${scorecardHtml}
        ${cardsHtml}
    `;
}

//! ==========================================
//! 3. QUẢN TRỊ BÀI HỌC (CRUD & UPLOAD FILE)
//! ==========================================


function toggleListeningAudioUploadField() {
    const exType = document.getElementById("upload-exercise-type")?.value || "mixed";
    const audioBlock = document.getElementById("listening-audio-upload-group");
    if (audioBlock) {
        audioBlock.style.display = (exType === "listening") ? "block" : "none";
    }
}


function onUploadTypeChange() {
    const val = document.getElementById("upload-lesson-type")?.value || "theory";
    const gradeGroup = document.getElementById("upload-grade-group");
    const subGroup = document.getElementById("upload-sub-group");
    const subSelect = document.getElementById("upload-sub-category");
    const exBlock = document.getElementById("exercise-settings-block");

    const hideGrade = (val === "thptqg" || val === "placement" || val === "assessment");
    if (gradeGroup) gradeGroup.style.display = hideGrade ? "none" : "block";

    if (subGroup && subSelect) {
        if (val === "placement" || val === "assessment") {
            subGroup.style.display = "block";
            subSelect.innerHTML = `
                <option value="listening">🎧 Listening</option>
                <option value="language-reading">📖 Language & Reading</option>
                <option value="writing">✍️ Writing</option>
                <option value="speaking">🎙️ Speaking</option>
            `;
        } else if (val === "theory") {
            subGroup.style.display = "block";
            subSelect.innerHTML = `
                <option value="grammar">📐 Ngữ pháp (Bài tập)</option>
                <option value="vocab">🔤 Từ vựng (Bài tập)</option>
            `;
        } else if (val === "skill_practice") {
            subGroup.style.display = "block";
            subSelect.innerHTML = `
                <option value="reading">📖 Reading (Đọc hiểu)</option>
                <option value="speaking">🎙️ Speaking (Luyện nói)</option>
                <option value="listening">🎧 Listening (Nghe hiểu)</option>
                <option value="writing">✍️ Writing (Luyện viết)</option>
            `;
        } else if (val === "thptqg") {
            subGroup.style.display = "block";
            subSelect.innerHTML = `
                <option value="mock-test">🎓 Đề luyện thi THPTQG</option>
            `;
        } else {
            subGroup.style.display = "none";
            subSelect.innerHTML = `<option value="">Mặc định</option>`;
        }
    }

    const subVal = subSelect?.value || "";
    const showExBlock = isTestLessonType(val) || val === "theory";
    if (exBlock) exBlock.style.display = showExBlock ? "block" : "none";

    const exSel = document.getElementById("upload-exercise-type");
    const timeInput = document.getElementById("upload-time-limit");
    if (timeInput) {
        timeInput.value = (val === "thptqg") ? 50 : 15;
    }
    if (val === "thptqg") {
        exSel.value = "thptqg";
    } else if (subVal === "language-reading" || val === "theory") {
        exSel.value = "mixed";
    } else if (["reading", "speaking", "listening", "writing"].includes(subVal)) {
        exSel.value = subVal;
    } else {
        exSel.value = "mixed";
    }

    if (typeof toggleListeningAudioUploadField === "function") {
        toggleListeningAudioUploadField();
    }
}

function showUploadForm(event) {
    if (event) {
        document.querySelectorAll('.menu-item').forEach(item => item.classList.remove('active'));
        if (event.currentTarget && event.currentTarget.parentElement) {
            event.currentTarget.parentElement.classList.add('active');
        }
    }

    closeSidebarExplicitly();
    const viewport = document.getElementById('lesson-viewport') || document.getElementById('adminPanelContent');
    if (!viewport) return;
    viewport.classList.remove('bare-canvas');

    viewport.innerHTML = `
        <h1>➕ Đăng tải nội dung / Đề thi mới</h1>
        <hr class="themed-divider">

        <div id="uploadFormMessage" class="form-message" style="display:none; margin-bottom:1rem; padding:10px; border-radius:8px;"></div>

        <div class="form-group">
            <label for="upload-lesson-type">1. Chọn chuyên mục trên Sidebar *</label>
            <select id="upload-lesson-type" class="form-control" onchange="onUploadTypeChange()">
                <option value="theory">📚 Chuyên đề Từ vựng & Ngữ pháp</option>
                <option value="placement">🎯 Kiểm tra trình độ (Đánh giá đầu vào)</option>
                <option value="skill_practice">🧩 Bài tập luyện tập (4 kỹ năng)</option>
                <option value="assessment">🏆 Đánh giá kết quả học tập</option>
                <option value="thptqg">🎓 Ôn luyện THPT Quốc gia</option>
            </select>
        </div>

        <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap:12px; margin-bottom:1.25rem;">
            <div id="upload-grade-group">
                <label class="custom-quiz-label" for="upload-lesson-level">2. Khối lớp *</label>
                <select id="upload-lesson-level" class="form-control">
                    <option value="Lớp 10">📗 Lớp 10</option>
                    <option value="Lớp 11">📘 Lớp 11</option>
                    <option value="Lớp 12">📙 Lớp 12</option>
                </select>
            </div>

            <div id="upload-sub-group">
                <label class="custom-quiz-label" for="upload-sub-category">3. Phân mục / Kỹ năng *</label>
                <select id="upload-sub-category" class="form-control" onchange="const exSel=document.getElementById('upload-exercise-type'); 
                    const lType=document.getElementById('upload-lesson-type')?.value; 
                    const exBlock=document.getElementById('exercise-settings-block'); 
                    if(exBlock){ 
                        exBlock.style.display=(isTestLessonType(lType)||lType==='theory')?'block':'none'; 
                    } 
                    if(exSel){ 
                        exSel.value=(lType==='thptqg')?'thptqg':(['reading','speaking','listening','writing'].includes(this.value)?this.value:'mixed'); 
                        toggleListeningAudioUploadField();}">
                </select>
            </div>
        </div>

        <div id="exercise-settings-block" style="display:none; background:var(--primary-soft); padding:15px; border-radius:12px; border:1px solid var(--primary-border); margin-bottom:1.5rem;">
            <div style="display:flex; gap:15px; flex-wrap: wrap;">
                <div style="flex:2; min-width: 180px;">
                    <label class="custom-quiz-label">Cấu trúc đề trong file</label>
                    <select id="upload-exercise-type" class="form-control" onchange="toggleListeningAudioUploadField()">
                        <option value="mixed">🧩 Đề tổng hợp (Trắc nghiệm + Đọc hiểu + Tự luận/Điền từ)</option>
                        <option value="thptqg">🎓 Đề THPTQG tổng hợp (Đọc điền + Sắp xếp + Đọc hiểu 40 câu)</option>
                        <option value="listening">🎧 Listening (Bài nghe + Câu hỏi)</option>
                        <option value="speaking">🎙️ Speaking (Đề luyện nói / Đọc đoạn văn)</option>
                        <option value="reading">📖 Reading (Đoạn văn & Câu hỏi trắc nghiệm)</option>
                        <option value="writing">✍️ Writing (Tự luận / Viết lại câu)</option>
                    </select>
                </div>
                <div style="flex:1; min-width: 140px;">
                    <label class="custom-quiz-label">Thời gian làm bài (Phút)</label>
                    <input type="number" id="upload-time-limit" class="form-control" value="15" min="1">
                </div>
            </div>

            <div id="listening-audio-upload-group" style="display:none; margin-top:14px; padding-top:12px; border-top:1px dashed var(--primary-border);">
                <label class="custom-quiz-label" for="upload-listening-audio">🎧 File âm thanh bài nghe (Chọn 1 hoặc nhiều file MP3 cho Part 1, Part 2...)</label>
                <input type="file" id="upload-listening-audio" class="form-control" multiple accept=".mp3,.wav,.m4a,.ogg,audio/*">
                <div id="audioSelectedPreview" style="margin-top:6px; color:var(--accent); font-size:0.84rem; font-weight:600;"></div>
                <div style="margin-top:4px; font-size:0.78rem; color:var(--text-muted);">
                    * Giữ phím <b>Ctrl</b> (hoặc <b>Command</b>) để chọn cùng lúc nhiều file nghe theo thứ tự Part 1, Part 2...
                </div>
            </div>
        </div>

        <div class="form-group">
            <label>Chọn file đề bài / tài liệu (PDF / DOCX / PPTX) *</label>
            <input type="file" id="upload-file" class="form-control" accept=".pdf,.doc,.docx,.ppt,.pptx,.mp3,.wav,.m4a,.ogg">
            <div id="fileSelectedPreview" style="margin-top:6px; color:var(--text-muted); font-size:0.85rem;"></div>
        </div>

        <button id="btnSubmitLesson" class="btn btn-success" style="padding:10px 18px;" onclick="submitSaveLesson(false)">🚀 Xác nhận lưu dữ liệu</button>
    `;

    onUploadTypeChange();

    document.getElementById("upload-file")?.addEventListener("change", (e) => {
        const preview = document.getElementById("fileSelectedPreview");
        if (e.target.files && e.target.files[0]) {
            const f = e.target.files[0];
            const sizeMb = (f.size / (1024 * 1024)).toFixed(2);
            preview.style.display = "block";
            preview.textContent = `📄 Đã chọn đề: ${f.name} (${sizeMb} MB)`;
        } else {
            preview.style.display = "none";
            preview.textContent = "";
        }
    });

    document.getElementById("upload-listening-audio")?.addEventListener("change", (e) => {
        const preview = document.getElementById("audioSelectedPreview");
        const files = Array.from(e.target.files || []);
        if (files.length > 0) {
            preview.textContent = `🎵 Đã chọn ${files.length} file Audio: ` + files.map((f, i) => `Part ${i + 1}: ${f.name}`).join(" | ");
        } else {
            preview.textContent = "";
        }
    });
}

async function showEditForm(lessonId) {
    try {
        const response = await fetch(`${API_BASE}/api/lessons/${lessonId}`);
        const lesson = await response.json();
        if (!lesson) return alert("Không tìm thấy dữ liệu bài học.");

        const viewport = document.getElementById('lesson-viewport');
        if (!viewport) return;

        const isTest = isInteractiveExerciseLesson(lesson);
        let contentEditHtml = "";

        if (isTest) {
            try {
                editingQuizItems = JSON.parse(lesson.quiz_data || "[]");
                if (!Array.isArray(editingQuizItems)) editingQuizItems = [];
            } catch (e) {
                editingQuizItems = [];
            }

            contentEditHtml = `
                <div class="form-group">
                    <label>Biên soạn nội dung 4 kỹ năng & Đáp án</label>
                    <div class="quiz-editor-toolbar">
                        <span style="font-size: 0.84rem; color: var(--primary); font-weight: 600;">
                            Thêm khối bài nghe, câu hỏi nói, đọc hiểu hoặc trắc nghiệm:
                        </span>
                        <div style="display:flex; gap:6px; flex-wrap:wrap;">
                            <button type="button" class="btn btn-sm" style="background:rgba(2, 132, 199, 0.2); color:var(--accent);" onclick="addQuizEditorItem('listening')">+ 🎧 Bài nghe</button>
                            <button type="button" class="btn btn-sm" style="background:var(--success-soft); color:var(--success);" onclick="addQuizEditorItem('speaking')">+ 🎙️ Câu Nói</button>
                            <button type="button" class="btn btn-sm" style="background:var(--warning-soft); color:var(--warning);" onclick="addQuizEditorItem('passage')">+ 📖 Đoạn văn</button>
                            <button type="button" class="btn btn-sm btn-primary" onclick="addQuizEditorItem('question')">+ 📝 Trắc nghiệm</button>
                            <button type="button" class="btn btn-sm" style="background:rgba(168, 85, 247, 0.2); color:#a855f7;" onclick="addQuizEditorItem('writing')">+ ✍️ Tự luận</button>
                            <button type="button" class="btn btn-sm" style="background:var(--accent); color:#fff;" onclick="retryExtractLessonQuiz(${lesson.id})">🤖 AI bóc đề lại</button>
                        </div>
                    </div>
                    <div id="quiz-visual-editor-list"></div>
                </div>
            `;
        } else {
            contentEditHtml = `
                <div class="form-group">
                    <label>Nội dung bài học (HTML/Text)</label>
                    <textarea id="edit-content" class="form-control" rows="10">${escapeHtml(lesson.content || '')}</textarea>
                </div>
            `;
        }

        viewport.innerHTML = `
            <h1>✏️ Chỉnh sửa: ${escapeHtml(lesson.title)}</h1>
            <hr class="themed-divider">

            <input type="hidden" id="edit-lesson-id" value="${lesson.id}">
            <input type="hidden" id="edit-lesson-type" value="${lesson.type || 'theory'}">

            <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap:12px; margin-bottom:1.25rem;">
                <div>
                    <label class="custom-quiz-label">Khối lớp / Danh mục</label>
                    <select id="upload-lesson-level" class="form-control">
                        <option value="Lớp 10" ${normalizeLessonCategory(lesson.level) === 'lop-10' ? 'selected' : ''}>📗 Lớp 10</option>
                        <option value="Lớp 11" ${normalizeLessonCategory(lesson.level) === 'lop-11' ? 'selected' : ''}>📘 Lớp 11</option>
                        <option value="Lớp 12" ${normalizeLessonCategory(lesson.level) === 'lop-12' ? 'selected' : ''}>📙 Lớp 12</option>
                        <option value="Ôn THPTQG" ${normalizeLessonCategory(lesson.level) === 'on-thptqg' ? 'selected' : ''}>🎓 Ôn THPTQG</option>
                    </select>
                </div>
                <div>
                    <label class="custom-quiz-label">Nhãn kỹ năng / Phân mục (Keywords)</label>
                    <select id="edit-lesson-keywords" class="form-control">
                        <option value="${escapeHtml(lesson.keywords || '')}" selected>Giữ nguyên (${escapeHtml(lesson.keywords || 'Mặc định')})</option>
                        <option value="reading">📖 Reading</option>
                        <option value="speaking">🎙️ Speaking</option>
                        <option value="listening">🎧 Listening</option>
                        <option value="writing">✍️ Writing</option>
                        <option value="vocab">🔤 Từ vựng</option>
                        <option value="grammar">📐 Ngữ pháp</option>
                        <option value="mock-test">🎓 Đề thi THPTQG</option>
                    </select>
                </div>
                ${isTest ? `
                <div>
                    <label class="custom-quiz-label" for="edit-time-limit">⏱️ Thời gian làm bài (Phút)</label>
                    <input type="number" id="edit-time-limit" class="form-control" min="0" value="${lesson.time_limit ?? 15}" placeholder="0 = Không giới hạn">
                </div>
                ` : ''}
            </div>

            <div class="form-group">
                <label>Tiêu đề bài học / Đề thi</label>
                <input type="text" id="upload-title" class="form-control" value="${escapeHtml(lesson.title) || ''}">
            </div>

            ${contentEditHtml}

            <div class="form-group">
                <label>Cập nhật file đính kèm (Bỏ trống nếu giữ file cũ)</label>
                <input type="file" id="upload-file" class="form-control" accept=".pdf,.doc,.docx,.ppt,.pptx,.mp3,.wav,.m4a,.ogg">
                <input type="hidden" id="edit-lesson-summary" value="${escapeHtml(lesson.summary || '')}">
            </div>

            <div style="display: flex; gap: 8px; flex-wrap: wrap;">
                <button id="btnSubmitEdit" class="btn btn-success" onclick="submitSaveLesson(true)">💾 Cập nhật thay đổi</button>
                <button class="btn btn-secondary" onclick="switchLessonView('${lesson.id}')">Hủy bỏ</button>
            </div>
        `;

        if (isTest) {
            renderQuizEditorList();
        }
    } catch (error) {
        console.error("Lỗi showEditForm:", error);
        alert("Không thể tải bảng chỉnh sửa.");
    }
}

async function retryExtractLessonQuiz(lessonId) {
    const token = getCleanToken();
    const lessonType = document.getElementById("edit-lesson-type")?.value || "";
    const kwVal = document.getElementById("edit-lesson-keywords")?.value || "mixed";
    const exType = (lessonType === "thptqg" || kwVal === "mock-test")
        ? "thptqg"
        : (["listening", "speaking", "reading", "writing"].includes(kwVal) ? kwVal : "mixed");

    const fd = new FormData();
    fd.append("exercise_type", exType);

    const listEl = document.getElementById("quiz-visual-editor-list");
    if (listEl) {
        listEl.innerHTML = `<div class="themed-panel-box" style="text-align:center;">🤖 AI đang chia cụm và bóc tách lại câu hỏi từ file gốc...</div>`;
    }

    try {
        const res = await fetch(`${API_BASE}/api/lessons/${lessonId}/retry-extract`, {
            method: "POST",
            headers: { "Authorization": `Bearer ${token}` },
            body: fd
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || "Bóc đề thất bại");
        editingQuizItems = JSON.parse(data.quiz_data || "[]");
        renderQuizEditorList();
    } catch (e) {
        alert(`❌ ${e.message}`);
        renderQuizEditorList();
    }
}



async function uploadFileSmartToDrive(file, onProgressText) {
    const token = getCleanToken();
    const FOUR_MB_SAFE = 3.5 * 1024 * 1024;

    // File nhỏ (< 3.5MB): đi qua endpoint chuẩn
    if (file.size <= FOUR_MB_SAFE) {
        const fd = new FormData();
        fd.append("file", file);
        const res = await fetch(`${API_BASE}/api/admin/upload-audio`, {
            method: "POST",
            headers: { "Authorization": `Bearer ${token}` },
            body: fd
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || "Upload thất bại");
        return data;
    }

    // File lớn (>= 3.5MB, VD: 6MB - 25MB): xin phiên Resumable Upload và đẩy thẳng lên Google Drive
    if (onProgressText) onProgressText("⏳ Đang khởi tạo luồng tải file lớn trực tiếp lên Drive...");
    const sessionRes = await fetch(`${API_BASE}/api/admin/drive-upload-session`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify({
            filename: file.name,
            mime_type: file.type || "audio/mpeg",
            file_size: file.size
        })
    });
    const sessionData = await sessionRes.json();
    if (!sessionRes.ok) throw new Error(sessionData.detail || "Không khởi tạo được phiên Drive");

    if (onProgressText) onProgressText(`⏳ Đang đẩy ${file.name} (${(file.size / (1024 * 1024)).toFixed(2)} MB) lên Drive...`);
    const putRes = await fetch(sessionData.upload_uri, {
        method: "PUT",
        headers: { "Content-Type": file.type || "audio/mpeg" },
        body: file
    });
    if (!putRes.ok) throw new Error("Lỗi truyền file trực tiếp lên Google Drive");
    const driveMeta = await putRes.json();

    const finalRes = await fetch(`${API_BASE}/api/admin/drive-finalize/${driveMeta.id}`, {
        method: "POST",
        headers: { "Authorization": `Bearer ${token}` }
    });
    const finalData = await finalRes.json();
    if (!finalRes.ok) throw new Error(finalData.detail || "Lỗi hoàn tất phân quyền file Drive");
    return finalData;
}

async function uploadAudioForEditorItem(idx, fileInput) {
    const file = fileInput?.files?.[0];
    if (!file) return;

    const statusEl = document.getElementById(`audio-upload-status-${idx}`);
    if (statusEl) statusEl.innerText = "⏳ Đang tải file âm thanh lên Drive...";

    try {
        const data = await uploadFileSmartToDrive(file, (msg) => {
            if (statusEl) statusEl.innerText = msg;
        });
        if (data && data.audio_url) {
            editingQuizItems[idx].audio_url = data.audio_url;
            if (statusEl) statusEl.innerText = `✅ Đã tải lên: ${data.file_name}`;
            renderQuizEditorList();
        }
    } catch (e) {
        if (statusEl) statusEl.innerText = `❌ Lỗi: ${e.message || "Upload thất bại"}`;
    }
}

function moveQuizEditorItem(idx, direction) {
    const target = idx + direction;
    if (target < 0 || target >= editingQuizItems.length) return;
    [editingQuizItems[idx], editingQuizItems[target]] = [editingQuizItems[target], editingQuizItems[idx]];
    renderQuizEditorList();
}

function renderQuizEditorList() {
    const container = document.getElementById("quiz-visual-editor-list");
    if (!container) return;

    if (editingQuizItems.length === 0) {
        container.innerHTML = `<div class="themed-panel-box" style="text-align:center; color:var(--text-muted);">Chưa có nội dung nào. Nhấn các nút bên trên để thêm.</div>`;
        return;
    }

    const renderHeaderControls = (idx) => `
        <div style="display:flex; gap:5px; align-items:center;">
            <button type="button" class="btn btn-sm btn-secondary" ${idx === 0 ? 'disabled' : ''} onclick="moveQuizEditorItem(${idx}, -1)" title="Đẩy lên trên">⬆️</button>
            <button type="button" class="btn btn-sm btn-secondary" ${idx === editingQuizItems.length - 1 ? 'disabled' : ''} onclick="moveQuizEditorItem(${idx}, 1)" title="Đẩy xuống dưới">⬇️</button>
            <button type="button" class="btn btn-sm btn-danger" onclick="removeQuizEditorItem(${idx})">🗑️ Xóa</button>
        </div>
    `;

    let questionNumber = 1;
    let listeningNumber = 1;

    container.innerHTML = editingQuizItems.map((item, idx) => {
        const type = item.type || (item.options ? 'question' : 'writing');

        if (type === 'listening') {
            const currentListening = listeningNumber++;
            return `
                <div class="quiz-editor-item">
                    <div class="quiz-editor-item-header">
                        <span class="quiz-editor-badge listening">🎧 Khối Bài Nghe #${currentListening} (Listening Audio / Script)</span>
                        ${renderHeaderControls(idx)}
                    </div>
                    <div style="display:grid; grid-template-columns: 2fr 1fr; gap:10px; margin-bottom:10px;">
                        <div>
                            <label class="custom-quiz-label">Link file âm thanh (MP3/WAV) hoặc tải file lên:</label>
                            <input type="text" class="form-control" placeholder="Dán link MP3 hoặc để trống nếu dùng giọng đọc AI từ Transcript..." value="${escapeHtml(item.audio_url || '')}" oninput="editingQuizItems[${idx}].audio_url = this.value">
                        </div>
                        <div>
                            <label class="custom-quiz-label">Số lượt nghe tối đa:</label>
                            <input type="number" class="form-control" min="1" max="10" value="${item.max_plays || 2}" oninput="editingQuizItems[${idx}].max_plays = Number(this.value) || 2">
                        </div>
                    </div>
                    <div style="margin-bottom:10px;">
                        <input type="file" accept=".mp3,.wav,.m4a,.ogg,audio/*" onchange="uploadAudioForEditorItem(${idx}, this)" style="font-size:0.82rem;">
                        <span id="audio-upload-status-${idx}" style="font-size:0.8rem; color:var(--primary); margin-left:8px;"></span>
                    </div>
                    <div>
                        <label class="custom-quiz-label">Kịch bản bài nghe (Transcript — AI sẽ tự đọc nếu không có link MP3 & hiện sau khi nộp bài):</label>
                        <textarea class="form-control" rows="4" placeholder="VD: [Speaker 1]: Good morning, how can I help you?&#10;[Speaker 2]: I'd like to book a ticket..." oninput="editingQuizItems[${idx}].transcript = this.value">${escapeHtml(item.transcript || '')}</textarea>
                    </div>
                </div>
            `;
        }

        if (type === 'speaking') {
            const currentLabel = `Câu ${questionNumber++}`;
            return `
                <div class="quiz-editor-item">
                    <div class="quiz-editor-item-header">
                        <span class="quiz-editor-badge speaking">🎙️ ${currentLabel} (Luyện nói / Speaking AI)</span>
                        ${renderHeaderControls(idx)}
                    </div>
                    <div style="margin-bottom:10px;">
                        <label class="custom-quiz-label">Hình thức chấm điểm:</label>
                        <select class="form-control" onchange="editingQuizItems[${idx}].mode = this.value">
                            <option value="qa" ${item.mode !== 'read_aloud' ? 'selected' : ''}>💬 Trả lời câu hỏi / Trình bày chủ đề (Q&A)</option>
                            <option value="read_aloud" ${item.mode === 'read_aloud' ? 'selected' : ''}>🗣️ Đọc thành tiếng đoạn văn / câu mẫu (Read Aloud)</option>
                        </select>
                    </div>
                    <div style="margin-bottom:10px;">
                        <label class="custom-quiz-label">Đề bài / Đoạn văn cần nói:</label>
                        <textarea class="form-control" rows="2" oninput="editingQuizItems[${idx}].prompt = this.value">${escapeHtml(item.prompt || item.question || '')}</textarea>
                    </div>
                    <div>
                        <label class="custom-quiz-label">Bài mẫu tham khảo (Sample Answer):</label>
                        <textarea class="form-control" rows="2" oninput="editingQuizItems[${idx}].sample_answer = this.value">${escapeHtml(item.sample_answer || item.correct_answer || '')}</textarea>
                    </div>
                </div>
            `;
        }

        if (type === 'passage') {
            return `
                <div class="quiz-editor-item">
                    <div class="quiz-editor-item-header">
                        <span class="quiz-editor-badge passage">📖 Đoạn văn đọc hiểu</span>
                        ${renderHeaderControls(idx)}
                    </div>
                    <textarea class="form-control" rows="5" placeholder="Nhập nội dung đoạn văn..." oninput="editingQuizItems[${idx}].content = this.value">${escapeHtml(item.content || '')}</textarea>
                </div>
            `;
        }

        const currentLabel = `Câu ${questionNumber++}`;
        const correctAns = (item.correct_answer || item.answer || "").trim();

        if (type === 'writing' || !Array.isArray(item.options)) {
            return `
                <div class="quiz-editor-item">
                    <div class="quiz-editor-item-header">
                        <span class="quiz-editor-badge writing">✍️ ${currentLabel} (Tự luận / Viết)</span>
                        ${renderHeaderControls(idx)}
                    </div>
                    <div style="margin-bottom: 10px;">
                        <label class="custom-quiz-label">Đề bài:</label>
                        <textarea class="form-control" rows="2" oninput="editingQuizItems[${idx}].question = this.value">${escapeHtml(item.question || '')}</textarea>
                    </div>
                    <div style="margin-bottom: 10px;">
                        <label style="font-size:0.82rem; color:var(--success); font-weight:600;">Đáp án mẫu:</label>
                        <input type="text" class="form-control" style="border-color:var(--success); background:var(--success-soft);" value="${escapeHtml(correctAns)}" oninput="editingQuizItems[${idx}].correct_answer = this.value">
                    </div>
                    <div>
                        <label class="custom-quiz-label">Giải thích:</label>
                        <input type="text" class="form-control" value="${escapeHtml(item.explanation || '')}" oninput="editingQuizItems[${idx}].explanation = this.value">
                    </div>
                </div>
            `;
        }

        const optionsHtml = item.options.map((opt, optIdx) => {
            const isChecked = opt.trim() !== "" && opt.trim().toLowerCase() === correctAns.toLowerCase();
            return `
                <div class="quiz-editor-opt-row ${isChecked ? 'is-correct' : ''}">
                    <input type="radio" name="correct_opt_${idx}" ${isChecked ? 'checked' : ''} title="Chọn làm đáp án đúng" onchange="selectQuizCorrectOption(${idx}, ${optIdx})">
                    <input type="text" class="form-control" value="${escapeHtml(opt)}" placeholder="Phương án ${optIdx + 1}" oninput="updateQuizOptionText(${idx}, ${optIdx}, this.value)">
                </div>
            `;
        }).join('');

        return `
            <div class="quiz-editor-item">
                <div class="quiz-editor-item-header">
                    <span class="quiz-editor-badge">📝 ${currentLabel} (Trắc nghiệm)</span>
                    ${renderHeaderControls(idx)}
                </div>
                <div style="margin-bottom: 10px;">
                    <label class="custom-quiz-label">Nội dung câu hỏi:</label>
                    <textarea class="form-control" rows="2" oninput="editingQuizItems[${idx}].question = this.value">${escapeHtml(item.question || '')}</textarea>
                </div>
                <div style="margin-bottom: 10px;">
                    <label class="custom-quiz-label">Các lựa chọn (Tích chọn đáp án đúng):</label>
                    ${optionsHtml}
                </div>
                <div>
                    <label class="custom-quiz-label">Giải thích chi tiết:</label>
                    <input type="text" class="form-control" value="${escapeHtml(item.explanation || '')}" oninput="editingQuizItems[${idx}].explanation = this.value">
                </div>
            </div>
        `;
    }).join('');
}

function selectQuizCorrectOption(itemIdx, optIdx) {
    const item = editingQuizItems[itemIdx];
    if (!item || !item.options) return;
    item.correct_answer = item.options[optIdx];
    renderQuizEditorList();
}

function updateQuizOptionText(itemIdx, optIdx, newValue) {
    const item = editingQuizItems[itemIdx];
    if (!item || !item.options) return;
    const oldVal = item.options[optIdx];
    item.options[optIdx] = newValue;
    if ((item.correct_answer || "").trim().toLowerCase() === oldVal.trim().toLowerCase()) {
        item.correct_answer = newValue;
    }
}

function addQuizEditorItem(type) {
    if (type === 'listening') {
        editingQuizItems.push({ type: 'listening', audio_url: '', transcript: '', max_plays: 2 });
    } else if (type === 'speaking') {
        editingQuizItems.push({ type: 'speaking', mode: 'qa', prompt: '', sample_answer: '' });
    } else if (type === 'passage') {
        editingQuizItems.push({ type: 'passage', content: '' });
    } else if (type === 'writing') {
        editingQuizItems.push({ type: 'writing', question: '', correct_answer: '', explanation: '' });
    } else {
        editingQuizItems.push({
            type: 'question',
            question: '',
            options: ['A. ', 'B. ', 'C. ', 'D. '],
            correct_answer: 'A. ',
            explanation: ''
        });
    }
    renderQuizEditorList();
    const listEl = document.getElementById("quiz-visual-editor-list");
    listEl?.lastElementChild?.scrollIntoView({ behavior: "smooth", block: "center" });
}

function removeQuizEditorItem(idx) {
    if (!confirm("Xóa mục này khỏi đề bài?")) return;
    editingQuizItems.splice(idx, 1);
    renderQuizEditorList();
}

async function submitSaveLesson(isEdit = false) {
    const token = getCleanToken();
    if (!token) return alert("Vui lòng đăng nhập tài khoản Admin!");

    let title = "Bài học mới";
    let lessonType = "theory";
    let timeLimit = 15;
    let subCat = "";

    const fileInput = document.getElementById("upload-file");
    const file = fileInput?.files[0];
    const audioInput = document.getElementById("upload-listening-audio");
    const audioFiles = Array.from(audioInput?.files || []);

    if (isEdit) {
        title = document.getElementById("upload-title")?.value.trim() || title;
        lessonType = document.getElementById("edit-lesson-type")?.value || "theory";
        subCat = document.getElementById("edit-lesson-keywords")?.value || "";
    } else {
        if (!file && audioFiles.length === 0) {
            showUploadFormMessage("⚠️ Vui lòng chọn file đề bài hoặc file âm thanh.", true);
            return;
        }
        const baseFile = file || audioFiles[0];
        title = baseFile.name.split('.').slice(0, -1).join('.');
        lessonType = document.getElementById("upload-lesson-type")?.value || "theory";
        subCat = document.getElementById("upload-sub-category")?.value || "";
        timeLimit = document.getElementById("upload-time-limit")?.value || 15;
    }

    const formData = new FormData();
    const rawLevel = document.getElementById("upload-lesson-level")?.value || "Lớp 10";
    const selectedLevel = (!isEdit && lessonType === "thptqg") ? "Ôn THPTQG" : rawLevel;
    const finalLessonType = (!isEdit && lessonType === "thptqg" && subCat === "theory") ? "theory" : lessonType;
    const isExerciseMode = isTestLessonType(finalLessonType) || finalLessonType === "theory";

    formData.append("title", title);
    formData.append("level", selectedLevel);
    // Sửa dòng append("summary", ...) trong submitSaveLesson()
    formData.append("summary", isEdit ? (document.getElementById("edit-lesson-summary")?.value || "") : "");
    formData.append("keywords", subCat);
    formData.append("lesson_type", finalLessonType);

    if (isExerciseMode && !isEdit) {
        formData.append("time_limit", timeLimit);
        formData.append("exercise_type", document.getElementById("upload-exercise-type")?.value || "mixed");
    }

    if (isEdit) {
        if (isExerciseMode) {
            const editedTime = document.getElementById("edit-time-limit")?.value;
            if (editedTime !== undefined && editedTime !== "") {
                formData.append("time_limit", Number(editedTime));
            }
            formData.append("quiz_data", JSON.stringify(editingQuizItems));
        } else {
            formData.append("content", document.getElementById("edit-content")?.value || "");
        }
    }

    const btnId = isEdit ? "btnSubmitEdit" : "btnSubmitLesson";
    const btn = document.getElementById(btnId);

    const isMainFileAudio = Boolean(
        file && (file.type.startsWith("audio/") || /\.(mp3|wav|m4a|ogg)$/i.test(file.name))
    );
    const targetAudioFiles = audioFiles.length > 0
        ? audioFiles
        : (!isEdit && isMainFileAudio && file ? [file] : []);

    if (file && !(!isEdit && isMainFileAudio)) {
        formData.append("file", file);
    }

    if (!isEdit && targetAudioFiles.length > 0) {
        if (btn) { btn.disabled = true; btn.innerText = `🎵 Đang tải ${targetAudioFiles.length} file âm thanh lên Drive...`; }
        try {
            const uploadedAudioUrls = [];
            for (let i = 0; i < targetAudioFiles.length; i++) {
                const af = targetAudioFiles[i];
                const audioRes = await uploadFileSmartToDrive(af, (msg) => {
                    showUploadFormMessage(`[File ${i + 1}/${targetAudioFiles.length}] ${msg}`, false);
                });
                uploadedAudioUrls.push(audioRes.audio_url);
            }
            formData.append("preuploaded_audio_urls", JSON.stringify(uploadedAudioUrls));
        } catch (audioErr) {
            showUploadFormMessage(`❌ Lỗi tải Audio: ${audioErr.message}`, true);
            if (btn) { btn.disabled = false; btn.innerText = "🚀 Xác nhận lưu dữ liệu"; }
            return;
        }
    }

    if (btn) { btn.disabled = true; btn.innerText = isEdit ? "Đang cập nhật..." : "Đang lưu & bóc đề..."; }

    let url = isEdit ? `${API_BASE}/api/lessons/${document.getElementById("edit-lesson-id")?.value}` : `${API_BASE}/api/lessons`;
    let method = isEdit ? 'PUT' : 'POST';

    try {
        const response = await fetch(url, {
            method: method,
            headers: { 'Authorization': `Bearer ${token}` },
            body: formData
        });

        if (response.ok) {
            const resData = await response.json().catch(() => ({}));
            if (isEdit) {
                alert("✅ Cập nhật dữ liệu thành công!");
                await loadSidebarLessons(true);
                switchLessonView(document.getElementById("edit-lesson-id")?.value);
            } else {
                showUploadFormMessage(
                    resData.warning ? `⚠️ ${resData.message}` : "🎉 Lưu dữ liệu thành công!",
                    Boolean(resData.warning)
                );
                await loadSidebarLessons(true);
                setTimeout(() => switchLessonView(resData.lesson_id || 'all'), resData.warning ? 2400 : 1200);
            }
        } else {
            const errData = await response.json().catch(() => ({}));
            const detailText = Array.isArray(errData.detail)
                ? errData.detail.map(d => `${d.loc?.slice(-1)[0] || ''}: ${d.msg}`).join('; ')
                : (errData.detail || 'Thao tác thất bại');
            const errMsg = `Lỗi: ${detailText}`;
            isEdit ? alert(errMsg) : showUploadFormMessage(errMsg, true);
        }
    } catch (error) {
        isEdit ? alert("❌ Lỗi kết nối máy chủ.") : showUploadFormMessage("❌ Lỗi kết nối máy chủ.", true);
    } finally {
        if (btn) { btn.disabled = false; btn.innerText = isEdit ? "💾 Cập nhật thay đổi" : "🚀 Xác nhận lưu dữ liệu"; }
    }
}

function showUploadFormMessage(text, isError) {
    const el = document.getElementById("uploadFormMessage");
    if (!el) return;
    el.style.display = "block";
    el.textContent = text;
    el.style.background = isError ? "var(--danger-soft)" : "var(--success-soft)";
    el.style.color = isError ? "var(--danger)" : "var(--success)";
    el.style.border = `1px solid ${isError ? 'var(--danger)' : 'var(--success)'}`;
}

async function deleteLesson(lessonId) {
    const token = getCleanToken();
    if (!token) return alert("Vui lòng đăng nhập tài khoản Admin!");
    if (!confirm("Bạn có chắc chắn muốn xóa bài học này?")) return;

    try {
        const response = await fetch(`${API_BASE}/api/lessons/${lessonId}`, {
            method: 'DELETE',
            headers: { 'Authorization': `Bearer ${token}` }
        });
        const result = await response.json();
        if (response.ok) {
            alert(result.message || "Đã xóa bài học.");
            await loadSidebarLessons();
            switchLessonView('all');
        } else {
            alert("Lỗi: " + result.detail);
        }
    } catch (err) {
        alert("Lỗi xóa bài học.");
    }
}

//! ==========================================
//! 4. SMART SEARCH
//! ==========================================


function speakEnglishWord(word) {
    if (!('speechSynthesis' in window) || !word) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(word);
    utter.lang = 'en-US';
    utter.rate = 0.92;
    window.speechSynthesis.speak(utter);
}

function searchSynonymWord(word) {
    const input = document.getElementById("lesson-search-input");
    if (input) input.value = word;
    smartSearch();
}

async function smartSearch() {
    const searchInput = document.getElementById("lesson-search-input") || document.getElementById("search-input");
    if (!searchInput) return;

    const queryText = searchInput.value.trim();
    if (!queryText) return alert("Vui lòng nhập từ khóa tìm kiếm!");

    const resultsContainer = document.getElementById("lessons-container") || document.getElementById("lesson-viewport");
    if (resultsContainer) {
        resultsContainer.classList.add('bare-canvas');
        resultsContainer.innerHTML = `<div style="text-align:center; padding:3rem; color:var(--text-muted);">🔍 AI đang tra cứu từ điển & ngữ pháp...</div>`;
    }

    try {
        const response = await fetch(`${API_BASE}/api/ai/smart-search`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json; charset=utf-8' },
            body: JSON.stringify({ query: queryText })
        });

        const resData = await response.json().catch(() => ({}));
        if (!resultsContainer) return;

        if (!response.ok) {
            resultsContainer.innerHTML = `<div style="text-align:center; padding:2rem; color:var(--danger);">❌ ${escapeHtml(resData.detail || "Lỗi tìm kiếm AI.")}</div>`;
            return;
        }

        resultsContainer.innerHTML = "";

        if (resData.type === "vocabulary") {
            const voc = resData.data || {};
            const rawMeaning = String(voc.meaning || "");
            const meaningParts = rawMeaning.split(/(?=\b\d+\.\s)/).map(s => s.trim()).filter(Boolean);
            const meaningHtml = meaningParts.length > 1
                ? `<ul class="vocab-meaning-list">${meaningParts.map(m => `<li>${escapeHtml(m.replace(/^\d+\.\s*/, ''))}</li>`).join('')}</ul>`
                : `<div style="font-size:1.02rem; line-height:1.6; color:var(--text-main);">${escapeHtml(rawMeaning)}</div>`;

            const phoneticHtml = voc.phonetic
                ? `<span class="vocab-phonetic">${escapeHtml(voc.phonetic)}</span>`
                : "";
            const encodedWord = encodeURIComponent(voc.word || "");

            resultsContainer.innerHTML = `
                <div class="vocab-result-card">
                    <div class="vocab-result-header">
                        <div class="vocab-word-group">
                            <h2 class="vocab-word-title">${escapeHtml(voc.word)}</h2>
                            ${phoneticHtml}
                            <button type="button" class="btn-speak-word" data-word="${encodedWord}" onclick="speakEnglishWord(decodeURIComponent(this.dataset.word))" title="Nghe phát âm">🔊</button>
                        </div>
                        <span class="vocab-pos-pill">${escapeHtml(voc.pos || '')}</span>
                    </div>

                    <div class="vocab-result-body">
                        <div>
                            <div class="vocab-section-label">Định nghĩa tiếng Việt</div>
                            ${meaningHtml}
                        </div>

                        <div>
                            <div class="vocab-section-label">Ví dụ ngữ cảnh</div>
                            <div class="vocab-example-box">
                                "${escapeHtml(voc.example)}"
                            </div>
                        </div>

                        <div>
                            <div class="vocab-section-label">Từ đồng nghĩa (Bấm để tra nhanh)</div>
                            <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:4px;">
                                ${(voc.synonyms || []).map(s => {
                                    const encodedSyn = encodeURIComponent(s || "");
                                    return `<button type="button" class="vocab-synonym-chip" data-syn="${encodedSyn}" onclick="searchSynonymWord(decodeURIComponent(this.dataset.syn))">${escapeHtml(s)}</button>`;
                                }).join('')}
                            </div>
                        </div>
                    </div>
                </div>
            `;
        } else if (resData.type === "grammar") {
            resultsContainer.classList.remove('bare-canvas');
            const matchedLessons = resData.data;
            if (!matchedLessons || matchedLessons.length === 0) {
                resultsContainer.innerHTML = `<div style="text-align:center; padding:2rem; color:var(--danger);">❌ Không tìm thấy bài học phù hợp.</div>`;
                return;
            }

            let lessonsHtml = `<h3 style="margin-top:0; margin-bottom:14px; color:var(--primary);">📚 Các bài học liên quan trong hệ thống</h3>`;
            matchedLessons.forEach(lesson => {
                lessonsHtml += `
                    <div class="home-rec-item" onclick="switchLessonView(${Number(lesson.id)})" style="margin-bottom:10px;">
                        <div>
                            <div style="font-weight:700; color:var(--primary); margin-bottom:4px;">${escapeHtml(lesson.title)}</div>
                            <p style="margin:0; font-size:0.85rem; color:var(--text-muted);">${escapeHtml(lesson.summary || '')}</p>
                        </div>
                        <span style="color:var(--primary); font-weight:700; font-size:0.85rem;">Xem →</span>
                    </div>
                `;
            });
            resultsContainer.innerHTML = lessonsHtml;
        } else {
            resultsContainer.innerHTML = `<div style="text-align:center; padding:2rem; color:var(--danger);">❌ Không tìm thấy kết quả phù hợp.</div>`;
        }
    } catch (err) {
        console.error(err);
        if (resultsContainer) {
            resultsContainer.innerHTML = `<div style="text-align:center; padding:2rem; color:var(--danger);">❌ Lỗi tìm kiếm AI.</div>`;
        }
    }
}

function formatAIResponse(rawResponse) {
    const parsed = typeof marked !== 'undefined' ? marked.parse(String(rawResponse || "")) : escapeHtml(rawResponse);
    return sanitizeHtml(parsed);
}

function getSafeUrl(url, fallback = "https://api.dicebear.com/7.x/bottts/svg?seed=Felix") {
    const clean = String(url || "").trim();
    return /^https?:\/\//i.test(clean) ? escapeHtml(clean) : fallback;
}
//! ==========================================
//! 5. AI CHAT
//! ==========================================


async function sendChatMessage() {
    const token = getCleanToken();
    if (!token) return alert("Phiên làm việc đã hết hạn. Vui lòng đăng nhập lại.");

    const inputField = document.getElementById("chat-input");
    const sendBtn = document.querySelector(".chat-input-area button");
    const msg = inputField?.value.trim();
    if (!msg || inputField.disabled) return;

    const chatBox = document.getElementById("chat-box");
    if (!chatBox) return;

    chatBox.insertAdjacentHTML("beforeend", `<div class="chat-bubble chat-user">${escapeHtml(msg)}</div>`);
    inputField.value = "";
    inputField.disabled = true;
    if (sendBtn) sendBtn.disabled = true;
    chatBox.scrollTop = chatBox.scrollHeight;

    try {
        const response = await fetch(`${API_BASE}/api/ai/chat`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json; charset=utf-8',
                'Authorization': `Bearer ${token}`
            },
            body: JSON.stringify({ token: token, message: msg })
        });

        if (response.status === 401) {
            chatBox.insertAdjacentHTML("beforeend", `<div class="chat-bubble chat-ai" style="color:var(--danger)">❌ Token hết hạn. Vui lòng đăng nhập lại.</div>`);
            return;
        }

        const data = await response.json().catch(() => ({}));
        if (data.response) {
            chatBox.insertAdjacentHTML("beforeend", `<div class="chat-bubble chat-ai">${formatAIResponse(data.response)}</div>`);
            chatBox.scrollTop = chatBox.scrollHeight;
        } else if (!response.ok) {
            chatBox.insertAdjacentHTML("beforeend", `<div class="chat-bubble chat-ai" style="color:var(--danger)">❌ ${escapeHtml(data.detail || "AI tạm thời bận.")}</div>`);
        }
        handleStreakUpdate(data.streak);
    } catch (err) {
        chatBox.insertAdjacentHTML("beforeend", `<div class="chat-bubble chat-ai" style="color:var(--danger)">❌ Lỗi kết nối AI Chat.</div>`);
    } finally {
        inputField.disabled = false;
        if (sendBtn) sendBtn.disabled = false;
        inputField.focus();
    }
}

//! ==========================================
//! 6. THÔNG TIN HỌC VIÊN & LỊCH SỬ
//! ==========================================


async function showProfileView() {
    const userInfoRaw = localStorage.getItem('user_info');
    const token = getCleanToken();
    let user = null;

    if (userInfoRaw && userInfoRaw !== "undefined" && userInfoRaw !== "null") {
        try { user = JSON.parse(userInfoRaw); } catch (e) {}
    }

    const viewport = document.getElementById('lesson-viewport');
    if (!viewport) return;
    viewport.classList.remove('bare-canvas');

    if (!user || !token) {
        viewport.innerHTML = `
            <div style="text-align: center; padding: 3rem 1rem;">
                <h2>🔑 Bạn chưa đăng nhập</h2>
                <p style="color: var(--text-muted);">Vui lòng đăng nhập để xem tiến độ làm bài.</p>
            </div>
        `;
        return;
    }

    document.querySelectorAll('.menu-item').forEach(item => item.classList.remove('active'));
    closeSidebarExplicitly();

    const isAdmin = user.email === 'hoangminhduc2009.bh@gmail.com' || user.role === 'admin';
    const roleText = isAdmin ? 'Quản trị viên' : 'Học viên Chính thức';
    const roleBg = isAdmin ? 'var(--warning-soft)' : 'var(--primary-soft)';
    const roleColor = isAdmin ? 'var(--warning)' : 'var(--primary)';

    viewport.innerHTML = `
        <div class="profile-container">
            <div style="display:flex; align-items:center; gap:16px; margin-bottom:20px; flex-wrap: wrap;">
                <img src="${user.picture || 'https://api.dicebear.com/7.x/bottts/svg?seed=Felix'}" referrerpolicy="no-referrer" style="width:72px; height:72px; border-radius:50%; border:3px solid ${roleColor}; object-fit: cover;">
                <div>
                    <h1 style="margin:0; font-size:1.4rem;">${escapeHtml(user.name) || 'Học viên'}</h1>
                    <p style="margin:4px 0; color:var(--text-muted); font-size:0.85rem; word-break: break-all;">${escapeHtml(user.email) || ''}</p>
                    <span style="display:inline-block; background:${roleBg}; color:${roleColor}; padding:3px 10px; border-radius:6px; font-weight:700; font-size:0.8rem;">${roleText}</span>
                </div>
            </div>
            <hr class="themed-divider">

            <h3 style="color:var(--text-main);">📊 Tiến độ & Lịch sử làm bài</h3>
            <div id="history-loading" style="color: var(--text-muted); margin-top: 10px;">Đang tải dữ liệu từ máy chủ...</div>
            <div id="history-content" class="hidden">
                <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap:12px; margin: 15px 0 25px 0;">
                    <div class="home-stat-mini" style="padding:1rem;">
                        <div id="stat-total-quiz" style="font-size:1.5rem; font-weight:800; color:var(--primary);">0</div>
                        <div style="font-size:0.78rem; color:var(--text-muted);">Bài đã làm</div>
                    </div>
                    <div class="home-stat-mini" style="padding:1rem;">
                        <div id="stat-total-questions" style="font-size:1.5rem; font-weight:800; color:#a855f7;">0</div>
                        <div style="font-size:0.78rem; color:var(--text-muted);">Tổng số câu</div>
                    </div>
                    <div class="home-stat-mini" style="padding:1rem;">
                        <div id="stat-avg-score" style="font-size:1.5rem; font-weight:800; color:var(--success);">0%</div>
                        <div style="font-size:0.78rem; color:var(--text-muted);">Tỷ lệ đúng</div>
                    </div>
                </div>

                <h4 style="color:var(--text-main);">📋 Chi tiết các lần nộp bài:</h4>
                <div style="overflow-x: auto;">
                    <table class="themed-table" style="margin-top: 10px; min-width: 420px;">
                        <thead>
                            <tr>
                                <th>Thời gian</th>
                                <th>Chủ đề</th>
                                <th>Kết quả</th>
                                <th>Tỷ lệ</th>
                            </tr>
                        </thead>
                        <tbody id="history-table-body"></tbody>
                    </table>
                </div>
            </div>
        </div>
    `;

    try {
        const response = await fetch(`${API_BASE}/api/ai/quiz/history`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });

        if (!response.ok) throw new Error("Không thể tải lịch sử.");

        const historyList = await response.json();
        document.getElementById("history-loading")?.classList.add("hidden");
        document.getElementById("history-content")?.classList.remove("hidden");

        if (historyList.length === 0) {
            document.getElementById("history-content").innerHTML = `<p style="color:var(--text-muted);">Bạn chưa có lịch sử làm bài tập nào trên hệ thống.</p>`;
            return;
        }

        let totalQuestions = 0;
        let totalCorrect = 0;
        let tableRows = "";

        historyList.forEach(item => {
            totalQuestions += item.total_questions;
            totalCorrect += item.correct_answers;
            const dateStr = new Date(item.created_at).toLocaleString('vi-VN');

            tableRows += `
                <tr>
                    <td style="color: var(--text-muted);">${dateStr}</td>
                    <td style="font-weight: 600;">${escapeHtml(item.topic)}</td>
                    <td>${item.correct_answers} / ${item.total_questions}</td>
                    <td style="font-weight: 700; color: ${item.percentage >= 70 ? 'var(--success)' : 'var(--danger)'}">${item.percentage}%</td>
                </tr>
            `;
        });

        document.getElementById("stat-total-quiz").innerText = historyList.length;
        document.getElementById("stat-total-questions").innerText = totalQuestions;
        const avgPercentage = totalQuestions > 0 ? ((totalCorrect / totalQuestions) * 100).toFixed(1) : 0;
        document.getElementById("stat-avg-score").innerText = `${avgPercentage}%`;
        document.getElementById("history-table-body").innerHTML = tableRows;

    } catch (err) {
        console.error("Lỗi tải lịch sử:", err);
        document.getElementById("history-loading").innerText = "❌ Lỗi kết nối máy chủ khi lấy dữ liệu lịch sử.";
    }
}

//! ==========================================
//! 7. FLASHCARD TỪ VỰNG
//! ==========================================

function flashcardPlaceholderStyle(word) {
    const colors = ["#3b82f6", "#8b5cf6", "#ec4899", "#f59e0b", "#16a34a", "#0ea5e9", "#ef4444"];
    const idx = (word || "?").charCodeAt(0) % colors.length;
    return `linear-gradient(135deg, ${colors[idx]}, ${colors[(idx + 3) % colors.length]})`;
}

function handleFlashcardImageError(imgEl) {
    const word = imgEl.getAttribute("alt") || "?";
    const placeholder = document.createElement("div");
    placeholder.className = "flashcard-image flashcard-image-placeholder";
    placeholder.style.background = flashcardPlaceholderStyle(word);
    placeholder.innerText = "🖼️";
    imgEl.replaceWith(placeholder);
}

async function showFlashcardView() {
    document.querySelectorAll('.menu-item').forEach(item => item.classList.remove('active'));
    document.querySelector('.menu-item[data-id="flashcards"]')?.classList.add('active');
    closeSidebarExplicitly();

    const viewport = document.getElementById('lesson-viewport');
    if (!viewport) return;
    viewport.classList.remove('bare-canvas');

    viewport.innerHTML = `
        <h1>🗂️ Flashcard Từ vựng</h1>
        <p style="color: var(--text-muted); font-size: 0.9rem; margin-bottom: 1.25rem;">
            Nhập một chủ đề (ví dụ: "Animals", "School Subjects", "Emotions"), AI sẽ tạo bộ từ vựng kèm phiên âm IPA, nghĩa, ví dụ và ảnh minh họa.
        </p>

        <div class="flashcard-wrapper-box">
            <div style="display: flex; gap: 8px; margin-bottom: 1rem; flex-wrap: wrap;">
                <input type="text" id="flashcard-topic-input" class="form-control" style="flex: 1; min-width: 180px;" placeholder="Nhập chủ đề từ vựng..." onkeypress="if(event.key === 'Enter') generateFlashcards()">
                <input type="number" id="flashcard-count-input" class="form-control" value="10" min="4" max="20" style="width: 85px;" title="Số lượng thẻ">
                <button class="btn btn-primary" onclick="generateFlashcards()">🚀 Tạo bằng AI</button>
                ${isCurrentUserAdmin() ? `<button class="btn btn-success" onclick="openFlashcardEditorModal(null)">➕ Thêm thẻ thủ công</button>` : ''}
            </div>

            <div id="flashcard-topics-bar" style="margin-bottom: 1.25rem;">
                <div style="font-size: 0.8rem; color: var(--text-muted); margin-bottom: 6px; font-weight: 600;">📚 Chủ đề đã có sẵn:</div>
                <div id="flashcard-topics-chips" style="display: flex; gap: 8px; flex-wrap: wrap;">
                    <span style="font-size: 0.85rem; color: var(--text-muted);">Đang tải...</span>
                </div>
            </div>

            <div id="flashcard-study-area">
                <div style="text-align: center; color: var(--text-muted); padding: 2.5rem 1rem; background: var(--bg-surface); border-radius: 12px; border: 1px dashed var(--border-color);">
                    Chọn một chủ đề có sẵn phía trên hoặc nhập chủ đề mới để bắt đầu lật thẻ học từ.
                </div>
            </div>
        </div>
    `;

    loadFlashcardTopics();
}

async function loadFlashcardTopics() {
    const chipsContainer = document.getElementById("flashcard-topics-chips");
    if (!chipsContainer) return;

    try {
        const response = await fetch(`${API_BASE}/api/flashcards/topics`);
        const topics = await response.json();

        if (!topics || topics.length === 0) {
            chipsContainer.innerHTML = `<span style="font-size: 0.85rem; color: var(--text-muted);">Chưa có bộ từ vựng nào. Hãy tạo bộ đầu tiên!</span>`;
            return;
        }

        chipsContainer.innerHTML = topics.map(t => `
            <span data-topic="${encodeURIComponent(t.topic || '')}" onclick="loadFlashcardsByTopic(decodeURIComponent(this.dataset.topic))" class="quiz-topic-chip">
                ${escapeHtml(t.topic)} (${t.total})
            </span>
        `).join('');
    } catch (err) {
        console.error("Lỗi tải chủ đề flashcard:", err);
        chipsContainer.innerHTML = `<span style="font-size: 0.85rem; color: var(--danger);">Không thể tải danh sách chủ đề.</span>`;
    }
}

async function generateFlashcards() {
    const topicInput = document.getElementById("flashcard-topic-input");
    const countInput = document.getElementById("flashcard-count-input");
    const topic = topicInput ? topicInput.value.trim() : "";
    let count = countInput ? parseInt(countInput.value, 10) : 10;
    if (isNaN(count) || count <= 0) count = 10;

    if (!topic) return alert("Vui lòng nhập chủ đề từ vựng!");

    const studyArea = document.getElementById("flashcard-study-area");
    if (studyArea) {
        studyArea.innerHTML = `<div style="text-align:center; padding:3rem; color:var(--primary);">🤖 AI đang biên soạn bộ flashcard "${escapeHtml(topic)}"...</div>`;
    }

    try {
        const response = await fetch(`${API_BASE}/api/ai/flashcards/generate`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json; charset=utf-8' },
            body: JSON.stringify({ topic: topic, count: count })
        });

        if (!response.ok) throw new Error("Lỗi tạo flashcard từ server.");

        const data = await response.json();
        if (!data.cards || data.cards.length === 0) {
            if (studyArea) studyArea.innerHTML = `<div style="text-align:center; padding:2rem; color:var(--danger);">Không tạo được thẻ nào cho chủ đề này.</div>`;
            return;
        }

        await loadFlashcardProgressMap();
        renderFlashcardStudy(data.cards, data.topic || topic);
        loadFlashcardTopics();
    } catch (error) {
        console.error("Lỗi generateFlashcards:", error);
        if (studyArea) studyArea.innerHTML = `<div style="text-align:center; padding:2rem; color:var(--danger);">❌ ${error.message}</div>`;
    }
}

async function loadFlashcardsByTopic(topic) {
    const studyArea = document.getElementById("flashcard-study-area");
    if (studyArea) {
        studyArea.innerHTML = `<div style="text-align:center; padding:3rem; color:var(--primary);">Đang tải bộ thẻ "${escapeHtml(topic)}"...</div>`;
    }
    try {
        const response = await fetch(`${API_BASE}/api/flashcards?topic=${encodeURIComponent(topic)}`);
        const cards = await response.json();
        if (!cards || cards.length === 0) {
            if (studyArea) studyArea.innerHTML = `<div style="text-align:center; padding:2rem; color:var(--danger);">Chủ đề này chưa có thẻ nào.</div>`;
            return;
        }
        await loadFlashcardProgressMap();
        renderFlashcardStudy(cards, topic);
    } catch (err) {
        console.error("Lỗi tải flashcard theo chủ đề:", err);
        if (studyArea) studyArea.innerHTML = `<div style="text-align:center; padding:2rem; color:var(--danger);">❌ Không thể tải bộ thẻ.</div>`;
    }
}

async function loadFlashcardProgressMap() {
    const token = getCleanToken();
    currentFlashcardProgress = {};
    if (!token) return;

    try {
        const response = await fetch(`${API_BASE}/api/flashcards/progress`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (response.ok) {
            currentFlashcardProgress = await response.json();
        }
    } catch (err) {
        console.error("Lỗi tải tiến độ flashcard:", err);
    }
}

function isFlashcardAutoSpeakEnabled() {
    return localStorage.getItem('moes_fc_autospeak') !== 'false';
}

function toggleFlashcardAutoSpeak() {
    const next = !isFlashcardAutoSpeakEnabled();
    localStorage.setItem('moes_fc_autospeak', String(next));
    const btn = document.getElementById("fc-autospeak-btn");
    if (btn) {
        btn.classList.toggle("off", !next);
        btn.innerHTML = next ? "🔊 Tự đọc: BẬT" : "🔇 Tự đọc: TẮT";
    }
    if (next && currentFlashcards[currentFlashcardIndex]) {
        speakEnglishWord(currentFlashcards[currentFlashcardIndex].word);
    }
}

function setFlashcardFilter(filterMode) {
    currentFlashcardFilter = filterMode;
    currentFlashcardIndex = 0;
    renderFlashcardStudy(allTopicFlashcards, currentFlashcardTopic, true);
}

function renderFlashcardStudy(cards, topic, isFilterSwitch = false) {
    if (!isFilterSwitch) {
        allTopicFlashcards = cards;
        currentFlashcardFilter = "all";
        currentFlashcardIndex = 0;
    }
    currentFlashcardTopic = topic;

    const studyArea = document.getElementById("flashcard-study-area");
    if (!studyArea) return;

    const totalAll = allTopicFlashcards.length;
    const knownCount = allTopicFlashcards.filter(c => currentFlashcardProgress[c.id] === "known").length;
    const unlearnedCount = totalAll - knownCount;

    if (currentFlashcardFilter === "unlearned") {
        currentFlashcards = allTopicFlashcards.filter(c => currentFlashcardProgress[c.id] !== "known");
    } else if (currentFlashcardFilter === "known") {
        currentFlashcards = allTopicFlashcards.filter(c => currentFlashcardProgress[c.id] === "known");
    } else {
        currentFlashcards = [...allTopicFlashcards];
    }

    if (currentFlashcardIndex >= currentFlashcards.length) {
        currentFlashcardIndex = 0;
    }

    const adminToolbarHtml = isCurrentUserAdmin() ? `
     <div style="display:flex; gap:6px; flex-wrap:wrap; margin-bottom:12px; padding:10px 12px; background:var(--bg-surface); border:1px solid var(--border-color); border-radius:10px; justify-content:space-between; align-items:center;">
         <span style="font-size:0.8rem; font-weight:700; color:var(--warning);">👑 Quản trị bộ thẻ:</span>
         <div style="display:flex; gap:6px; flex-wrap:wrap;">
             <button class="btn btn-sm btn-success" onclick="openFlashcardEditorModal(null)">➕ Thêm thẻ</button>
             ${currentFlashcards.length > 0 ? `
                 <button class="btn btn-sm" style="background:var(--warning); color:#fff;" onclick="openFlashcardEditorModal(currentFlashcards[currentFlashcardIndex])">✏️ Sửa thẻ này</button>
                 <button class="btn btn-sm btn-danger" onclick="deleteCurrentFlashcard()">🗑️ Xóa thẻ này</button>
             ` : ''}
             <button class="btn btn-sm btn-outline-danger" onclick="deleteCurrentFlashcardDeck()">💥 Xóa cả bộ</button>
         </div>
     </div>
 ` : "";

    const autoSpeakOn = isFlashcardAutoSpeakEnabled();

    const filterBarHtml = `
        <div class="fc-control-bar">
            <div class="fc-filter-group">
                <button type="button" class="fc-filter-btn ${currentFlashcardFilter === 'all' ? 'active' : ''}" onclick="setFlashcardFilter('all')">
                    Tất cả (${totalAll})
                </button>
                <button type="button" class="fc-filter-btn ${currentFlashcardFilter === 'unlearned' ? 'active' : ''}" onclick="setFlashcardFilter('unlearned')">
                    ⏳ Chưa thuộc (${unlearnedCount})
                </button>
                <button type="button" class="fc-filter-btn ${currentFlashcardFilter === 'known' ? 'active' : ''}" onclick="setFlashcardFilter('known')">
                    ✅ Đã thuộc (${knownCount})
                </button>
            </div>
            <button type="button" id="fc-autospeak-btn" class="fc-audio-toggle ${autoSpeakOn ? '' : 'off'}" onclick="toggleFlashcardAutoSpeak()">
                ${autoSpeakOn ? "🔊 Tự đọc: BẬT" : "🔇 Tự đọc: TẮT"}
            </button>
        </div>
    `;

    if (currentFlashcards.length === 0) {
        const emptyMsg = currentFlashcardFilter === "unlearned"
            ? "🎉 Tuyệt vời! Bạn đã thuộc hết toàn bộ từ vựng trong chủ đề này."
            : "Chưa có thẻ nào trong mục lọc này.";
        studyArea.innerHTML = `
            ${adminToolbarHtml}
            ${filterBarHtml}
            <div style="text-align:center; padding:2.5rem 1rem; background:var(--bg-surface); border-radius:12px; border:1px dashed var(--border-color); color:var(--text-secondary);">
                <div style="font-size:1rem; font-weight:600; margin-bottom:10px;">${emptyMsg}</div>
                <button class="btn btn-primary btn-sm" onclick="setFlashcardFilter('all')">Xem lại tất cả thẻ</button>
            </div>
        `;
        return;
    }

    studyArea.innerHTML = `
        ${adminToolbarHtml}
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom: 0.75rem;">
            <h3 style="margin:0; color: var(--primary);">📖 ${escapeHtml(topic)}</h3>
            <span id="flashcard-position" style="font-size:0.85rem; color:var(--text-muted); font-weight:600;"></span>
        </div>
        ${filterBarHtml}
        <div id="flashcard-progress-dots" style="display:flex; gap:5px; flex-wrap:wrap; margin-bottom:1rem;"></div>

        <div class="flashcard-stage">
            <div class="flashcard" id="flashcard-el" onclick="flipCurrentFlashcard()">
                <div class="flashcard-inner" id="flashcard-inner">
                    <div class="flashcard-face flashcard-front" id="flashcard-front"></div>
                    <div class="flashcard-face flashcard-back" id="flashcard-back"></div>
                </div>
            </div>
        </div>

        <div class="flashcard-nav">
            <button class="btn btn-secondary" onclick="navigateFlashcard(-1)">⬅️ Trước</button>
            <button class="btn btn-danger" onclick="markCurrentFlashcard('learning')">❌ Chưa thuộc</button>
            <button class="btn btn-success" onclick="markCurrentFlashcard('known')">✅ Đã thuộc</button>
            <button class="btn btn-secondary" onclick="navigateFlashcard(1)">Tiếp ➡️</button>
        </div>

        <div class="fc-shortcut-hint">
            Phím tắt: <kbd>Space</kbd> Lật thẻ • <kbd>←</kbd> <kbd>→</kbd> Chuyển thẻ • <kbd>S</kbd> Nghe phát âm • <kbd>1</kbd> Chưa thuộc • <kbd>2</kbd> Đã thuộc
        </div>
    `;

    renderCurrentFlashcardFace();
    renderFlashcardDots();
}

function openFlashcardEditorModal(card = null) {
    if (!isCurrentUserAdmin()) return;
    const isEdit = Boolean(card && card.id);
    const defaultTopic = isEdit ? card.topic : (currentFlashcardTopic || document.getElementById("flashcard-topic-input")?.value.trim() || "");

    const overlay = document.createElement("div");
    overlay.className = "admin-modal-overlay";
    overlay.id = "flashcard-editor-modal";
    overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };

    overlay.innerHTML = `
        <div class="admin-modal">
            <div class="admin-modal-header">
                <h3 style="margin:0; font-size:1.05rem;">${isEdit ? `✏️ Chỉnh sửa thẻ: ${escapeHtml(card.word)}` : '➕ Thêm thẻ Flashcard mới'}</h3>
                <button class="close-sidebar-btn" onclick="document.getElementById('flashcard-editor-modal')?.remove()">✕</button>
            </div>
            <div class="admin-modal-body">
                <div class="form-group">
                    <label>Chủ đề (Topic) *</label>
                    <input type="text" id="fc-edit-topic" class="form-control" value="${escapeHtml(defaultTopic)}" placeholder="VD: Environment, Animals...">
                </div>
                <div style="display:grid; grid-template-columns: 1.4fr 1fr 0.7fr; gap:10px; margin-bottom:1rem;">
                    <div>
                        <label class="custom-quiz-label">Từ vựng *</label>
                        <input type="text" id="fc-edit-word" class="form-control" value="${escapeHtml(card?.word || '')}" placeholder="VD: sustainable">
                    </div>
                    <div>
                        <label class="custom-quiz-label">Phiên âm IPA</label>
                        <input type="text" id="fc-edit-phonetic" class="form-control" value="${escapeHtml(card?.phonetic || '')}" placeholder="/səˈsteɪ.nə.bəl/">
                    </div>
                    <div>
                        <label class="custom-quiz-label">Từ loại</label>
                        <input type="text" id="fc-edit-pos" class="form-control" value="${escapeHtml(card?.part_of_speech || '')}" placeholder="adj">
                    </div>
                </div>
                <div class="form-group">
                    <label>Nghĩa tiếng Việt *</label>
                    <input type="text" id="fc-edit-meaning" class="form-control" value="${escapeHtml(card?.meaning || '')}" placeholder="VD: Bền vững, có thể duy trì lâu dài">
                </div>
                <div class="form-group">
                    <label>Câu ví dụ tiếng Anh</label>
                    <input type="text" id="fc-edit-ex-en" class="form-control" value="${escapeHtml(card?.example_en || '')}">
                </div>
                <div class="form-group">
                    <label>Dịch nghĩa câu ví dụ</label>
                    <input type="text" id="fc-edit-ex-vi" class="form-control" value="${escapeHtml(card?.example_vi || '')}">
                </div>
                <div class="form-group">
                    <label>Link ảnh minh họa (Bỏ trống để tự lấy ảnh theo từ vựng)</label>
                    <input type="text" id="fc-edit-img" class="form-control" value="${escapeHtml(card?.image_url || '')}" placeholder="https://...">
                </div>
                <div style="display:flex; justify-content:flex-end; gap:8px;">
                    <button class="btn btn-secondary" onclick="document.getElementById('flashcard-editor-modal')?.remove()">Hủy</button>
                    <button class="btn btn-success" id="btn-save-fc" onclick="saveFlashcardFromModal(${isEdit ? card.id : 'null'})">💾 Lưu thẻ</button>
                </div>
            </div>
        </div>
    `;
    document.body.appendChild(overlay);
}

async function saveFlashcardFromModal(cardId) {
    const token = getCleanToken();
    const payload = {
        topic: document.getElementById("fc-edit-topic")?.value.trim(),
        word: document.getElementById("fc-edit-word")?.value.trim(),
        phonetic: document.getElementById("fc-edit-phonetic")?.value.trim(),
        part_of_speech: document.getElementById("fc-edit-pos")?.value.trim(),
        meaning: document.getElementById("fc-edit-meaning")?.value.trim(),
        example_en: document.getElementById("fc-edit-ex-en")?.value.trim(),
        example_vi: document.getElementById("fc-edit-ex-vi")?.value.trim(),
        image_url: document.getElementById("fc-edit-img")?.value.trim(),
    };

    if (!payload.topic || !payload.word || !payload.meaning) {
        return alert("⚠️ Vui lòng nhập đầy đủ Chủ đề, Từ vựng và Nghĩa tiếng Việt!");
    }

    const btn = document.getElementById("btn-save-fc");
    if (btn) { btn.disabled = true; btn.innerText = "Đang lưu..."; }

    const isEdit = Boolean(cardId);
    const url = isEdit ? `${API_BASE}/api/admin/flashcards/${cardId}` : `${API_BASE}/api/admin/flashcards`;
    const method = isEdit ? 'PUT' : 'POST';

    try {
        const res = await fetch(url, {
            method,
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`
            },
            body: JSON.stringify(payload)
        });

        if (res.ok) {
            document.getElementById("flashcard-editor-modal")?.remove();
            await loadFlashcardTopics();
            await loadFlashcardsByTopic(payload.topic);
        } else {
            const err = await res.json().catch(() => ({}));
            alert(`❌ Lỗi: ${err.detail || 'Không thể lưu thẻ flashcard.'}`);
        }
    } catch (e) {
        alert("❌ Lỗi kết nối máy chủ.");
    } finally {
        if (btn) { btn.disabled = false; btn.innerText = "💾 Lưu thẻ"; }
    }
}

async function deleteCurrentFlashcard() {
    if (!isCurrentUserAdmin()) return;
    const card = currentFlashcards[currentFlashcardIndex];
    if (!card) return;

    if (!confirm(`Bạn có chắc chắn muốn xóa từ "${card.word}" khỏi bộ "${card.topic}" không?`)) return;

    const token = getCleanToken();
    try {
        const res = await fetch(`${API_BASE}/api/admin/flashcards/${card.id}`, {
            method: 'DELETE',
            headers: { 'Authorization': `Bearer ${token}` }
        });

        if (res.ok) {
            allTopicFlashcards = allTopicFlashcards.filter(c => c.id !== card.id);
            await loadFlashcardTopics();

            if (allTopicFlashcards.length === 0) {
                document.getElementById("flashcard-study-area").innerHTML = `
                    <div style="text-align: center; color: var(--text-muted); padding: 2.5rem 1rem; background: var(--bg-surface); border-radius: 12px; border: 1px dashed var(--border-color);">
                        Bộ thẻ này đã trống. Hãy chọn chủ đề khác hoặc thêm thẻ mới.
                    </div>
                `;
            } else {
                renderFlashcardStudy(allTopicFlashcards, currentFlashcardTopic, true);
            }
        } else {
            const err = await res.json().catch(() => ({}));
            alert(`❌ Lỗi: ${err.detail || 'Không thể xóa thẻ.'}`);
        }
    } catch (e) {
        alert("❌ Lỗi kết nối máy chủ.");
    }
}


async function deleteCurrentFlashcardDeck() {
    if (!isCurrentUserAdmin()) return;
    const topic = currentFlashcardTopic;
    if (!topic) return;

    const total = allTopicFlashcards.length;
    if (!confirm(`⚠️ CẢNH BÁO: Bạn có chắc chắn muốn XÓA TOÀN BỘ bộ thẻ "${topic}" (gồm ${total} thẻ) không? Hành động này không thể hoàn tác!`)) {
        return;
    }

    const token = getCleanToken();
    try {
        const res = await fetch(`${API_BASE}/api/admin/flashcard-topics?topic=${encodeURIComponent(topic)}`, {
            method: 'DELETE',
            headers: { 'Authorization': `Bearer ${token}` }
        });

        const data = await res.json().catch(() => ({}));
        if (res.ok) {
            alert(`✅ ${data.message || `Đã xóa bộ thẻ "${topic}".`}`);
            allTopicFlashcards = [];
            currentFlashcards = [];
            currentFlashcardTopic = "";
            await loadFlashcardTopics();

            const studyArea = document.getElementById("flashcard-study-area");
            if (studyArea) {
                studyArea.innerHTML = `
                    <div style="text-align: center; color: var(--text-muted); padding: 2.5rem 1rem; background: var(--bg-surface); border-radius: 12px; border: 1px dashed var(--border-color);">
                        Đã xóa bộ thẻ. Chọn một chủ đề khác phía trên hoặc nhập chủ đề mới để bắt đầu học.
                    </div>
                `;
            }
        } else {
            alert(`❌ Lỗi: ${data.detail || 'Không thể xóa bộ thẻ.'}`);
        }
    } catch (e) {
        alert("❌ Lỗi kết nối máy chủ.");
    }
}



function renderCurrentFlashcardFace(shouldAutoSpeak = true) {
    const card = currentFlashcards[currentFlashcardIndex];
    if (!card) return;

    const inner = document.getElementById("flashcard-inner");
    if (inner) inner.classList.remove("is-flipped");

    const positionEl = document.getElementById("flashcard-position");
    if (positionEl) positionEl.innerText = `${currentFlashcardIndex + 1} / ${currentFlashcards.length}`;

    const front = document.getElementById("flashcard-front");
    const back = document.getElementById("flashcard-back");
    if (!front || !back) return;

    const imageHtml = card.image_url
        ? `<img src="${card.image_url}" alt="${escapeHtml(card.word)}" class="flashcard-image" onerror="handleFlashcardImageError(this)">`
        : `<div class="flashcard-image flashcard-image-placeholder" style="background:${flashcardPlaceholderStyle(card.word)};">🖼️</div>`;

    const encodedWord = encodeURIComponent(card.word || "");
    const encodedEx = encodeURIComponent(card.example_en || "");

    front.innerHTML = `
        ${imageHtml}
        <div class="fc-word-row">
            <div class="flashcard-word">${escapeHtml(card.word)}</div>
            <button type="button" class="fc-speak-btn" data-speak="${encodedWord}" onclick="event.stopPropagation(); speakEnglishWord(decodeURIComponent(this.dataset.speak))" title="Nghe phát âm (Phím S)">🔊</button>
        </div>
        <div class="flashcard-phonetic">${escapeHtml(card.phonetic) || ''}</div>
        <div class="flashcard-hint">👆 Nhấn thẻ hoặc Space để xem nghĩa</div>
    `;

    back.innerHTML = `
        <div style="display:flex; align-items:center; gap:8px;">
            <span class="flashcard-pos">${escapeHtml(card.part_of_speech) || ''}</span>
            <button type="button" class="fc-speak-btn" style="width:30px; height:30px; font-size:0.85rem;" data-speak="${encodedWord}" onclick="event.stopPropagation(); speakEnglishWord(decodeURIComponent(this.dataset.speak))" title="Nghe lại từ">🔊</button>
        </div>
        <div class="flashcard-meaning">${escapeHtml(card.meaning) || ''}</div>
        <div class="flashcard-example">
            <div>
                📝 ${escapeHtml(card.example_en) || ''}
                ${card.example_en ? `<button type="button" class="fc-speak-mini" data-speak="${encodedEx}" onclick="event.stopPropagation(); speakEnglishWord(decodeURIComponent(this.dataset.speak))" title="Nghe câu ví dụ">🔊</button>` : ''}
            </div>
            <div style="color: var(--text-muted); font-style: italic; margin-top:4px;">${escapeHtml(card.example_vi) || ''}</div>
        </div>
    `;

    if (shouldAutoSpeak && isFlashcardAutoSpeakEnabled()) {
        speakEnglishWord(card.word);
    }
}

function renderFlashcardDots() {
    const dotsContainer = document.getElementById("flashcard-progress-dots");
    if (!dotsContainer) return;

    dotsContainer.innerHTML = currentFlashcards.map((card, idx) => {
        const status = currentFlashcardProgress[card.id] || "new";
        let color = "var(--border-strong)";
        if (status === "known") color = "var(--success)";
        else if (status === "learning") color = "var(--warning)";
        const activeStyle = idx === currentFlashcardIndex ? "outline: 2px solid var(--primary); outline-offset: 2px; transform: scale(1.15);" : "";
        return `<span onclick="jumpToFlashcard(${idx})" title="${escapeHtml(card.word)}" style="cursor:pointer; width:12px; height:12px; border-radius:50%; background:${color}; display:inline-block; transition:transform 0.15s; ${activeStyle}"></span>`;
    }).join('');
}

function flipCurrentFlashcard() {
    document.getElementById("flashcard-inner")?.classList.toggle("is-flipped");
}

function navigateFlashcard(direction) {
    if (currentFlashcards.length === 0) return;
    currentFlashcardIndex = (currentFlashcardIndex + direction + currentFlashcards.length) % currentFlashcards.length;
    renderCurrentFlashcardFace(true);
    renderFlashcardDots();
}

function jumpToFlashcard(idx) {
    currentFlashcardIndex = idx;
    renderCurrentFlashcardFace(true);
    renderFlashcardDots();
}

async function markCurrentFlashcard(status) {
    const token = getCleanToken();
    const card = currentFlashcards[currentFlashcardIndex];
    if (!card) return;

    if (!token) {
        alert("Vui lòng đăng nhập để lưu tiến độ học flashcard!");
        navigateFlashcard(1);
        return;
    }

    currentFlashcardProgress[card.id] = status;

    try {
        const response = await fetch(`${API_BASE}/api/flashcards/progress`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: token, flashcard_id: card.id, status: status })
        });
        if (response.ok) {
            const resultData = await response.json();
            handleStreakUpdate(resultData.streak);
        }
    } catch (err) {
        console.error("Lỗi lưu tiến độ flashcard:", err);
    }

    if (currentFlashcardFilter !== "all") {
        renderFlashcardStudy(allTopicFlashcards, currentFlashcardTopic, true);
    } else {
        renderFlashcardStudy(allTopicFlashcards, currentFlashcardTopic, true);
        navigateFlashcard(1);
    }
}

document.addEventListener("keydown", (e) => {
    const fcEl = document.getElementById("flashcard-el");
    if (!fcEl || currentFlashcards.length === 0) return;

    const tag = document.activeElement?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (document.querySelector(".admin-modal-overlay")) return;

    if (e.code === "Space") {
        e.preventDefault();
        flipCurrentFlashcard();
    } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        navigateFlashcard(-1);
    } else if (e.key === "ArrowRight") {
        e.preventDefault();
        navigateFlashcard(1);
    } else if (e.key === "1") {
        e.preventDefault();
        markCurrentFlashcard("learning");
    } else if (e.key === "2") {
        e.preventDefault();
        markCurrentFlashcard("known");
    } else if (e.key === "s" || e.key === "S") {
        e.preventDefault();
        const card = currentFlashcards[currentFlashcardIndex];
        if (card) speakEnglishWord(card.word);
    }
});


//! ==========================================
//! 8. LÀM BÀI TẬP & CHẤM ĐIỂM
//! ==========================================
function renderExerciseLobby(lesson, viewport, isAdmin = false) {
    let quizList = [];
    try {
        quizList = JSON.parse(lesson.quiz_data || "[]");
        if (!Array.isArray(quizList)) quizList = [];
    } catch (e) {
        viewport.innerHTML = `<p style="color:var(--danger);">❌ Lỗi dữ liệu đề bài.</p>`;
        return;
    }

    const questionItems = quizList.filter(q => q.type !== 'passage' && q.type !== 'listening');
    const totalQuestions = questionItems.length;

    const hasListening = quizList.some(q => q.type === 'listening');
    const hasSpeaking = questionItems.some(q => q.type === 'speaking');
    const hasPassage = quizList.some(q => q.type === 'passage');
    const hasWriting = questionItems.some(q => q.type === 'writing' || (!Array.isArray(q.options) && q.type !== 'speaking'));
    const hasMCQ = questionItems.some(q => q.type !== 'writing' && q.type !== 'speaking' && Array.isArray(q.options));

    const structureTags = [];
    if (hasListening) structureTags.push("🎧 Listening");
    if (hasSpeaking) structureTags.push("🎙️ Speaking");
    if (hasPassage || hasMCQ) structureTags.push("📖 Reading / Trắc nghiệm");
    if (hasWriting) structureTags.push("✍️ Writing");
    const structureText = structureTags.length > 0 ? structureTags.join(" • ") : "Tổng hợp";

    const timeText = (lesson.time_limit && lesson.time_limit > 0) ? `${lesson.time_limit} phút` : "Không giới hạn";
    pendingExerciseSession = { lesson, isAdmin };

    let adminQuickBar = isAdmin ? `
        <div style="display:flex; justify-content:flex-end; gap:8px; margin-bottom:12px; flex-wrap:wrap;">
            <button class="btn btn-sm" style="background:var(--warning); color:#fff;" onclick="showEditForm(${lesson.id})">✏️ Biên soạn đề & Audio</button>
            <button class="btn btn-sm btn-danger" onclick="deleteLesson(${lesson.id})">🗑️ Xóa đề</button>
        </div>
    ` : "";

    viewport.innerHTML = `
        <div class="exam-lobby-wrapper">
            <div class="exam-lobby-header">
                <div class="exam-lobby-badge">📝 Thông tin bài luyện tập / kiểm tra</div>
                <h1 class="exam-lobby-title">${escapeHtml(lesson.title)}</h1>
            </div>

            <div class="exam-lobby-body">
                ${adminQuickBar}
                <div class="exam-lobby-stats">
                    <div class="exam-stat-box">
                        <div class="exam-stat-icon">⏱️</div>
                        <div class="exam-stat-value">${timeText}</div>
                        <div class="exam-stat-label">Thời gian làm bài</div>
                    </div>
                    <div class="exam-stat-box">
                        <div class="exam-stat-icon">📋</div>
                        <div class="exam-stat-value">${totalQuestions} câu</div>
                        <div class="exam-stat-label">Số lượng câu hỏi</div>
                    </div>
                    <div class="exam-stat-box">
                        <div class="exam-stat-icon">🧩</div>
                        <div class="exam-stat-value" style="font-size:0.9rem;">${structureText}</div>
                        <div class="exam-stat-label">Kỹ năng</div>
                    </div>
                </div>

                <ul class="exam-lobby-rules">
                    <li>• Với phần <b>Listening</b>, hệ thống giới hạn số lượt nghe theo quy định đề thi và chỉ hiện Transcript sau khi nộp bài.</li>
                    <li>• Với phần <b>Speaking</b>, vui lòng cấp quyền Micro để ghi âm và nhận điểm đánh giá phát âm từ AI.</li>
                </ul>

                <div class="exam-lobby-actions">
                    <button class="btn-start-exam" onclick="startSavedExercise()">🚀 Bắt đầu làm bài</button>
                    <button class="btn btn-secondary" style="width:100%;" onclick="switchLessonView('all')">← Quay lại Trang chủ</button>
                </div>
            </div>
        </div>
    `;
}


function startSavedExercise() {
    if (!pendingExerciseSession) return;
    const viewport = document.getElementById('lesson-viewport');
    if (!viewport) return;

    const { lesson, isAdmin } = pendingExerciseSession;
    renderSavedExercise(lesson, viewport, isAdmin);
}

//! ==========================================
//! TỰ TẠO BÀI TẬP AI (HỌC VIÊN TỰ LUYỆN)
//! ==========================================

function selectCustomQuizGrade(levelLabel) {
    const levelInput = document.getElementById("custom-quiz-level");
    if (levelInput) levelInput.value = levelLabel;

    document.querySelectorAll(".ai-grade-tab").forEach(btn => {
        btn.classList.toggle("active", btn.dataset.grade === levelLabel);
    });

    const chipsBox = document.getElementById("custom-quiz-chips-box");
    const topics = AI_QUIZ_TOPICS_BY_LEVEL[levelLabel] || AI_QUIZ_TOPICS_BY_LEVEL["Pre-Intermediate"];
    if (chipsBox) {
        chipsBox.innerHTML = topics.map(tag => `
            <button type="button" class="quiz-topic-chip" data-tag="${encodeURIComponent(tag)}" onclick="document.getElementById('custom-quiz-topic').value=decodeURIComponent(this.dataset.tag)">
                + ${escapeHtml(tag)}
            </button>
        `).join("");
    }
}

function showCustomQuizView(event) {
    document.querySelectorAll('.menu-item').forEach(item => item.classList.remove('active'));
    document.querySelector('.menu-item[data-id="custom-quiz"]')?.classList.add('active');
    closeSidebarExplicitly();

    const viewport = document.getElementById('lesson-viewport');
    if (!viewport) return;
    viewport.classList.remove('bare-canvas');

    const defaultLevel = "Pre-Intermediate";

    viewport.innerHTML = `
        <div class="custom-quiz-container">
            <div class="custom-quiz-header">
                <span class="custom-quiz-badge">✨ AI WORKOUT GENERATOR</span>
                <h1>Tự tạo bài tập luyện tập với AI</h1>
                <p>Chọn trình độ mục tiêu và nhập chủ đề bạn muốn ôn tập, AI sẽ thiết kế đề trắc nghiệm chuẩn cấu trúc kèm giải thích chi tiết.</p>
            </div>

            <div class="custom-quiz-card">
                <label class="custom-quiz-label">1. Chọn trình độ (Level) *</label>
                <input type="hidden" id="custom-quiz-level" value="${defaultLevel}">
                <div class="ai-grade-tabs">
                    <button type="button" class="ai-grade-tab" data-grade="Elementary" onclick="selectCustomQuizGrade('Elementary')">🌱 Elementary</button>
                    <button type="button" class="ai-grade-tab active" data-grade="Pre-Intermediate" onclick="selectCustomQuizGrade('Pre-Intermediate')">🌿 Pre-Intermediate</button>
                    <button type="button" class="ai-grade-tab" data-grade="Intermediate" onclick="selectCustomQuizGrade('Intermediate')">🌳 Intermediate</button>
                </div>

                <div class="custom-quiz-grid">
                    <div>
                        <label class="custom-quiz-label" for="custom-quiz-topic">2. Chủ đề muốn luyện tập <span style="color: var(--danger);">*</span></label>
                        <input type="text" id="custom-quiz-topic" class="form-control"
                            placeholder="VD: Present Perfect / Conditional Sentences..."
                            onkeypress="if(event.key === 'Enter') generateAndStartCustomQuiz()">
                    </div>
                    <div>
                        <label class="custom-quiz-label" for="custom-quiz-count">3. Số lượng câu hỏi</label>
                        <select id="custom-quiz-count" class="form-control">
                            <option value="5">5 câu (Luyện nhanh 5 phút)</option>
                            <option value="10" selected>10 câu (Tiêu chuẩn 10 phút)</option>
                            <option value="15">15 câu (Tổng ôn 15 phút)</option>
                        </select>
                    </div>
                </div>

                <div class="custom-quiz-suggestions">
                    <div class="custom-quiz-suggest-title">💡 Gợi ý chủ đề trọng tâm theo trình độ đã chọn:</div>
                    <div class="custom-quiz-chips" id="custom-quiz-chips-box"></div>
                </div>

                <button id="btn-generate-custom-quiz" class="btn btn-primary custom-quiz-submit" onclick="generateAndStartCustomQuiz()">
                    🚀 Tạo đề & Bắt đầu làm bài
                </button>
            </div>
        </div>
    `;

    selectCustomQuizGrade(defaultLevel);
}

async function generateAndStartCustomQuiz() {
    const token = getCleanToken();
    if (!token) return alert("Vui lòng đăng nhập để sử dụng tính năng tự tạo bài tập AI!");

    const topic = document.getElementById("custom-quiz-topic")?.value.trim();
    const level = document.getElementById("custom-quiz-level")?.value || "Pre-Intermediate";
    const numQuestions = parseInt(document.getElementById("custom-quiz-count")?.value || "10", 10);

    if (!topic) return alert("Vui lòng nhập chủ đề bài tập!");

    const btn = document.getElementById("btn-generate-custom-quiz");
    if (btn) {
        btn.disabled = true;
        btn.innerText = "🤖 AI đang biên soạn đề thi...";
    }

    try {
        const res = await fetch(`${API_BASE}/api/ai/quiz`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                token: token,
                topic: topic,
                num_questions: numQuestions,
                level: level
            })
        });

        if (!res.ok) throw new Error("Không thể tạo bài tập lúc này.");
        const data = await res.json();

        const virtualLesson = {
            id: 0,
            title: `Luyện tập AI (${level}): ${data.topic || topic}`,
            time_limit: numQuestions,
            quiz_data: JSON.stringify(data.quiz || [])
        };

        const viewport = document.getElementById('lesson-viewport');
        renderSavedExercise(virtualLesson, viewport, false);
    } catch (err) {
        alert("❌ " + err.message);
        if (btn) {
            btn.disabled = false;
            btn.innerText = "🚀 Tạo đề & Bắt đầu làm bài";
        }
    }
}


function playListeningTranscriptTTS(idx, speed = 1.0) {
    if (!('speechSynthesis' in window)) return alert("Trình duyệt không hỗ trợ đọc giọng nói.");
    const box = document.getElementById(`listening-block-${idx}`);
    if (!box) return;

    const maxPlays = Number(box.dataset.maxPlays || 2);
    let played = Number(box.dataset.playedCount || 0);
    if (played >= maxPlays) {
        return alert(`⚠️ Bạn đã sử dụng hết ${maxPlays} lượt nghe cho phần này!`);
    }

    played++;
    box.dataset.playedCount = String(played);
    const counterEl = document.getElementById(`listening-play-count-${idx}`);
    if (counterEl) counterEl.innerText = `Lượt nghe: ${played}/${maxPlays}`;

    const rawTranscript = box.dataset.transcript || "";
    window.speechSynthesis.cancel();

    const lines = rawTranscript.split(/\n+/).map(l => l.trim()).filter(Boolean);
    const voices = window.speechSynthesis.getVoices().filter(v => v.lang.startsWith("en"));

    lines.forEach((line, lineIdx) => {
        const cleanText = line.replace(/^\[.*?\]:\s*/i, "");
        const utter = new SpeechSynthesisUtterance(cleanText);
        utter.lang = "en-US";
        utter.rate = Number(speed) || 0.95;
        const isSecondSpeaker = /speaker\s*2|woman|female|nữ|girl|b:/i.test(line) || (lineIdx % 2 === 1);
        utter.pitch = isSecondSpeaker ? 1.18 : 0.92;
        if (voices.length > 1) {
            utter.voice = isSecondSpeaker ? voices[1] : voices[0];
        }
        window.speechSynthesis.speak(utter);
    });
}

function handleSpeakingMp3Upload(qNum, inputEl) {
    const file = inputEl?.files?.[0];
    if (!file) return;

    const isMp3 = file.type === "audio/mpeg" || file.type === "audio/mp3" || /\.mp3$/i.test(file.name);
    if (!isMp3) {
        inputEl.value = "";
        return alert("⚠️ Vui lòng chọn đúng file định dạng .mp3!");
    }
    if (file.size > 10 * 1024 * 1024) {
        inputEl.value = "";
        return alert("⚠️ File MP3 vượt quá 10MB. Vui lòng chọn file dung lượng nhỏ hơn!");
    }

    speakingRecordings[qNum] = file;
    const card = document.getElementById(`quiz-card-${qNum}`);
    if (card) {
        card.dataset.userAnswer = `[File MP3: ${file.name}]`;
        delete card.dataset.speakingScore;
    }

    const badgeEl = document.getElementById(`mp3-file-badge-${qNum}`);
    if (badgeEl) {
        badgeEl.innerText = `🎵 Đã chọn file: ${file.name} (${(file.size / (1024 * 1024)).toFixed(2)} MB)`;
    }

    const playback = document.getElementById(`rec-audio-${qNum}`);
    if (playback) {
        playback.src = URL.createObjectURL(file);
        playback.classList.remove("hidden");
    }

    document.getElementById(`btn-eval-speaking-${qNum}`)?.classList.remove("hidden");
    document.getElementById(`q-dot-${qNum}`)?.classList.add("answered");

    const statusEl = document.getElementById(`rec-status-${qNum}`);
    if (statusEl) {
        statusEl.innerHTML = `✅ Sẵn sàng chấm điểm! Bấm <b>Chấm điểm Speaking AI</b> hoặc bấm <b>Nộp bài</b> bên dưới.`;
    }
}

async function toggleSpeakingRecord(qNum) {
    const btn = document.getElementById(`btn-rec-${qNum}`);
    const statusEl = document.getElementById(`rec-status-${qNum}`);

    if (activeMediaRecorder && activeMediaRecorder.state === "recording") {
        activeMediaRecorder.stop();
        return;
    }

    try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const chunks = [];
        const recorder = new MediaRecorder(stream);
        activeMediaRecorder = recorder;

        recorder.ondataavailable = (e) => {
            if (e.data.size > 0) chunks.push(e.data);
        };

        recorder.onstop = () => {
            stream.getTracks().forEach(t => t.stop());
            const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
            speakingRecordings[qNum] = blob;

            const card = document.getElementById(`quiz-card-${qNum}`);
            if (card) {
                card.dataset.userAnswer = "[Bản ghi âm trực tiếp]";
                delete card.dataset.speakingScore;
            }

            const playback = document.getElementById(`rec-audio-${qNum}`);
            if (playback) {
                playback.src = URL.createObjectURL(blob);
                playback.classList.remove("hidden");
            }
            document.getElementById(`btn-eval-speaking-${qNum}`)?.classList.remove("hidden");
            document.getElementById(`q-dot-${qNum}`)?.classList.add("answered");
            window.updateExerciseAnsweredProgress?.();

            if (btn) {
                btn.classList.remove("is-recording");
                btn.innerHTML = "🔄 Ghi âm lại";
            }
            if (statusEl) statusEl.innerText = "✅ Đã lưu bản ghi âm. Bấm 'Chấm điểm Speaking AI' hoặc 'Nộp bài'!";
        };

        recorder.start();
        if (btn) {
            btn.classList.add("is-recording");
            btn.innerHTML = "⏹️ Dừng ghi âm";
        }
        if (statusEl) statusEl.innerText = "🔴 Đang thu âm giọng nói của bạn...";
    } catch (err) {
        alert("⚠️ Không thể truy cập Micro. Bạn có thể tải file .mp3 bài nói lên để nộp!");
    }
}

async function evaluateSpeakingQuestionAI(qNum) {
    const audioFile = speakingRecordings[qNum];
    if (!audioFile) return alert("Vui lòng tải file MP3 hoặc ghi âm câu trả lời trước!");

    const token = getCleanToken();
    if (!token) return alert("Vui lòng đăng nhập để dùng chấm điểm Speaking AI!");

    const card = document.getElementById(`quiz-card-${qNum}`);
    const evalBtn = document.getElementById(`btn-eval-speaking-${qNum}`);
    const resultBox = document.getElementById(`speaking-eval-result-${qNum}`);

    if (evalBtn) { evalBtn.disabled = true; evalBtn.innerText = "🤖 AI đang nghe & chấm điểm..."; }

    const fileName = audioFile.name || `speaking_q${qNum}.webm`;
    const formData = new FormData();
    formData.append("audio", audioFile, fileName);
    formData.append("prompt_text", card?.dataset.speakingPrompt || "");
    formData.append("mode", card?.dataset.speakingMode || "qa");
    formData.append("sample_answer", card?.dataset.correctAnswer || "");
    formData.append("token", token);

    try {
        const res = await fetch(`${API_BASE}/api/ai/speaking/evaluate`, {
            method: "POST",
            body: formData
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || "Lỗi chấm điểm AI");

        const scoreVal = Number(data.score || 0);
        if (card) {
            card.dataset.userAnswer = data.transcript || `[Đã nộp: ${fileName}]`;
            card.dataset.speakingScore = String(scoreVal);
        }

        document.getElementById(`q-dot-${qNum}`)?.classList.add("answered");

        if (resultBox) {
            resultBox.classList.remove("hidden");
            resultBox.innerHTML = `
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
                    <strong style="color:var(--primary);">🎯 Kết quả đánh giá Speaking AI</strong>
                    <span style="background:${scoreVal >= 6.5 ? 'var(--success-soft)' : 'var(--warning-soft)'}; color:${scoreVal >= 6.5 ? 'var(--success)' : 'var(--warning)'}; padding:3px 10px; border-radius:999px; font-weight:800;">
                        Điểm: ${scoreVal.toFixed(1)} / 10
                    </span>
                </div>
                <div style="margin-bottom:6px;"><b>🗣️ AI nghe được:</b> <em>"${escapeHtml(data.transcript || '')}"</em></div>
                <div style="margin-bottom:6px;"><b>💡 Nhận xét phát âm & nội dung:</b> ${escapeHtml(data.pronunciation_feedback || '')}</div>
                <div style="color:var(--success);"><b>✨ Gợi ý diễn đạt tự nhiên:</b> ${escapeHtml(data.improved_answer || '')}</div>
            `;
        }
    } catch (e) {
        alert("❌ " + e.message);
    } finally {
        if (evalBtn) { evalBtn.disabled = false; evalBtn.innerText = "🤖 Chấm lại bằng AI"; }
    }
}

function resolvePlayableAudioUrl(rawUrl) {
    const url = String(rawUrl || "").trim();
    if (!url) return "";
    if (url.startsWith("/api/audio/")) return `${API_BASE}${url}`;

    const matchId = url.match(/[?&]id=([a-zA-Z0-9_-]+)/) || url.match(/\/d\/([a-zA-Z0-9_-]+)/);
    if (url.includes("drive.google.com") && matchId && matchId[1]) {
        return `${API_BASE}/api/audio/${matchId[1]}`;
    }
    return url;
}

function renderSavedExercise(lesson, viewport, isAdmin = false) {
    speakingRecordings = {};
    let quizList = [];
    try {
        const parsed = JSON.parse(lesson.quiz_data || "[]");
        quizList = Array.isArray(parsed) ? parsed : [];
    } catch (e) {
        viewport.innerHTML = `<p style="color:var(--danger)">Lỗi tải dữ liệu bài tập.</p>`;
        return;
    }

    const totalQuestions = quizList.filter(q => q.type !== 'passage' && q.type !== 'listening').length;

    let adminActionsHtml = (isAdmin && lesson.id) ? `
        <div style="display: flex; gap: 6px; flex-shrink: 0;">
            <button class="btn btn-sm" style="background:var(--warning); color:#fff;" onclick="showEditForm(${lesson.id})">✏️ Sửa đề</button>
            <button class="btn btn-sm btn-danger" onclick="deleteLesson(${lesson.id})">🗑️ Xóa</button>
        </div>
    ` : "";

    const timerHtml = (lesson.time_limit && lesson.time_limit > 0)
        ? `<div id="exercise-timer-banner" class="exam-timer-pill">⏳ Còn lại: <span id="timer-countdown">${lesson.time_limit}:00</span></div>`
        : `<div class="exam-timer-pill" style="background:var(--primary-soft); color:var(--primary); border-color:var(--primary-border);">♾️ Không giới hạn thời gian</div>`;

    let paletteDotsHtml = "";
    for (let i = 1; i <= totalQuestions; i++) {
        paletteDotsHtml += `<button type="button" class="exam-q-dot" id="q-dot-${i}" onclick="document.getElementById('quiz-card-${i}')?.scrollIntoView({behavior:'smooth', block:'center'})">${i}</button>`;
    }

    viewport.innerHTML = `
        <div class="exam-topbar-sticky">
            <div class="exam-topbar-row">
                <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
                    <h2 style="margin:0; font-size:1.15rem; color:var(--text-main);">📝 ${escapeHtml(lesson.title)}</h2>
                    ${adminActionsHtml}
                </div>
                <div style="display:flex; align-items:center; gap:10px;">
                    <span id="exam-answered-counter" style="font-size:0.85rem; font-weight:700; color:var(--primary);">Đã làm: 0/${totalQuestions}</span>
                    ${timerHtml}
                </div>
            </div>
            <div class="exam-q-palette" id="exam-q-palette">${paletteDotsHtml}</div>
        </div>

        <div id="exercise-container"
            data-topic="${escapeHtml(lesson.title)}"
            data-lesson-id="${lesson.id || 0}"
            data-lesson-type="${escapeHtml(lesson.type || '')}"
            data-lesson-keywords="${escapeHtml(lesson.keywords || '')}"
            data-must-complete-all="${isMustCompleteAllQuestionsLesson(lesson) ? '1' : '0'}">
        </div>

        <div style="display:flex; gap:10px; margin-top:20px; flex-wrap:wrap;">
            <button id="btn-submit-exercise" class="btn btn-success" style="flex:1; padding:13px; font-size:0.95rem;" onclick="submitExercise(false)">
                ✅ Nộp bài, Lưu điểm & Xem giải thích
            </button>
            <button class="btn btn-secondary" style="padding:13px 18px;" onclick="switchLessonView('all')">Thoát</button>
        </div>
    `;

    const container = document.getElementById("exercise-container");
    let questionIdx = 1;

    window.updateExerciseAnsweredProgress = () => {
        const qCards = document.querySelectorAll("#exercise-container .quiz-card[data-q-num]");
        let answered = 0;
        qCards.forEach(c => {
            const num = Number(c.dataset.qNum);
            const hasAns = (c.dataset.userAnswer || "").trim().length > 0 || Boolean(speakingRecordings[num]);
            if (hasAns) answered++;
            document.getElementById(`q-dot-${num}`)?.classList.toggle("answered", hasAns);
        });
        const counterEl = document.getElementById("exam-answered-counter");
        if (counterEl) counterEl.innerText = `Đã làm: ${answered}/${totalQuestions}`;
    };

    quizList.forEach((q, itemIdx) => {
        if (q.type === 'listening') {
            const maxPlays = q.max_plays || 2;
            const playableUrl = resolvePlayableAudioUrl(q.audio_url);
            const hasAudioUrl = Boolean(playableUrl);
            const listeningBlocksCount = quizList.filter(item => item.type === 'listening').length;

            const listeningDiv = document.createElement("div");
            listeningDiv.className = (listeningBlocksCount === 1 && totalQuestions >= 5)
                ? "listening-box is-sticky-audio"
                : "listening-box";
            listeningDiv.id = `listening-block-${itemIdx}`;
            listeningDiv.dataset.maxPlays = String(maxPlays);
            listeningDiv.dataset.playedCount = "0";
            listeningDiv.dataset.transcript = q.transcript || "";

            listeningDiv.innerHTML = `
                <div class="listening-header">
                    <div style="font-weight:800; color:var(--primary); font-size:0.98rem;">🎧 Phần Nghe Hiểu (Listening Audio)</div>
                    <span id="listening-play-count-${itemIdx}" style="font-size:0.8rem; font-weight:700; color:var(--warning); background:var(--warning-soft); padding:3px 10px; border-radius:999px;">
                        Lượt nghe: 0/${maxPlays}
                    </span>
                </div>
                ${hasAudioUrl ? `
                    <div class="listening-controls">
                        <audio id="audio-player-${itemIdx}" controls src="${escapeHtml(playableUrl)}" style="flex:1; min-width:240px; height:38px;"></audio>
                        <select class="listening-speed-select" onchange="document.getElementById('audio-player-${itemIdx}').playbackRate = Number(this.value)">
                            <option value="0.75">Tốc độ 0.75x</option>
                            <option value="1" selected>Chuẩn 1.0x</option>
                            <option value="1.25">Nhanh 1.25x</option>
                        </select>
                    </div>
                ` : `
                    <div class="listening-controls">
                        <button type="button" class="btn btn-primary btn-sm" onclick="playListeningTranscriptTTS(${itemIdx}, document.getElementById('tts-speed-${itemIdx}').value)">
                            ▶️ Phát bài nghe (Giọng đọc AI)
                        </button>
                        <button type="button" class="btn btn-secondary btn-sm" onclick="window.speechSynthesis.cancel()">⏹️ Dừng</button>
                        <select id="tts-speed-${itemIdx}" class="listening-speed-select">
                            <option value="0.8">Chậm 0.8x</option>
                            <option value="0.95" selected>Chuẩn 1.0x</option>
                            <option value="1.15">Nhanh 1.15x</option>
                        </select>
                    </div>
                `}
                ${q.transcript ? `
                    <div id="listening-transcript-${itemIdx}" class="listening-transcript-box ${isAdmin ? '' : 'hidden'}">
                        <div style="font-weight:700; color:var(--accent); margin-bottom:4px;">📜 Transcript (Kịch bản bài nghe):</div>
                        <div>${escapeHtml(q.transcript)}</div>
                    </div>
                ` : ''}
            `;

            container.appendChild(listeningDiv);

            if (listeningDiv.classList.contains("is-sticky-audio")) {
                const topbar = viewport.querySelector(".exam-topbar-sticky");
                if (topbar) {
                    listeningDiv.style.top = `${Math.max(topbar.offsetHeight - 16, 76)}px`;
                }
            }
            if (hasAudioUrl) {
                const audioEl = document.getElementById(`audio-player-${itemIdx}`);
                audioEl?.addEventListener("play", () => {
                    if (audioEl.currentTime < 0.5) {
                        let played = Number(listeningDiv.dataset.playedCount || 0);
                        if (played >= maxPlays) {
                            audioEl.pause();
                            audioEl.currentTime = 0;
                            alert(`⚠️ Bạn đã hết ${maxPlays} lượt nghe cho phần này!`);
                            return;
                        }
                        played++;
                        listeningDiv.dataset.playedCount = String(played);
                        const cEl = document.getElementById(`listening-play-count-${itemIdx}`);
                        if (cEl) cEl.innerText = `Lượt nghe: ${played}/${maxPlays}`;
                    }
                });
            }
            return;
        }

        const card = document.createElement("div");
        card.className = "quiz-card";

        if (q.type === 'passage') {
            const rawContent = (q.content || "").trim();
            const isPartInstruction = /^(?:part\s+|section\s+|mark the letter\b)/i.test(rawContent) || quizList.some(item => item.type === 'listening');
            const isClozeText = /\(\d+\)|\[\d+\]|_{3,}/.test(rawContent);
            const blockLabel = isPartInstruction
                ? "📌 Yêu cầu / Hướng dẫn phần làm bài"
                : (isClozeText ? "📝 Ngữ liệu điền từ / Quảng cáo / Tờ rơi" : "📖 Đoạn văn đọc hiểu");
            card.style.background = "var(--bg-subtle)";
            card.innerHTML = `<div style="font-weight:700; color:var(--primary); margin-bottom:8px;">${blockLabel}</div><p style="white-space: pre-wrap; line-height: 1.65; margin:0; color:var(--text-main);">${formatExamRichText(q.content)}</p>`;
            card.dataset.type = 'passage';
            container.appendChild(card);
            return;
        }

        const currentNum = questionIdx++;
        card.id = `quiz-card-${currentNum}`;
        card.dataset.qNum = currentNum;
        card.dataset.correctAnswer = q.correct_answer || q.sample_answer || q.answer || "";
        card.dataset.explanation = q.explanation || "Chưa có lời giải thích.";
        card.dataset.type = q.type || 'question';

        if (q.type === 'speaking') {
            const promptText = q.prompt || q.question || "";
            card.dataset.speakingPrompt = promptText;
            card.dataset.speakingMode = q.mode || "qa";

            card.innerHTML = `
                <div class="quiz-q-header">
                    <span class="quiz-q-badge" style="background:var(--success-soft); color:var(--success); border-color:var(--success);">🎙️ Câu ${currentNum} • Speaking</span>
                    <div style="font-weight:600; font-size:0.98rem; line-height:1.55; color:var(--text-main);">${formatExamRichText(promptText)}</div>
                </div>
                <div class="speaking-studio-box">
                    <div class="speaking-controls-row">
                        <button type="button" class="btn btn-secondary btn-sm" onclick="speakEnglishWord(document.getElementById('quiz-card-${currentNum}').dataset.speakingPrompt)">
                            🔊 Nghe đề bài
                        </button>
                        <label class="btn btn-primary btn-sm" style="cursor:pointer; margin:0;">
                            📁 Tải file MP3 nộp bài
                            <input type="file" id="mp3-file-${currentNum}" accept=".mp3,audio/mpeg,audio/mp3" class="hidden"
                                onchange="handleSpeakingMp3Upload(${currentNum}, this); window.updateExerciseAnsweredProgress?.();">
                        </label>
                        <button type="button" id="btn-rec-${currentNum}" class="btn-record-mic" onclick="toggleSpeakingRecord(${currentNum})">
                            🎙️ Hoặc ghi âm trực tiếp
                        </button>
                    </div>
                    <div id="mp3-file-badge-${currentNum}" style="margin-top:8px; font-size:0.83rem; font-weight:600; color:var(--primary);"></div>
                    <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap; margin-top:8px;">
                        <audio id="rec-audio-${currentNum}" controls class="hidden" style="height:36px; flex:1; min-width:220px;"></audio>
                        <button type="button" id="btn-eval-speaking-${currentNum}" class="btn btn-success btn-sm hidden" onclick="evaluateSpeakingQuestionAI(${currentNum})">
                            🤖 Chấm điểm Speaking AI (Thang 10)
                        </button>
                    </div>
                    <div id="rec-status-${currentNum}" style="font-size:0.8rem; color:var(--text-muted); margin-top:8px;">
                        Tải lên file <b>.mp3</b> bài nói của bạn (tối đa 10MB) hoặc ghi âm trực tiếp bằng Micro.
                    </div>
                    <div id="speaking-eval-result-${currentNum}" class="speaking-eval-card hidden"></div>
                </div>
                <div class="quiz-ans-box hidden"></div>
            `;
            container.appendChild(card);
            return;
        }

        const qHeader = document.createElement("div");
        qHeader.className = "quiz-q-header";
        qHeader.innerHTML = `
            <span class="quiz-q-badge">Câu ${currentNum}</span>
            <div style="font-weight:600; font-size:0.96rem; line-height:1.5; color:var(--text-main);">${formatExamRichText(q.question)}</div>
        `;
        card.appendChild(qHeader);

        if (q.type === 'writing' || !q.options) {
            const textarea = document.createElement("textarea");
            textarea.className = "form-control";
            textarea.rows = 3;
            textarea.placeholder = "Nhập câu trả lời của bạn vào đây...";
            textarea.oninput = () => {
                card.dataset.userAnswer = textarea.value;
                window.updateExerciseAnsweredProgress();
            };
            card.appendChild(textarea);
        } else {
            q.options.forEach(opt => {
                const btn = document.createElement("button");
                btn.className = "quiz-opt";
                btn.innerText = opt;
                btn.onclick = () => {
                    card.querySelectorAll(".quiz-opt").forEach(o => o.classList.remove("selected"));
                    btn.classList.add("selected");
                    card.dataset.userAnswer = opt;
                    window.updateExerciseAnsweredProgress();
                };
                card.appendChild(btn);
            });
        }

        const ansBox = document.createElement("div");
        ansBox.className = "quiz-ans-box hidden";
        card.appendChild(ansBox);

        if (isAdmin) {
            const adminAnsBox = document.createElement("div");
            adminAnsBox.className = "admin-answer-hint";
            adminAnsBox.innerHTML = `<span style="color:var(--warning); font-size:0.82rem; font-weight:700;">[Admin] Đáp án:</span> <span style="font-size:0.88rem;">${escapeHtml(q.correct_answer || q.answer)}</span>`;
            card.appendChild(adminAnsBox);
        }

        container.appendChild(card);
    });

    if (lesson.time_limit && lesson.time_limit > 0) {
        let timeLeft = lesson.time_limit * 60;
        exerciseTimerInterval = setInterval(() => {
            timeLeft--;
            const minutes = String(Math.floor(timeLeft / 60)).padStart(2, '0');
            const seconds = String(timeLeft % 60).padStart(2, '0');
            const timeEL = document.getElementById("timer-countdown");
            if (timeEL) timeEL.innerText = `${minutes}:${seconds}`;

            if (timeLeft <= 0) {
                clearInterval(exerciseTimerInterval);
                alert("⏳ Đã hết thời gian làm bài! Hệ thống tự động nộp bài.");
                submitExercise(true);
            }
        }, 1000);
    }
}

window.submitExercise = async function (isAutoSubmit = false) {
    if (isSubmittingExercise) return;
    const token = getCleanToken();
    if (!token) return alert("Bạn cần đăng nhập để nộp bài và lưu điểm!");

    const container = document.getElementById("exercise-container");
    if (!container) return;

    const mustCompleteAll = container.dataset.mustCompleteAll === "1";
    const cards = Array.from(container.querySelectorAll(".quiz-card")).filter(c => c.dataset.type !== "passage");

    if (!isAutoSubmit && mustCompleteAll) {
        const missingNums = [];
        cards.forEach(card => {
            card.style.border = "";
            const qNum = Number(card.dataset.qNum);
            const hasAns = (card.dataset.userAnswer || "").trim().length > 0 || Boolean(speakingRecordings[qNum]);
            if (!hasAns) {
                missingNums.push(qNum);
                card.style.border = "2px solid var(--danger)";
            }
        });

        if (missingNums.length > 0) {
            document.getElementById(`quiz-card-${missingNums[0]}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
            return alert(
                `⚠️ Bạn phải làm đủ tất cả các câu mới được nộp bài!\n` +
                `Hiện còn thiếu ${missingNums.length} câu: Câu ${missingNums.join(", ")}.`
            );
        }
    }

    isSubmittingExercise = true;
    if (exerciseTimerInterval) clearInterval(exerciseTimerInterval);
    window.speechSynthesis?.cancel();

    const submitBtn = document.getElementById("btn-submit-exercise");
    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerText = "⏳ Đang chấm điểm & tổng hợp kết quả...";
    }

    try {
        for (const card of cards) {
            if (card.dataset.type === "speaking") {
                const qNum = Number(card.dataset.qNum);
                if (speakingRecordings[qNum] && !card.dataset.speakingScore) {
                    await evaluateSpeakingQuestionAI(qNum);
                }
            }
        }

        document.querySelectorAll(".listening-transcript-box").forEach(el => el.classList.remove("hidden"));

        const timerbanner = document.getElementById("exercise-timer-banner");
        if (timerbanner) {
            timerbanner.style.background = "var(--success-soft)";
            timerbanner.style.color = "var(--success)";
            timerbanner.style.borderColor = "var(--success)";
            timerbanner.innerHTML = "✅ Đã nộp bài";
        }

        const topic = container.dataset.topic || "Bài tập rèn luyện";
        const lessonId = Number(container.dataset.lessonId || 0);
        const lessonType = container.dataset.lessonType || "";
        const lessonKeywords = container.dataset.lessonKeywords || "";

        let totalQuestions = 0;
        let correctCount = 0;
        let totalPoints10 = 0;

        cards.forEach((card) => {
            totalQuestions++;
            const userAns = (card.dataset.userAnswer || "").trim();
            const correctAns = (card.dataset.correctAnswer || "").trim();
            const explanation = card.dataset.explanation || "";
            const ansBox = card.querySelector(".quiz-ans-box");
            const qDot = document.getElementById(`q-dot-${card.dataset.qNum}`);

            card.querySelectorAll(".quiz-opt").forEach(btn => btn.disabled = true);
            const ta = card.querySelector("textarea");
            if (ta) ta.disabled = true;
            if (ansBox) ansBox.classList.remove("hidden");

            if (card.dataset.type === 'speaking') {
                const spkScore = Math.max(0, Math.min(10, parseFloat(card.dataset.speakingScore || "0")));
                totalPoints10 += spkScore;
                if (spkScore >= 5.0) {
                    correctCount++;
                    qDot?.classList.add("correct");
                    card.style.border = "2px solid var(--success)";
                } else {
                    qDot?.classList.add("wrong");
                    card.style.border = "2px solid var(--danger)";
                }
                if (ansBox) {
                    ansBox.style.color = "var(--primary)";
                    ansBox.innerHTML = `<strong>📖 Bài mẫu tham khảo:</strong><br><em>${escapeHtml(correctAns || "Chưa có bài mẫu.")}</em>`;
                }
            } else if (card.dataset.type === 'writing' || !card.querySelector('.quiz-opt')) {
                card.style.border = "2px solid var(--warning)";
                if (ansBox) {
                    ansBox.style.color = "var(--warning)";
                    ansBox.innerHTML = `<strong>Tự luận / Viết:</strong><br>Bài làm của bạn: <em>${escapeHtml(userAns)}</em><br><strong>Đáp án gợi ý: ${escapeHtml(correctAns)}</strong><br><span style="color:var(--text-muted); font-size:0.85rem;">💡 ${escapeHtml(explanation)}</span>`;
                }
                if (userAns.length > 2) {
                    correctCount++;
                    totalPoints10 += 10;
                    qDot?.classList.add("correct");
                }
            } else {
                const normUser = userAns.toLowerCase();
                const normCorrect = correctAns.toLowerCase();
                const userLetter = normUser.match(/^([a-d])[\.\)]\s*/)?.[1];
                const correctLetter = normCorrect.match(/^([a-d])(?:[\.\)]\s*|$)/)?.[1];
                const isMatch = Boolean(normUser) && (
                    normUser === normCorrect ||
                    (userLetter && correctLetter && normCorrect.length <= 2 && userLetter === correctLetter)
                );

                if (isMatch) {
                    correctCount++;
                    totalPoints10 += 10;
                    card.style.border = "2px solid var(--success)";
                    if (ansBox) {
                        ansBox.style.color = "var(--success)";
                        ansBox.innerHTML = `<strong>✅ Chính xác!</strong>${explanation ? `<br><span style="color:var(--text-muted); font-size:0.85rem;">💡 ${escapeHtml(explanation)}</span>` : ''}`;
                    }
                    qDot?.classList.add("correct");
                } else {
                    card.style.border = "2px solid var(--danger)";
                    if (ansBox) {
                        ansBox.style.color = "var(--danger)";
                        ansBox.innerHTML = `<strong>❌ Sai! Đáp án đúng là: ${escapeHtml(correctAns)}</strong>${explanation ? `<br><span style="color:var(--text-muted); font-size:0.85rem;">💡 ${escapeHtml(explanation)}</span>` : ''}`;
                    }
                    qDot?.classList.add("wrong");
                }
            }
        });

        if (totalQuestions === 0) return alert("Không có câu hỏi nào để nộp!");

        const scoreScale10 = Number((totalPoints10 / totalQuestions).toFixed(2));
        const percentage = Math.round((scoreScale10 / 10) * 100);

        const response = await fetch(`${API_BASE}/api/ai/quiz/score`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`
            },
            body: JSON.stringify({
                token: token,
                topic: topic,
                correct_answers: Number(correctCount),
                total_questions: Number(totalQuestions),
                percentage: Number(percentage)
            })
        });

        if (response.ok) {
            const resultData = await response.json();
            if (typeof handleStreakUpdate === 'function') handleStreakUpdate(resultData.streak);

            if (lessonType === "placement" || lessonType === "assessment") {
                const skillSub = getTestSkillSubCategory({ keywords: lessonKeywords });
                const skillRes = await fetch(`${API_BASE}/api/tests/skill-result`, {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        "Authorization": `Bearer ${token}`
                    },
                    body: JSON.stringify({
                        test_group: lessonType,
                        skill: skillSub,
                        score_10: scoreScale10,
                        lesson_id: lessonId,
                        lesson_title: topic
                    })
                });
                if (skillRes.ok) {
                    cachedFourSkillsReport = await skillRes.json();
                    const summaryBox = document.createElement("div");
                    summaryBox.style.marginTop = "16px";
                    summaryBox.innerHTML = renderFourSkillsScorecardHtml(lessonType, cachedFourSkillsReport);
                    container.prepend(summaryBox);
                    summaryBox.scrollIntoView({ behavior: "smooth", block: "start" });
                }
            }

            alert(`🎉 Hoàn thành! Điểm số của bạn: ${scoreScale10.toFixed(2)} / 10 (${correctCount}/${totalQuestions} câu).`);
            if (submitBtn) submitBtn.innerText = `✅ Đã nộp (${scoreScale10.toFixed(2)}/10)`;
        } else {
            const errData = await response.json();
            alert(`⚠️ Không thể lưu kết quả: ${errData.detail || 'Lỗi server'}`);
            if (submitBtn) { submitBtn.disabled = false; submitBtn.innerText = "✅ Nộp bài, Lưu điểm & Xem giải thích"; }
        }
    } catch (err) {
        console.error("Lỗi lưu điểm:", err);
        alert("❌ Lỗi kết nối máy chủ khi lưu điểm.");
        if (submitBtn) { submitBtn.disabled = false; submitBtn.innerText = "✅ Nộp bài, Lưu điểm & Xem giải thích"; }
    } finally {
        isSubmittingExercise = false;
    }
};
//! ==========================================
//! 9. QUẢN TRỊ NGƯỜI DÙNG (CHỈ DÀNH CHO ADMIN)
//! ==========================================

let allAdminUsersList = [];

function isCurrentUserAdmin() {
    const userInfoRaw = localStorage.getItem('user_info');
    if (!userInfoRaw) return false;
    try {
        const u = JSON.parse(userInfoRaw);
        return u.email === 'hoangminhduc2009.bh@gmail.com' || u.role === 'admin';
    } catch (e) {
        return false;
    }
}

async function showAdminUsersView(event) {
    if (!isCurrentUserAdmin()) {
        return alert("⛔ Khu vực này chỉ dành cho Quản trị viên!");
    }

    if (event) {
        document.querySelectorAll('.menu-item').forEach(item => item.classList.remove('active'));
        if (event.currentTarget && event.currentTarget.parentElement) {
            event.currentTarget.parentElement.classList.add('active');
        }
    }

    closeSidebarExplicitly();
    const viewport = document.getElementById('lesson-viewport');
    if (!viewport) return;
    viewport.classList.remove('bare-canvas');

    viewport.innerHTML = `
        <div class="admin-users-header">
            <div>
                <h1 style="margin:0;">👥 Quản lý Người dùng</h1>
                <p style="color: var(--text-muted); font-size: 0.85rem; margin: 4px 0 0 0;">
                    Xem điểm số, phân quyền Quản trị viên hoặc xóa tài khoản khỏi hệ thống.
                </p>
            </div>
            <input type="text" id="admin-user-search" class="admin-search-input" placeholder="🔍 Tìm tên hoặc email..." oninput="filterAdminUsers()">
        </div>
        <hr class="themed-divider">

        <div id="admin-users-container">
            <div style="text-align:center; padding: 2rem; color: var(--text-muted);">Đang tải danh sách người dùng từ máy chủ...</div>
        </div>
    `;

    await fetchAndRenderAdminUsers();
}

async function fetchAndRenderAdminUsers() {
    const token = getCleanToken();
    const container = document.getElementById("admin-users-container");
    if (!container) return;

    try {
        const response = await fetch(`${API_BASE}/api/admin/users`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });

        if (!response.ok) {
            const err = await response.json().catch(() => ({}));
            throw new Error(err.detail || "Không thể tải danh sách người dùng.");
        }

        allAdminUsersList = await response.json();
        renderAdminUsersTable(allAdminUsersList);
    } catch (err) {
        console.error("Lỗi tải danh sách user:", err);
        container.innerHTML = `<div style="color: var(--danger); padding: 1rem; background: var(--danger-soft); border-radius: 8px; border: 1px solid var(--danger);">❌ ${escapeHtml(err.message)}</div>`;
    }
}

function filterAdminUsers() {
    const keyword = (document.getElementById("admin-user-search")?.value || "").toLowerCase().trim();
    if (!keyword) {
        renderAdminUsersTable(allAdminUsersList);
        return;
    }
    const filtered = allAdminUsersList.filter(u =>
        (u.name || "").toLowerCase().includes(keyword) ||
        (u.email || "").toLowerCase().includes(keyword)
    );
    renderAdminUsersTable(filtered);
}

function renderAdminUsersTable(users) {
    const container = document.getElementById("admin-users-container");
    if (!container) return;

    if (!users || users.length === 0) {
        container.innerHTML = `<div class="themed-panel-box" style="text-align:center; color: var(--text-muted);">Không tìm thấy người dùng nào.</div>`;
        return;
    }

    const currentUserEmail = (() => {
        try { return JSON.parse(localStorage.getItem('user_info')).email; } catch (e) { return ""; }
    })();

    let rowsHtml = users.map(u => {
        const isSuperAdmin = u.email === 'hoangminhduc2009.bh@gmail.com';
        const isAdminRole = isSuperAdmin || u.role === 'admin';
        const isSelf = u.email === currentUserEmail;

        const roleBadge = isAdminRole
            ? `<span class="role-badge role-admin">👑 Admin</span>`
            : `<span class="role-badge role-student">🎓 Học viên</span>`;

        const nextRole = isAdminRole ? 'student' : 'admin';
        const roleBtnText = isAdminRole ? '⬇️ Hạ quyền' : '⬆️ Nâng Admin';
        const roleBtnColor = isAdminRole ? 'background:var(--warning); color:#fff;' : 'background:var(--primary); color:#fff;';

        const disableModify = isSuperAdmin || isSelf;

        const encodedName = encodeURIComponent(u.name || u.email || "");
        const encodedEmail = encodeURIComponent(u.email || "");
        return `
            <tr>
                <td data-label="Học viên">
                    <div style="display:flex; align-items:center; gap:10px;">
                        <img src="${getSafeUrl(u.picture)}" referrerpolicy="no-referrer" style="width:36px; height:36px; border-radius:50%; object-fit:cover; border:1px solid var(--border-color);">
                        <div style="text-align:left;">
                            <div style="font-weight:600; color:var(--text-main);">${escapeHtml(u.name || 'Học viên')}</div>
                            <div style="font-size:0.78rem; color:var(--text-muted); word-break:break-all;">${escapeHtml(u.email)}</div>
                        </div>
                    </div>
                </td>
                <td data-label="Vai trò">${roleBadge}</td>
                <td data-label="Chuỗi / Điểm TB">
                    <span style="font-weight:600; color:var(--warning);">🔥 ${u.current_streak || 0}</span>
                    <span style="margin: 0 4px; color:var(--border-strong);">|</span>
                    <span style="font-weight:600; color:var(--success);">🎯 ${u.avg_score != null ? u.avg_score + '%' : 'Chưa làm bài'}</span>
                </td>
                <td data-label="Thao tác">
                    <div class="admin-action-group">
                        <button class="btn btn-sm btn-success" data-uname="${encodedName}" onclick="viewUserScoresModal(${Number(u.id)}, decodeURIComponent(this.dataset.uname))">
                            📊 Xem điểm
                        </button>
                        ${!disableModify ? `
                            <button class="btn btn-sm" style="${roleBtnColor}" data-uemail="${encodedEmail}" onclick="toggleUserAdminRole(${Number(u.id)}, '${nextRole}', decodeURIComponent(this.dataset.uemail))">
                                ${roleBtnText}
                            </button>
                            <button class="btn btn-sm btn-danger" data-uemail="${encodedEmail}" onclick="deleteUserAccount(${Number(u.id)}, decodeURIComponent(this.dataset.uemail))">
                                🗑️ Xóa
                            </button>
                        ` : `<span style="font-size:0.75rem; color:var(--text-muted); padding: 4px 6px;">(Mặc định)</span>`}
                    </div>
                </td>
            </tr>
        `;
    }).join('');

    container.innerHTML = `
        <table class="admin-table">
            <thead>
                <tr>
                    <th>Thông tin người dùng</th>
                    <th>Vai trò</th>
                    <th>Streak / Điểm TB</th>
                    <th>Hành động</th>
                </tr>
            </thead>
            <tbody>
                ${rowsHtml}
            </tbody>
        </table>
    `;
}

async function viewUserScoresModal(userId, userName) {
    const token = getCleanToken();

    const modalOverlay = document.createElement("div");
    modalOverlay.className = "admin-modal-overlay";
    modalOverlay.id = "admin-score-modal";
    modalOverlay.onclick = (e) => { if (e.target === modalOverlay) modalOverlay.remove(); };

    modalOverlay.innerHTML = `
        <div class="admin-modal">
            <div class="admin-modal-header">
                <h3 style="margin:0; font-size:1.05rem; color:var(--text-main);">📊 Bảng điểm: ${escapeHtml(userName)}</h3>
                <button class="close-sidebar-btn" onclick="document.getElementById('admin-score-modal')?.remove()">✕</button>
            </div>
            <div class="admin-modal-body" id="admin-modal-score-content">
                <div style="text-align:center; padding:2rem; color:var(--text-muted);">Đang tải lịch sử làm bài...</div>
            </div>
        </div>
    `;
    document.body.appendChild(modalOverlay);

    const contentBox = document.getElementById("admin-modal-score-content");

    try {
        const response = await fetch(`${API_BASE}/api/admin/users/${userId}/scores`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });

        if (!response.ok) throw new Error("Không thể lấy dữ liệu điểm của học viên này.");

        const scores = await response.json();
        if (!scores || scores.length === 0) {
            contentBox.innerHTML = `<div style="text-align:center; padding:2rem; color:var(--text-muted);">Học viên này chưa làm bài kiểm tra nào.</div>`;
            return;
        }

        let totalQ = 0, totalC = 0;
        const rows = scores.map(s => {
            totalQ += Number(s.total_questions || 0);
            totalC += Number(s.correct_answers || 0);
            const dateStr = s.created_at ? new Date(s.created_at).toLocaleString('vi-VN') : '';
            return `
                <tr>
                    <td style="color:var(--text-muted);">${dateStr}</td>
                    <td style="font-weight:600;">${escapeHtml(s.topic)}</td>
                    <td>${s.correct_answers}/${s.total_questions}</td>
                    <td style="font-weight:700; color:${s.percentage >= 70 ? 'var(--success)' : 'var(--danger)'};">${s.percentage}%</td>
                </tr>
            `;
        }).join('');

        const avg = totalQ > 0 ? ((totalC / totalQ) * 100).toFixed(1) : 0;

        contentBox.innerHTML = `
            <div style="display:flex; gap:10px; margin-bottom:15px; flex-wrap:wrap;">
                <div class="home-stat-mini">
                    <div style="font-size:1.3rem; font-weight:800; color:var(--primary);">${scores.length}</div>
                    <div style="font-size:0.75rem; color:var(--text-muted);">Số lần làm bài</div>
                </div>
                <div class="home-stat-mini">
                    <div style="font-size:1.3rem; font-weight:800; color:var(--success);">${avg}%</div>
                    <div style="font-size:0.75rem; color:var(--text-muted);">Tỷ lệ đúng TB</div>
                </div>
            </div>
            <div style="overflow-x:auto;">
                <table class="themed-table" style="min-width:380px;">
                    <thead>
                        <tr>
                            <th>Thời gian</th>
                            <th>Chủ đề</th>
                            <th>Số câu</th>
                            <th>Điểm</th>
                        </tr>
                    </thead>
                    <tbody>${rows}</tbody>
                </table>
            </div>
        `;
    } catch (err) {
        contentBox.innerHTML = `<div style="color:var(--danger); text-align:center; padding:1rem;">❌ ${escapeHtml(err.message)}</div>`;
    }
}

async function toggleUserAdminRole(userId, newRole, userEmail) {
    const token = getCleanToken();
    const actionText = newRole === 'admin' ? `NÂNG QUYỀN ADMIN cho "${userEmail}"` : `HẠ QUYỀN của "${userEmail}" xuống Học viên`;

    if (!confirm(`Bạn có chắc chắn muốn ${actionText}?`)) return;

    try {
        const response = await fetch(`${API_BASE}/api/admin/users/${userId}/role`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`
            },
            body: JSON.stringify({ role: newRole })
        });

        const data = await response.json().catch(() => ({}));
        if (response.ok) {
            alert(`✅ Đã cập nhật quyền cho ${userEmail} thành công!`);
            await fetchAndRenderAdminUsers();
        } else {
            alert(`⚠️ Lỗi: ${data.detail || 'Không thể cập nhật quyền.'}`);
        }
    } catch (err) {
        alert("❌ Lỗi kết nối máy chủ khi phân quyền.");
    }
}

async function deleteUserAccount(userId, userEmail) {
    const token = getCleanToken();
    if (!confirm(`⚠️ CẢNH BÁO: Bạn có chắc chắn muốn XÓA VĨNH VIỄN tài khoản "${userEmail}" cùng toàn bộ lịch sử điểm số của họ không?`)) return;

    try {
        const response = await fetch(`${API_BASE}/api/admin/users/${userId}`, {
            method: 'DELETE',
            headers: { 'Authorization': `Bearer ${token}` }
        });

        const data = await response.json().catch(() => ({}));
        if (response.ok) {
            alert(`🗑️ Đã xóa người dùng ${userEmail} khỏi hệ thống.`);
            await fetchAndRenderAdminUsers();
        } else {
            alert(`⚠️ Lỗi: ${data.detail || 'Không thể xóa người dùng.'}`);
        }
    } catch (err) {
        alert("❌ Lỗi kết nối máy chủ khi xóa người dùng.");
    }
}



function openSkillsSidebarFromHome() {
    if (window.innerWidth >= 1024) {
        document.body.classList.remove('sidebar-collapsed');
        localStorage.setItem('moes_sidebar_collapsed', 'false');
        syncSidebarEdgeIcon();
    } else {
        document.querySelector('aside')?.classList.add('sidebar-active');
        document.getElementById('sidebar-overlay')?.classList.add('active');
    }
    toggleGradeFolderOnly('skills', 'lop-10');
}
