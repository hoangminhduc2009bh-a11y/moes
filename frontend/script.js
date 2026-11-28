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
let currentFlashcardProgress = {}; //? { flashcard_id: "known" | "learning" | "new" }
let exerciseTimerInterval = null;
let editingQuizItems = [];
let pendingExerciseSession = null;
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
        //! reset thoi gian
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
            const userInfoRaw = localStorage.getItem('user_info');
            let isAdmin = false;
            if (userInfoRaw) {
                try {
                    const u = JSON.parse(userInfoRaw);
                    isAdmin = u.email === 'hoangminhduc2009.bh@gmail.com' || u.role === 'admin';
                } catch (e) {}
            }

            if (lesson.type === 'exercise') {
                renderExerciseLobby(lesson, viewport, isAdmin);
                return;
            }

            let adminActionsHtml = "";
            if (isAdmin) {
                adminActionsHtml = `
                    <div style="display: flex; gap: 6px; flex-shrink: 0;">
                        <button class="btn btn-primary" style="background-color: #eab308; color: #fff; border:none; padding: 6px 12px;" onclick="showEditForm(${lesson.id})">✏️ Sửa</button>
                        <button class="btn btn-danger" style="padding: 6px 12px;" onclick="deleteLesson(${lesson.id})">🗑️ Xóa</button>
                    </div>
                `;
            }

            let attachmentHtml = "";
            if (lesson.document) {
                attachmentHtml = `
                    <div class="lesson-attachment" style="margin-top:20px; padding:15px; background:#f8fafc; border:1px solid #cbd5e1; border-radius:8px;">
                        <h3 style="margin-top:0;">📎 Tài liệu đính kèm</h3>
                        <p class="attachment-filename" style="word-break: break-all;">${escapeHtml(lesson.document.file_name)}</p>
                        <div class="attachment-actions" style="display:flex; gap:10px; margin-top:10px; flex-wrap: wrap;">
                            <a href="${lesson.document.web_view_link}" target="_blank" rel="noopener noreferrer" class="btn btn-primary" style="text-decoration:none; background:#3b82f6; color:#fff;">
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
                ? `<div id="dynamic-content-area">${lesson.content}</div>`
                : lesson.document
                ? `<p style="color:#64748b;">Bài học này sử dụng tài liệu đính kèm bên dưới.</p>`
                : `<p style="color:#64748b;">Bài học chưa có nội dung.</p>`;

            viewport.innerHTML = `
                <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; flex-wrap: wrap; margin-bottom: 15px;">
                    <h1 style="margin:0;">${escapeHtml(lesson.title)}</h1>
                    ${adminActionsHtml}
                </div>
                <p style="color: #475569; font-size: 0.9rem;"><b>Phân loại:</b> Bài học Ngữ pháp | <b>Trình độ:</b> ${escapeHtml(lesson.level) || 'Mọi cấp độ'}</p>
                <blockquote style="background: #f8fafc; border-left: 4px solid #3b82f6; padding: 10px; margin: 10px 0; border-radius: 0 6px 6px 0;">
                    <b>Tóm tắt:</b> ${escapeHtml(lesson.summary) || 'Chưa có tóm tắt'}
                </blockquote>
                <hr style="border:0; border-top: 1px solid #cbd5e1; margin: 1.25rem 0;">
                ${bodyHtml}
                ${attachmentHtml}
            `;
        } else {
            viewport.innerHTML = `<p style="color:var(--danger, #ef4444)">❌ Không tìm thấy bài học ID ${lessonId}.</p>`;
        }
    } catch (error) {
        console.error("Lesson pipeline crash:", error);
        viewport.innerHTML = `<p style="color:var(--danger, #ef4444)">⚠️ Lỗi kết nối đồng bộ kho dữ liệu bài học.</p>`;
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

        const theories = allLessons.filter(l => l.type !== 'exercise');
        const exercises = allLessons.filter(l => l.type === 'exercise');

        // Tính toán lộ trình đã học
        const completedCount = quizHistory.length;
        const totalAvailable = Math.max(exercises.length + theories.length, 1);
        const progressPercent = Math.min(100, Math.round((completedCount / totalAvailable) * 100));
        const avgScore = quizHistory.length > 0
            ? Math.round(quizHistory.reduce((acc, item) => acc + (item.percentage || 0), 0) / quizHistory.length)
            : 0;

        const adminEditBtn = isAdmin
            ? `<button class="btn" style="background:rgba(255,255,255,0.2); color:#fff; border:1px solid rgba(255,255,255,0.35);" onclick="openEditHomeIntroModal()">✏️ Chỉnh sửa giới thiệu</button>`
            : "";

        // Đề cử học tập (lấy tối đa 4 mục nổi bật)
        const recommendedLessonsHtml = allLessons.slice(0, 4).map(item => `
            <div class="home-rec-item" onclick="switchLessonView(${item.id})">
                <div style="min-width:0;">
                    <div style="font-weight:700; font-size:0.9rem; color:var(--text-main); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
                        ${item.type === 'exercise' ? '📝' : '📘'} ${escapeHtml(item.title)}
                    </div>
                    <div style="font-size:0.78rem; color:var(--text-muted); margin-top:2px;">
                        ${item.type === 'exercise' ? `Đề luyện tập • ${item.time_limit || 15} phút` : `Chuyên đề Ngữ pháp • ${escapeHtml(item.level || 'Tổng hợp')}`}
                    </div>
                </div>
                <span style="color:var(--primary); font-weight:700; font-size:0.82rem; flex-shrink:0;">Học ngay →</span>
            </div>
        `).join('') || `<div style="color:var(--text-muted); font-size:0.85rem;">Chưa có bài học nào được đăng tải.</div>`;

        //! Lộ trình đã học
        const recentHistoryHtml = quizHistory.slice(0, 3).map(h => `
            <div class="home-history-item" style="padding:8px 10px; font-size:0.84rem;">
                <span style="font-weight:600; color:var(--text-main); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:65%;">✅ ${escapeHtml(h.topic)}</span>
                <span style="font-weight:700; color:${h.percentage >= 70 ? 'var(--success)' : 'var(--warning)'};">${h.correct_answers}/${h.total_questions} (${h.percentage}%)</span>
            </div>
        `).join('') || `<div style="color:var(--text-muted); font-size:0.84rem;">Bạn chưa hoàn thành bài luyện tập nào. Hãy bắt đầu với một đề gợi ý bên cạnh nhé!</div>`;
        viewport.innerHTML = `
            <!-- 1. GIỚI THIỆU & TỔNG QUAN WEB -->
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

            <!-- 2. CÁC TÍNH NĂNG CHÍNH -->
            <div class="home-section-title">
                <span>⚡ Các tính năng nổi bật</span>
            </div>
            <div class="home-features-grid">
                <div class="home-feature-card" onclick="showFlashcardView()">
                    <div class="home-feature-icon" style="background:#eff6ff; color:#2563eb;">🗂️</div>
                    <div style="font-weight:700; font-size:0.95rem;">Flashcard Từ vựng AI</div>
                    <div style="font-size:0.82rem; color:var(--text-muted); line-height:1.45;">Tạo bộ thẻ từ vựng kèm phiên âm IPA, hình ảnh minh họa và lưu tiến độ thuộc bài.</div>
                </div>
                <div class="home-feature-card" onclick="showCustomQuizView()">
                    <div class="home-feature-icon" style="background:#f0fdf4; color:#16a34a;">✨</div>
                    <div style="font-weight:700; font-size:0.95rem;">Tự tạo bài tập AI</div>
                    <div style="font-size:0.82rem; color:var(--text-muted); line-height:1.45;">Tự chọn chủ đề, trình độ và số câu hỏi để AI thiết kế đề luyện tập tức thì.</div>
                </div>
                <div class="home-feature-card" onclick="document.querySelector('#dynamic-menu-exercises a')?.click()">
                    <div class="home-feature-icon" style="background:#fffbeb; color:#d97706;">📝</div>
                    <div style="font-weight:700; font-size:0.95rem;">Kho đề & Thi thử</div>
                    <div style="font-size:0.82rem; color:var(--text-muted); line-height:1.45;">Làm bài tính giờ chuẩn cấu trúc, chấm điểm tự động và giải thích chi tiết từng câu.</div>
                </div>
                <div class="home-feature-card" onclick="toggleAISidebar()">
                    <div class="home-feature-icon" style="background:#f3e8ff; color:#7e22ce;">🤖</div>
                    <div style="font-weight:700; font-size:0.95rem;">Trợ lý Gia sư AI</div>
                    <div style="font-size:0.82rem; color:var(--text-muted); line-height:1.45;">Giải đáp thắc mắc ngữ pháp, dịch thuật và phân tích cấu trúc câu mọi lúc.</div>
                </div>
            </div>

            <!-- 3. ĐỀ CỬ HỌC TẬP & LỘ TRÌNH ĐÃ HỌC -->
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
                        <button class="btn btn-sm" style="background:#e2e8f0; color:var(--text-main);" onclick="showProfileView()">Chi tiết</button>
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
                    <button class="btn" style="background:#e2e8f0;" onclick="document.getElementById('edit-home-intro-modal')?.remove()">Hủy</button>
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
        checkLoginStatus();
        switchLessonView('all');
        loadSidebarLessons();
    }, 100);
});

function toggleSidebar(event) {
    if (event) event.stopPropagation();
    const sidebar = document.querySelector('aside');
    const overlay = document.getElementById('sidebar-overlay');
    if (sidebar) {
        sidebar.classList.toggle('sidebar-active');
        if (overlay) overlay.classList.toggle('active', sidebar.classList.contains('sidebar-active'));
    }
}

function closeSidebarExplicitly() {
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

async function loadSidebarLessons() {
    try {
        const response = await fetch(`${API_BASE}/api/lessons`);
        const matchedLessons = await response.json();
        
        const menuContainer = document.getElementById("dynamic-menu-lessons");
        const exerciseContainer = document.getElementById("dynamic-menu-exercises");
        if (!menuContainer || !exerciseContainer) return;
        
        if (!matchedLessons || matchedLessons.length === 0) {
            menuContainer.innerHTML = `<li style="padding: 10px 20px; color: #93c5fd;">Không có bài học.</li>`;
            exerciseContainer.innerHTML = `<li style="padding: 10px 20px; color: #93c5fd;">Không có bài tập.</li>`;
            return;
        }

        const theories = matchedLessons.filter(l => l.type !== "exercise");
        const exercises = matchedLessons.filter(l => l.type === "exercise");

        menuContainer.innerHTML = theories.map(lesson => `
            <li class="menu-item" data-id="${lesson.id}">
                <a href="#" onclick="switchLessonView(${lesson.id}); return false;"><span class="menu-icon">📘</span> ${escapeHtml(lesson.title)}</a>
            </li>
        `).join('') || `<li class="menu-placeholder">Chưa có kiến thức.</li>`;

        exerciseContainer.innerHTML = exercises.map(lesson => `
            <li class="menu-item" data-id="${lesson.id}">
                <a href="#" onclick="switchLessonView(${lesson.id}); return false;"><span class="menu-icon">📝</span> ${escapeHtml(lesson.title)} (${lesson.time_limit || 0}p)</a>
            </li>   
        `).join('') || `<li class="menu-placeholder">Chưa có bài tập.</li>`;

    } catch (error) {
        console.error("Lỗi menu sidebar:", error);
    }
}

//! ==========================================
//! 3. QUẢN TRỊ BÀI HỌC (CRUD & UPLOAD FILE)
//! ==========================================


function showUploadForm(event) {
    if (event) {
        document.querySelectorAll('.menu-item').forEach(item => item.classList.remove('active'));
        if (event.currentTarget && event.currentTarget.parentElement) {
            event.currentTarget.parentElement.classList.add('active');
        }
    }

    closeSidebarExplicitly();
    const viewport = document.getElementById('lesson-viewport') || document.getElementById('adminPanelContent');
    if(!viewport) return;
    
    viewport.innerHTML = `
        <h1>➕ Đăng tải chuyên đề / Bài tập mới</h1>
        <hr style="border:0; border-top: 1px solid #cbd5e1; margin-bottom:1.5rem;">
        
        <div id="uploadFormMessage" class="form-message" style="display:none; margin-bottom:1rem; padding:10px; border-radius:6px;"></div>

        <div class="form-group" style="margin-bottom:1rem;">
            <label>Phân loại Upload *</label>
            <div style="display:flex; gap:15px; margin-top:5px; flex-wrap: wrap;">
                <label><input type="radio" name="lessonType" value="theory" checked onchange="document.getElementById('exercise-settings-block').style.display='none'"> 📚 Lý thuyết / Kiến thức</label>
                <label><input type="radio" name="lessonType" value="exercise" onchange="document.getElementById('exercise-settings-block').style.display='block'"> 📝 Bài tập (Trích xuất câu hỏi & đáp án từ file)</label>
            </div>
        </div>

        <div id="exercise-settings-block" style="display:none; background:#eff6ff; padding:15px; border-radius:8px; border:1px solid #bfdbfe; margin-bottom:1.5rem;">
            <div style="display:flex; gap:15px; flex-wrap: wrap;">
                <div style="flex:2; min-width: 180px;">
                    <label>Dạng bài trong file</label>
                    <select id="upload-exercise-type" class="form-control">
                        <option value="mixed">Trắc nghiệm (4 đáp án / True-False)</option>
                        <option value="reading">Reading (Đoạn văn & Câu hỏi trắc nghiệm)</option>
                        <option value="writing">Writing (Tự luận / Viết lại câu)</option>
                    </select>
                </div>
                <div style="flex:1; min-width: 140px;">
                    <label>Thời gian làm bài (Phút)</label>
                    <input type="number" id="upload-time-limit" class="form-control" value="15" placeholder="VD: 15" min="1">
                </div>
            </div>
            <div style="margin-top: 10px; font-size: 0.82rem; color: #1e40af;">
                💡 Hệ thống sẽ bóc tách nguyên văn toàn bộ câu hỏi và đáp án có sẵn trong file PDF/DOCX.
            </div>
        </div>

        <div class="form-group" style="margin-bottom:1.5rem;">
            <label>Chọn file đính kèm (Bắt buộc) *</label>
            <input type="file" id="upload-file" accept=".pdf,.doc,.docx,.ppt,.pptx" style="max-width: 100%;">
            <div id="fileSelectedPreview" style="margin-top:5px; color:#475569; font-size:0.85rem;"></div>
        </div>
        
        <button id="btnSubmitLesson" class="btn btn-success" style="padding:10px 18px;" onclick="submitSaveLesson(false)">🚀 Xác nhận lưu dữ liệu</button>
    `;

    document.getElementById("upload-file")?.addEventListener("change", (e) => {
        const preview = document.getElementById("fileSelectedPreview");
        if (e.target.files && e.target.files[0]) {
            const f = e.target.files[0];
            const sizeMb = (f.size / (1024 * 1024)).toFixed(2);
            preview.style.display = "block";
            preview.textContent = `📄 Đã chọn: ${f.name} (${sizeMb} MB)`;
        } else {
            preview.style.display = "none";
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

        let contentEditHtml = "";
        if (lesson.type === 'exercise') {
            try {
                editingQuizItems = JSON.parse(lesson.quiz_data || "[]");
                if (!Array.isArray(editingQuizItems)) editingQuizItems = [];
            } catch (e) {
                editingQuizItems = [];
            }

            contentEditHtml = `
                <div class="form-group">
                    <label>Danh sách câu hỏi & Đáp án</label>
                    <div class="quiz-editor-toolbar">
                        <span style="font-size: 0.85rem; color: #1e3a8a; font-weight: 600;">
                            Tích nút tròn bên trái để chọn đáp án đúng
                        </span>
                        <div style="display:flex; gap:6px; flex-wrap:wrap;">
                            <button type="button" class="btn btn-sm btn-primary" onclick="addQuizEditorItem('question')">+ Trắc nghiệm</button>
                            <button type="button" class="btn btn-sm" style="background:#e9d5ff; color:#6b21a8;" onclick="addQuizEditorItem('writing')">+ Tự luận</button>
                            <button type="button" class="btn btn-sm" style="background:#fde68a; color:#92400e;" onclick="addQuizEditorItem('passage')">+ Đoạn văn</button>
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
            <hr style="border:0; border-top: 1px solid #cbd5e1; margin-bottom:1.5rem;">
            
            <input type="hidden" id="edit-lesson-id" value="${lesson.id}">
            <input type="hidden" id="edit-lesson-type" value="${lesson.type || 'theory'}">
            
            <div class="form-group">
                <label>Tên bài học / Bài tập</label>
                <input type="text" id="upload-title" class="form-control" value="${escapeHtml(lesson.title) || ''}">
            </div>

            ${contentEditHtml}

            <div class="form-group">
                <label>Cập nhật file đính kèm (Bỏ trống nếu giữ file cũ)</label>
                <input type="file" id="upload-file" accept=".pdf,.doc,.docx,.ppt,.pptx" style="max-width: 100%;">
            </div>

            <div style="display: flex; gap: 8px; flex-wrap: wrap;">
                <button id="btnSubmitEdit" class="btn btn-success" onclick="submitSaveLesson(true)">💾 Cập nhật thay đổi</button>
                <button class="btn" style="background:#cbd5e1;" onclick="switchLessonView('${lesson.id}')">Hủy bỏ</button>
            </div>
        `;

        if (lesson.type === 'exercise') {
            renderQuizEditorList();
        }
    } catch (error) {
        console.error("Lỗi showEditForm:", error);
        alert("Không thể tải bảng chỉnh sửa.");
    }
}

function renderQuizEditorList() {
    const container = document.getElementById("quiz-visual-editor-list");
    if (!container) return;

    if (editingQuizItems.length === 0) {
        container.innerHTML = `<div style="padding: 1.5rem; text-align:center; background:#fff; border-radius:8px; color:#64748b;">Chưa có câu hỏi nào. Nhấn nút bên trên để thêm.</div>`;
        return;
    }

    let questionNumber = 1;
    container.innerHTML = editingQuizItems.map((item, idx) => {
        const type = item.type || (item.options ? 'question' : 'writing');

        if (type === 'passage') {
            return `
                <div class="quiz-editor-item">
                    <div class="quiz-editor-item-header">
                        <span class="quiz-editor-badge passage">📖 Đoạn văn đọc hiểu</span>
                        <button type="button" class="btn btn-sm btn-danger" onclick="removeQuizEditorItem(${idx})">🗑️ Xóa</button>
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
                        <button type="button" class="btn btn-sm btn-danger" onclick="removeQuizEditorItem(${idx})">🗑️ Xóa</button>
                    </div>
                    <div style="margin-bottom: 10px;">
                        <label style="font-size:0.82rem; color:#475569;">Đề bài:</label>
                        <textarea class="form-control" rows="2" oninput="editingQuizItems[${idx}].question = this.value">${escapeHtml(item.question || '')}</textarea>
                    </div>
                    <div style="margin-bottom: 10px;">
                        <label style="font-size:0.82rem; color:#16a34a;">Đáp án mẫu:</label>
                        <input type="text" class="form-control" style="border-color:#86efac; background:#f0fdf4;" value="${escapeHtml(correctAns)}" oninput="editingQuizItems[${idx}].correct_answer = this.value">
                    </div>
                    <div>
                        <label style="font-size:0.82rem; color:#475569;">Giải thích:</label>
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
                    <button type="button" class="btn btn-sm btn-danger" onclick="removeQuizEditorItem(${idx})">🗑️ Xóa</button>
                </div>
                <div style="margin-bottom: 10px;">
                    <label style="font-size:0.82rem; color:#475569;">Nội dung câu hỏi:</label>
                    <textarea class="form-control" rows="2" oninput="editingQuizItems[${idx}].question = this.value">${escapeHtml(item.question || '')}</textarea>
                </div>
                <div style="margin-bottom: 10px;">
                    <label style="font-size:0.82rem; color:#475569;">Các lựa chọn (Tích chọn đáp án đúng):</label>
                    ${optionsHtml}
                </div>
                <div>
                    <label style="font-size:0.82rem; color:#475569;">Giải thích chi tiết:</label>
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
    if (type === 'passage') {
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

    const fileInput = document.getElementById("upload-file");
    const file = fileInput?.files[0];

    if (isEdit) {
        title = document.getElementById("upload-title")?.value.trim() || title;
        lessonType = document.getElementById("edit-lesson-type")?.value || "theory";
    } else {
        if (!file) {
            showUploadFormMessage("⚠️ Vui lòng chọn file đính kèm.", true);
            return;
        }
        title = file.name.split('.').slice(0, -1).join('.'); 
        lessonType = document.querySelector('input[name="lessonType"]:checked')?.value || "theory";
        timeLimit = document.getElementById("upload-time-limit")?.value || 15;
    }

    const formData = new FormData();
    formData.append("title", title);
    formData.append("level", "All");
    formData.append("summary", "");
    formData.append("keywords", "");
    formData.append("lesson_type", lessonType);
    
    if (lessonType === "exercise" && !isEdit) {
        formData.append("time_limit", timeLimit);
        formData.append("exercise_type", document.getElementById("upload-exercise-type")?.value || "mixed");
    }

    if (isEdit) {
        if (lessonType === 'exercise') {
            formData.append("quiz_data", JSON.stringify(editingQuizItems));
        } else {
            formData.append("content", document.getElementById("edit-content")?.value || "");
        }
    }
    
    if (file) formData.append("file", file);

    const btnId = isEdit ? "btnSubmitEdit" : "btnSubmitLesson";
    const btn = document.getElementById(btnId);
    if (btn) { btn.disabled = true; btn.innerText = isEdit ? "Đang cập nhật..." : "Đang tải lên & trích xuất đề..."; }

    let url = isEdit ? `${API_BASE}/api/lessons/${document.getElementById("edit-lesson-id")?.value}` : `${API_BASE}/api/lessons`;
    let method = isEdit ? 'PUT' : 'POST';

    try {
        const response = await fetch(url, {
            method: method,
            headers: { 'Authorization': `Bearer ${token}` },
            body: formData
        });

        if (response.ok) {
            if (isEdit) {
                alert("Cập nhật dữ liệu thành công!");
                await loadSidebarLessons();
                switchLessonView(document.getElementById("edit-lesson-id")?.value);
            } else {
                showUploadFormMessage("🎉 Tải lên và trích xuất câu hỏi + đáp án thành công!", false);
                await loadSidebarLessons();
                setTimeout(() => switchLessonView('all'), 1500);
            }
        } else {
            const errData = await response.json();
            const errMsg = `Lỗi: ${errData.detail || 'Thao tác thất bại'}`;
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
    el.style.background = isError ? "#fef2f2" : "#f0fdf4";
    el.style.color = isError ? "#ef4444" : "#16a34a";
    el.style.border = `1px solid ${isError ? '#fca5a5' : '#86efac'}`;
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

        const resData = await response.json();
        if (!resultsContainer) return;
        resultsContainer.innerHTML = "";

        if (resData.type === "vocabulary") {
            const voc = resData.data;
            // Tách các nghĩa đánh số 1. 2. 3. thành từng dòng gọn gàng
            const rawMeaning = String(voc.meaning || "");
            const meaningParts = rawMeaning.split(/(?=\b\d+\.\s)/).map(s => s.trim()).filter(Boolean);
            const meaningHtml = meaningParts.length > 1
                ? `<ul class="vocab-meaning-list">${meaningParts.map(m => `<li>${escapeHtml(m.replace(/^\d+\.\s*/, ''))}</li>`).join('')}</ul>`
                : `<div style="font-size:1.02rem; line-height:1.6; color:var(--text-main);">${escapeHtml(rawMeaning)}</div>`;

            const safeWordAttr = escapeHtml(voc.word).replace(/'/g, "\\'");

            resultsContainer.innerHTML = `
                <div class="vocab-result-card">
                    <div class="vocab-result-header">
                        <div class="vocab-word-group">
                            <h2 class="vocab-word-title">${escapeHtml(voc.word)}</h2>
                            <button type="button" class="btn-speak-word" onclick="speakEnglishWord('${safeWordAttr}')" title="Nghe phát âm">🔊</button>
                        </div>
                        <span class="vocab-pos-pill">${escapeHtml(voc.pos)}</span>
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
                                    const safeSyn = escapeHtml(s).replace(/'/g, "\\'");
                                    return `<button type="button" class="vocab-synonym-chip" onclick="searchSynonymWord('${safeSyn}')">${escapeHtml(s)}</button>`;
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
                    <div class="home-rec-item" onclick="switchLessonView(${lesson.id})" style="margin-bottom:10px;">
                        <div>
                            <div style="font-weight:700; color:var(--primary); margin-bottom:4px;">${escapeHtml(lesson.title)}</div>
                            <p style="margin:0; font-size:0.85rem; color:var(--text-muted);">${escapeHtml(lesson.summary) || ''}</p>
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
    return typeof marked !== 'undefined' ? marked.parse(rawResponse) : rawResponse;
}

//! ==========================================
//! 5. AI CHAT
//! ==========================================
async function sendChatMessage() {
    const token = getCleanToken();
    if (!token) return alert("Phiên làm việc đã hết hạn. Vui lòng đăng nhập lại.");

    const inputField = document.getElementById("chat-input");
    const msg = inputField?.value.trim();
    if (!msg) return;

    const chatBox = document.getElementById("chat-box");
    if (!chatBox) return;

    chatBox.innerHTML += `<div class="chat-bubble chat-user">${escapeHtml(msg)}</div>`;
    inputField.value = "";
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
            chatBox.innerHTML += `<div class="chat-bubble chat-ai" style="color:var(--danger, #ef4444)">❌ Token hết hạn. Vui lòng đăng nhập lại.</div>`;
            return;
        }

        const data = await response.json();
        if (data.response) {
            chatBox.innerHTML += `<div class="chat-bubble chat-ai">${formatAIResponse(data.response)}</div>`;
            chatBox.scrollTop = chatBox.scrollHeight;
        }
        handleStreakUpdate(data.streak);
    } catch (err) {
        chatBox.innerHTML += `<div class="chat-bubble chat-ai" style="color:var(--danger, #ef4444)">❌ Lỗi kết nối AI Chat.</div>`;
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
        try { user = JSON.parse(userInfoRaw); } catch(e){}
    }

    const viewport = document.getElementById('lesson-viewport');
    if (!viewport) return;

    if (!user || !token) {
        viewport.innerHTML = `
            <div style="text-align: center; padding: 3rem 1rem;">
                <h2>🔑 Bạn chưa đăng nhập</h2>
                <p style="color: #64748b;">Vui lòng đăng nhập để xem tiến độ làm bài.</p>
            </div>
        `;
        return;
    }

    document.querySelectorAll('.menu-item').forEach(item => item.classList.remove('active'));
    closeSidebarExplicitly();

    const isAdmin = user.email === 'hoangminhduc2009.bh@gmail.com' || user.role === 'admin';
    const roleText = isAdmin ? 'Quản trị viên' : 'Học viên Chính thức';
    const roleBg = isAdmin ? '#fef3c7' : '#eff6ff';
    const roleColor = isAdmin ? '#d97706' : '#3b82f6';

    viewport.innerHTML = `
        <div class="profile-container">
            <div style="display:flex; align-items:center; gap:16px; margin-bottom:20px; flex-wrap: wrap;">
                <img src="${user.picture || 'https://api.dicebear.com/7.x/bottts/svg?seed=Felix'}" referrerpolicy="no-referrer" style="width:72px; height:72px; border-radius:50%; border:3px solid ${roleColor}; object-fit: cover;">
                <div>
                    <h1 style="margin:0; font-size:1.4rem;">${escapeHtml(user.name) || 'Học viên'}</h1>
                    <p style="margin:4px 0; color:#475569; font-size:0.85rem; word-break: break-all;">${escapeHtml(user.email) || ''}</p>
                    <span style="display:inline-block; background:${roleBg}; color:${roleColor}; padding:2px 8px; border-radius:4px; font-weight:600; font-size:0.8rem;">${roleText}</span>
                </div>
            </div>
            <hr style="border:0; border-top: 1px solid #cbd5e1; margin: 1.25rem 0;">
            
            <h3>📊 Tiến độ & Lịch sử làm bài</h3>
            <div id="history-loading" style="color: #475569; margin-top: 10px;">Đang tải dữ liệu từ máy chủ...</div>
            <div id="history-content" class="hidden">
                <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(110px, 1fr)); gap:10px; margin: 15px 0 25px 0;">
                    <div style="background:#f8fafc; border:1px solid #e2e8f0; padding:0.85rem; border-radius:8px; text-align:center;">
                        <div id="stat-total-quiz" style="font-size:1.5rem; font-weight:700; color:#3b82f6;">0</div>
                        <div style="font-size:0.78rem; color:#64748b;">Bài đã làm</div>
                    </div>
                    <div style="background:#f8fafc; border:1px solid #e2e8f0; padding:0.85rem; border-radius:8px; text-align:center;">
                        <div id="stat-total-questions" style="font-size:1.5rem; font-weight:700; color:#8b5cf6;">0</div>
                        <div style="font-size:0.78rem; color:#64748b;">Tổng số câu</div>
                    </div>
                    <div style="background:#f8fafc; border:1px solid #e2e8f0; padding:0.85rem; border-radius:8px; text-align:center;">
                        <div id="stat-avg-score" style="font-size:1.5rem; font-weight:700; color:#22c55e;">0%</div>
                        <div style="font-size:0.78rem; color:#64748b;">Tỷ lệ đúng</div>
                    </div>
                </div>

                <h4>📋 Chi tiết các lần nộp bài:</h4>
                <div style="overflow-x: auto;">
                    <table style="width:100%; border-collapse: collapse; margin-top: 10px; background: white; border-radius: 8px; overflow: hidden; border: 1px solid #e2e8f0; min-width: 420px;">
                        <thead>
                            <tr style="background: #f1f5f9; text-align: left; font-size: 0.82rem; color: #64748b;">
                                <th style="padding: 10px 12px;">Thời gian</th>
                                <th style="padding: 10px 12px;">Chủ đề</th>
                                <th style="padding: 10px 12px;">Kết quả</th>
                                <th style="padding: 10px 12px;">Tỷ lệ</th>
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
            document.getElementById("history-content").innerHTML = `<p style="color:#475569;">Sếp chưa có lịch sử làm bài tập nào trên hệ thống.</p>`;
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
                <tr style="border-bottom: 1px solid #e2e8f0; font-size: 0.85rem;">
                    <td style="padding: 10px 12px; color: #64748b;">${dateStr}</td>
                    <td style="padding: 10px 12px; font-weight: 600;">${escapeHtml(item.topic)}</td>
                    <td style="padding: 10px 12px;">${item.correct_answers} / ${item.total_questions}</td>
                    <td style="padding: 10px 12px; font-weight: 700; color: ${item.percentage >= 70 ? '#22c55e' : '#ef4444'}">${item.percentage}%</td>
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

    viewport.innerHTML = `
        <h1>🗂️ Flashcard Từ vựng</h1>
        <p style="color: var(--text-muted); font-size: 0.9rem; margin-bottom: 1.25rem;">
            Nhập một chủ đề (ví dụ: "Animals", "School Subjects", "Emotions"), AI sẽ tạo bộ từ vựng kèm phiên âm IPA, nghĩa, ví dụ và ảnh minh họa.
        </p>

        <div class="flashcard-wrapper-box">
            <div style="display: flex; gap: 8px; margin-bottom: 1rem; flex-wrap: wrap;">
                <input type="text" id="flashcard-topic-input" class="form-control" style="flex: 1; min-width: 180px;" placeholder="Nhập chủ đề từ vựng..." onkeypress="if(event.key === 'Enter') generateFlashcards()">
                <input type="number" id="flashcard-count-input" class="form-control" value="10" min="4" max="20" style="width: 85px;" title="Số lượng thẻ">
                <button class="btn btn-primary" onclick="generateFlashcards()">🚀 Tạo Flashcard</button>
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
            <span onclick="loadFlashcardsByTopic('${t.topic.replace(/'/g, "\\'")}')" 
                style="cursor:pointer; background:#eff6ff; color:var(--primary,#3b82f6); padding:5px 12px; border-radius:16px; font-size:0.8rem; font-weight:600; border:1px solid #bfdbfe;">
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
        studyArea.innerHTML = `<div style="text-align:center; padding:3rem; color:var(--primary,#3b82f6);">🤖 AI đang biên soạn bộ flashcard "${escapeHtml(topic)}"...</div>`;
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
        studyArea.innerHTML = `<div style="text-align:center; padding:3rem; color:var(--primary,#3b82f6);">Đang tải bộ thẻ "${escapeHtml(topic)}"...</div>`;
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

function renderFlashcardStudy(cards, topic) {
    currentFlashcards = cards;
    currentFlashcardTopic = topic;
    currentFlashcardIndex = 0;

    const studyArea = document.getElementById("flashcard-study-area");
    if (!studyArea) return;

    studyArea.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom: 0.75rem;">
            <h3 style="margin:0; color: var(--primary, #3b82f6);">📖 ${escapeHtml(topic)}</h3>
            <span id="flashcard-position" style="font-size:0.85rem; color:var(--text-muted); font-weight:600;"></span>
        </div>
        <div id="flashcard-progress-dots" style="display:flex; gap:4px; flex-wrap:wrap; margin-bottom:1rem;"></div>

        <div class="flashcard-stage">
            <div class="flashcard" id="flashcard-el" onclick="flipCurrentFlashcard()">
                <div class="flashcard-inner" id="flashcard-inner">
                    <div class="flashcard-face flashcard-front" id="flashcard-front"></div>
                    <div class="flashcard-face flashcard-back" id="flashcard-back"></div>
                </div>
            </div>
        </div>

        <div class="flashcard-nav">
            <button class="btn" style="background:#e2e8f0;" onclick="navigateFlashcard(-1)">⬅️ Trước</button>
            <button class="btn btn-danger" onclick="markCurrentFlashcard('learning')">❌ Chưa thuộc</button>
            <button class="btn btn-success" onclick="markCurrentFlashcard('known')">✅ Đã thuộc</button>
            <button class="btn" style="background:#e2e8f0;" onclick="navigateFlashcard(1)">Tiếp ➡️</button>
        </div>
    `;

    renderCurrentFlashcardFace();
    renderFlashcardDots();
}

function renderCurrentFlashcardFace() {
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

    front.innerHTML = `
        ${imageHtml}
        <div class="flashcard-word">${escapeHtml(card.word)}</div>
        <div class="flashcard-phonetic">${escapeHtml(card.phonetic) || ''}</div>
        <div class="flashcard-hint">👆 Nhấn để xem nghĩa</div>
    `;

    back.innerHTML = `
        <div class="flashcard-pos">${escapeHtml(card.part_of_speech) || ''}</div>
        <div class="flashcard-meaning">${escapeHtml(card.meaning) || ''}</div>
        <div class="flashcard-example">
            <div>📝 ${escapeHtml(card.example_en) || ''}</div>
            <div style="color: var(--text-muted); font-style: italic;">${escapeHtml(card.example_vi) || ''}</div>
        </div>
    `;
}

function renderFlashcardDots() {
    const dotsContainer = document.getElementById("flashcard-progress-dots");
    if (!dotsContainer) return;

    dotsContainer.innerHTML = currentFlashcards.map((card, idx) => {
        const status = currentFlashcardProgress[card.id] || "new";
        let color = "#cbd5e1";
        if (status === "known") color = "#16a34a";
        else if (status === "learning") color = "#f59e0b";
        const activeStyle = idx === currentFlashcardIndex ? "outline: 2px solid var(--primary,#3b82f6); outline-offset: 1px;" : "";
        return `<span onclick="jumpToFlashcard(${idx})" style="cursor:pointer; width:12px; height:12px; border-radius:50%; background:${color}; display:inline-block; ${activeStyle}"></span>`;
    }).join('');
}

function flipCurrentFlashcard() {
    document.getElementById("flashcard-inner")?.classList.toggle("is-flipped");
}

function navigateFlashcard(direction) {
    if (currentFlashcards.length === 0) return;
    currentFlashcardIndex = (currentFlashcardIndex + direction + currentFlashcards.length) % currentFlashcards.length;
    renderCurrentFlashcardFace();
    renderFlashcardDots();
}

function jumpToFlashcard(idx) {
    currentFlashcardIndex = idx;
    renderCurrentFlashcardFace();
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
    renderFlashcardDots();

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

    navigateFlashcard(1);
}

//! ==========================================
//! 8. LÀM BÀI TẬP & CHẤM ĐIỂM
//! ==========================================



function renderExerciseLobby(lesson, viewport, isAdmin = false) {
    let quizList = [];
    try {
        quizList = JSON.parse(lesson.quiz_data || "[]");
        if (!Array.isArray(quizList)) quizList = [];
    } catch (e) {
        viewport.innerHTML = `<p style="color:var(--danger, #ef4444);">❌ Lỗi dữ liệu bài tập hoặc đề chưa có câu hỏi.</p>`;
        return;
    }

    // Đếm chính xác số câu hỏi (bỏ qua thẻ đoạn văn đọc hiểu)
    const questionItems = quizList.filter(q => q.type !== 'passage');
    const totalQuestions = questionItems.length;

    // Nhận diện cấu trúc dạng câu hỏi có trong đề
    const hasPassage = quizList.some(q => q.type === 'passage');
    const hasWriting = questionItems.some(q => q.type === 'writing' || !Array.isArray(q.options));
    const hasMCQ = questionItems.some(q => q.type !== 'writing' && Array.isArray(q.options));

    const structureTags = [];
    if (hasMCQ) structureTags.push("Trắc nghiệm");
    if (hasPassage) structureTags.push("Đọc hiểu");
    if (hasWriting) structureTags.push("Tự luận / Viết");
    const structureText = structureTags.length > 0 ? structureTags.join(" • ") : "Tổng hợp";

    const timeText = (lesson.time_limit && lesson.time_limit > 0)
        ? `${lesson.time_limit} phút`
        : "Không giới hạn";

    const descriptionText = (lesson.summary && lesson.summary.trim())
        ? escapeHtml(lesson.summary)
        : `Bài kiểm tra gồm <b>${totalQuestions} câu hỏi</b> (${structureText}). Hãy đọc kỹ yêu cầu từng câu trước khi chọn hoặc nhập đáp án.`;

    // Lưu tạm thông tin đề để khởi chạy khi bấm nút Bắt đầu
    pendingExerciseSession = { lesson, isAdmin };

    let adminQuickBar = "";
    if (isAdmin) {
        adminQuickBar = `
            <div style="display:flex; justify-content:flex-end; gap:8px; margin-bottom:12px; flex-wrap:wrap;">
                <button class="btn btn-sm" style="background:#eab308; color:#fff;" onclick="showEditForm(${lesson.id})">✏️ Sửa đề & đáp án</button>
                <button class="btn btn-sm btn-danger" onclick="deleteLesson(${lesson.id})">🗑️ Xóa đề</button>
            </div>
        `;
    }

    viewport.innerHTML = `
        <div class="exam-lobby-wrapper">
            <div class="exam-lobby-header">
                <div class="exam-lobby-badge">📝 Thông tin bài kiểm tra</div>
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
                        <div class="exam-stat-value" style="font-size:0.95rem;">${structureText}</div>
                        <div class="exam-stat-label">Hình thức</div>
                    </div>
                </div>

                <div class="exam-lobby-info">
                    <div style="font-weight:700; color:#1e3a8a; margin-bottom:4px;">📌 Nội dung & Hướng dẫn:</div>
                    <div>${descriptionText}</div>
                </div>

                <ul class="exam-lobby-rules">
                    <li>• Đồng hồ đếm ngược sẽ bắt đầu chạy ngay khi bạn nhấn <b>Bắt đầu làm bài</b>.</li>
                    <li>• Hệ thống tự động nộp bài và chấm điểm khi hết thời gian quy định.</li>
                    <li>• Sau khi nộp bài, bạn có thể xem đáp án đúng và giải thích chi tiết từng câu.</li>
                </ul>

                <div class="exam-lobby-actions">
                    <button class="btn-start-exam" onclick="startSavedExercise()">
                        🚀 Bắt đầu làm bài
                    </button>
                    <button class="btn" style="background:#e2e8f0; color:#334155; width:100%;" onclick="switchLessonView('all')">
                        ← Quay lại danh sách bài học
                    </button>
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
function showCustomQuizView(event) {
    document.querySelectorAll('.menu-item').forEach(item => item.classList.remove('active'));
    document.querySelector('.menu-item[data-id="custom-quiz"]')?.classList.add('active');
    closeSidebarExplicitly();

    const viewport = document.getElementById('lesson-viewport');
    if (!viewport) return;

    viewport.innerHTML = `
        <div style="max-width: 720px; margin: 0 auto;">
            <h1>✨ Tự tạo bài tập luyện tập với AI</h1>
            <p style="color: var(--text-muted); font-size: 0.9rem; margin-bottom: 1.5rem;">
                Nhập chủ đề ngữ pháp hoặc từ vựng bạn muốn ôn tập, AI sẽ thiết kế đề trắc nghiệm kèm giải thích chi tiết ngay lập tức.
            </p>

            <div style="background: #f8fafc; border: 1px solid var(--border-color); border-radius: var(--radius-lg); padding: 1.5rem;">
                <div class="form-group">
                    <label>Chủ đề muốn luyện tập *</label>
                    <input type="text" id="custom-quiz-topic" class="form-control" placeholder="VD: Câu điều kiện loại 1, 2, 3 / Thì hiện tại hoàn thành / Từ vựng Unit 5...">
                </div>

                <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; margin-bottom: 1.25rem;">
                    <div>
                        <label style="display:block; font-weight:600; font-size:0.88rem; margin-bottom:6px; color:var(--text-secondary);">Trình độ mục tiêu</label>
                        <select id="custom-quiz-level" class="form-control">
                            <option value="Cơ bản (A2 - B1)">Cơ bản (A2 - B1)</option>
                            <option value="Ôn thi THPT Quốc Gia (B1 - B2)" selected>Ôn thi THPT Quốc Gia (B1 - B2)</option>
                            <option value="Nâng cao (B2 - C1)">Nâng cao (B2 - C1)</option>
                        </select>
                    </div>
                    <div>
                        <label style="display:block; font-weight:600; font-size:0.88rem; margin-bottom:6px; color:var(--text-secondary);">Số lượng câu hỏi</label>
                        <select id="custom-quiz-count" class="form-control">
                            <option value="5">5 câu (Luyện nhanh 5 phút)</option>
                            <option value="10" selected>10 câu (Tiêu chuẩn 10 phút)</option>
                            <option value="15">15 câu (Tổng ôn 15 phút)</option>
                        </select>
                    </div>
                </div>

                <div style="margin-bottom: 1.25rem;">
                    <div style="font-size: 0.8rem; color: var(--text-muted); margin-bottom: 6px;">💡 Gợi ý chủ đề phổ biến:</div>
                    <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                        ${["Thì động từ (Tenses)", "Câu bị động (Passive Voice)", "Mệnh đề quan hệ", "Cụm động từ (Phrasal Verbs)", "Giới từ & Liên từ"].map(tag => `
                            <span onclick="document.getElementById('custom-quiz-topic').value='${tag}'" style="cursor:pointer; background:#fff; border:1px solid var(--primary-border); color:var(--primary); padding:4px 10px; border-radius:999px; font-size:0.78rem; font-weight:600;">+ ${tag}</span>
                        `).join('')}
                    </div>
                </div>

                <button id="btn-generate-custom-quiz" class="btn btn-primary" style="width:100%; padding: 0.8rem; font-size: 0.95rem;" onclick="generateAndStartCustomQuiz()">
                    🚀 Tạo đề & Bắt đầu làm bài
                </button>
            </div>
        </div>
    `;
}

async function generateAndStartCustomQuiz() {
    const token = getCleanToken();
    if (!token) return alert("Vui lòng đăng nhập để sử dụng tính năng tự tạo bài tập AI!");

    const topic = document.getElementById("custom-quiz-topic")?.value.trim();
    const level = document.getElementById("custom-quiz-level")?.value || "THPT";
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
            title: `Luyện tập AI: ${data.topic || topic}`,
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

//! ==========================================
//! GIAO DIỆN LÀM ĐỀ MỚI (CÓ THANH TIẾN ĐỘ & BẢNG CÂU HỎI)
//! ==========================================
function renderSavedExercise(lesson, viewport, isAdmin = false) {
    let quizList = [];
    try {
        quizList = JSON.parse(lesson.quiz_data);
    } catch(e) {
        viewport.innerHTML = `<p style="color:var(--danger)">Lỗi tải dữ liệu bài tập hoặc bài tập trống.</p>`;
        return;
    }

    const totalQuestions = quizList.filter(q => q.type !== 'passage').length;

    let adminActionsHtml = "";
    if (isAdmin && lesson.id) {
        adminActionsHtml = `
            <div style="display: flex; gap: 6px; flex-shrink: 0;">
                <button class="btn btn-sm" style="background:#eab308; color:#fff;" onclick="showEditForm(${lesson.id})">✏️ Sửa đề</button>
                <button class="btn btn-sm btn-danger" onclick="deleteLesson(${lesson.id})">🗑️ Xóa</button>
            </div>
        `;
    }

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
            <div class="exam-q-palette" id="exam-q-palette">
                ${paletteDotsHtml}
            </div>
        </div>
        
        <div id="exercise-container" data-topic="${escapeHtml(lesson.title)}"></div>
        
        <div style="display:flex; gap:10px; margin-top:20px; flex-wrap:wrap;">
            <button id="btn-submit-exercise" class="btn btn-success" style="flex:1; padding:13px; font-size:0.95rem;" onclick="submitExercise()">
                ✅ Nộp bài, Lưu điểm & Xem giải thích
            </button>
            <button class="btn" style="background:#e2e8f0; color:var(--text-main); padding:13px 18px;" onclick="switchLessonView('all')">
                Thoát
            </button>
        </div>
    `;

    const container = document.getElementById("exercise-container");
    let questionIdx = 1;

    const updateAnsweredProgress = () => {
        const qCards = document.querySelectorAll("#exercise-container .quiz-card[data-q-num]");
        let answered = 0;
        qCards.forEach(c => {
            const num = c.dataset.qNum;
            const hasAns = (c.dataset.userAnswer || "").trim().length > 0;
            if (hasAns) answered++;
            document.getElementById(`q-dot-${num}`)?.classList.toggle("answered", hasAns);
        });
        const counterEl = document.getElementById("exam-answered-counter");
        if (counterEl) counterEl.innerText = `Đã làm: ${answered}/${totalQuestions}`;
    };

    quizList.forEach((q) => {
        const card = document.createElement("div"); 
        card.className = "quiz-card";

        if (q.type === 'passage') {
            card.style.background = "#f8fafc";
            card.innerHTML = `<div style="font-weight:700; color:var(--primary); margin-bottom:8px;">📖 Đoạn văn đọc hiểu</div><p style="white-space: pre-wrap; line-height: 1.65; margin:0; color:var(--text-main);">${escapeHtml(q.content)}</p>`;
            card.dataset.type = 'passage';
            container.appendChild(card);
            return;
        }

        const currentNum = questionIdx++;
        card.id = `quiz-card-${currentNum}`;
        card.dataset.qNum = currentNum;
        card.dataset.correctAnswer = q.correct_answer || q.answer || "";
        card.dataset.explanation = q.explanation || "Chưa có lời giải thích.";
        card.dataset.type = q.type || 'question';

        const qHeader = document.createElement("div");
        qHeader.className = "quiz-q-header";
        qHeader.innerHTML = `
            <span class="quiz-q-badge">Câu ${currentNum}</span>
            <div style="font-weight:600; font-size:0.96rem; line-height:1.5; color:var(--text-main);">${escapeHtml(q.question)}</div>
        `;
        card.appendChild(qHeader);

        if (q.type === 'writing' || !q.options) {
            const textarea = document.createElement("textarea");
            textarea.className = "form-control";
            textarea.rows = 3;
            textarea.placeholder = "Nhập câu trả lời của bạn vào đây...";
            textarea.oninput = () => {
                card.dataset.userAnswer = textarea.value;
                updateAnsweredProgress();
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
                    updateAnsweredProgress();
                };
                card.appendChild(btn);
            });
        }

        const ansBox = document.createElement("div"); 
        ansBox.className = "quiz-ans-box hidden";
        card.appendChild(ansBox); 

        if (isAdmin) {
            const adminAnsBox = document.createElement("div");
            adminAnsBox.style.cssText = "margin-top:10px; padding:10px; background:#fffbeb; border:1px dashed #f59e0b; border-radius:8px;";
            adminAnsBox.innerHTML = `<span style="color:#d97706; font-size:0.82rem; font-weight:700;">[Admin] Đáp án:</span> <span style="font-size:0.88rem;">${escapeHtml(q.correct_answer || q.answer)}</span>`;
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
                submitExercise();
            }
        }, 1000);
    }
}

window.submitExercise = async function() {
    if (exerciseTimerInterval){
        clearInterval(exerciseTimerInterval);

        const timerbanner = document.getElementById("exercise-timer-banner");

        if (timerbanner){
            timerbanner.style.background = "#f0fdf4"; // Đổi màu xanh lá
            timerbanner.style.color = "#16a34a";
            timerbanner.style.borderColor = "#86efac";
            timerbanner.innerHTML = "✅ Đã nộp bài";
        }
    }

    const token = getCleanToken();
    if (!token) return alert("Sếp cần đăng nhập để lưu điểm bài làm!");

    const container = document.getElementById("exercise-container");
    const topic = container ? container.dataset.topic : "Bài tập rèn luyện";
    
    const cards = document.querySelectorAll("#exercise-container .quiz-card");
    let totalQuestions = 0;
    let correctCount = 0;

    const qDot = document.getElementById(`q-dot-${card.dataset.qNum}`);

        if (card.dataset.type === 'writing' || !card.querySelector('.quiz-opt')) {
            card.style.border = "2px solid #f59e0b"; 
            ansBox.style.color = "#d97706";
            ansBox.innerHTML = `<strong>Tự luận / Viết: Vui lòng tự đối chiếu kết quả</strong><br>Câu trả lời của bạn: <em>${escapeHtml(userAns)}</em><br><strong>Gợi ý: ${escapeHtml(correctAns)}</strong><br><span style="color:#64748b; font-size:0.85rem;">💡 ${escapeHtml(explanation)}</span>`;
            if (userAns.length > 2) {
                correctCount++;
                qDot?.classList.add("correct");
            }
        } else {
            if (userAns && userAns.toLowerCase() === correctAns.toLowerCase()) {
                correctCount++;
                card.style.border = "2px solid #22c55e"; 
                ansBox.style.color = "#16a34a";
                ansBox.innerHTML = `<strong>✅ Chính xác!</strong><br><span style="color:#64748b; font-size:0.85rem;">💡 ${escapeHtml(explanation)}</span>`;
                qDot?.classList.add("correct");
            } else {
                card.style.border = "2px solid #ef4444";
                ansBox.style.color = "#dc2626";
                ansBox.innerHTML = `<strong>❌ Sai! Đáp án đúng là: ${escapeHtml(correctAns)}</strong><br><span style="color:#64748b; font-size:0.85rem;">💡 ${escapeHtml(explanation)}</span>`;
                qDot?.classList.add("wrong");
            }
        }

    if (totalQuestions === 0) return alert("Không có câu hỏi nào để nộp!");

    const percentage = Math.round((correctCount / totalQuestions) * 100);
    
    try {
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
            alert(`🎉 Lưu kết quả thành công! Sếp đạt ${correctCount}/${totalQuestions} câu (${percentage}%).`);
            
            const submitBtn = document.getElementById("btn-submit-exercise");
            if (submitBtn) submitBtn.disabled = true;

            if (typeof handleStreakUpdate === 'function') {
                handleStreakUpdate(resultData.streak);
            }
        } else {
            const errData = await response.json();
            alert(`⚠️ Không thể lưu kết quả: ${errData.detail || 'Lỗi server'}`);
        }
    } catch (err) {
        console.error("Lỗi lưu điểm:", err);
        alert("❌ Lỗi kết nối máy chủ khi lưu điểm.");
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
        <hr style="border:0; border-top: 1px solid #cbd5e1; margin-bottom: 1.25rem;">
        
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
        container.innerHTML = `<div style="color: var(--danger); padding: 1rem; background: #fef2f2; border-radius: 8px; border: 1px solid #fca5a5;">❌ ${escapeHtml(err.message)}</div>`;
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
        container.innerHTML = `<div style="text-align:center; padding: 2rem; color: var(--text-muted); background: var(--bg-surface); border-radius: 8px; border: 1px solid var(--border-color);">Không tìm thấy người dùng nào.</div>`;
        return;
    }

    const currentUserEmail = (() => {
        try { return JSON.parse(localStorage.getItem('user_info')).email; } catch(e) { return ""; }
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
        const roleBtnColor = isAdminRole ? 'background:#f59e0b; color:#fff;' : 'background:#3b82f6; color:#fff;';

        //! Không cho phép tự xóa/hạ quyền chính mình hoặc đụng vào Super Admin
        const disableModify = isSuperAdmin || isSelf;

        return `
            <tr>
                <td data-label="Học viên">
                    <div style="display:flex; align-items:center; gap:10px;">
                        <img src="${u.picture || 'https://api.dicebear.com/7.x/bottts/svg?seed=Felix'}" referrerpolicy="no-referrer" style="width:36px; height:36px; border-radius:50%; object-fit:cover; border:1px solid #cbd5e1;">
                        <div style="text-align:left;">
                            <div style="font-weight:600; color:#0f172a;">${escapeHtml(u.name || 'Học viên')}</div>
                            <div style="font-size:0.78rem; color:#64748b; word-break:break-all;">${escapeHtml(u.email)}</div>
                        </div>
                    </div>
                </td>
                <td data-label="Vai trò">${roleBadge}</td>
                <td data-label="Chuỗi / Điểm TB">
                    <span style="font-weight:600; color:#c2410c;">🔥 ${u.current_streak || 0}</span>
                    <span style="margin: 0 4px; color:#cbd5e1;">|</span>
                    <span style="font-weight:600; color:#16a34a;">🎯 ${u.avg_score != null ? u.avg_score + '%' : 'Chưa làm bài'}</span>
                </td>
                <td data-label="Thao tác">
                    <div class="admin-action-group">
                        <button class="btn btn-sm btn-success" onclick="viewUserScoresModal(${u.id}, '${escapeHtml(u.name || u.email).replace(/'/g, "\\'")}')">
                            📊 Xem điểm
                        </button>
                        ${!disableModify ? `
                            <button class="btn btn-sm" style="${roleBtnColor}" onclick="toggleUserAdminRole(${u.id}, '${nextRole}', '${escapeHtml(u.email).replace(/'/g, "\\'")}')">
                                ${roleBtnText}
                            </button>
                            <button class="btn btn-sm btn-danger" onclick="deleteUserAccount(${u.id}, '${escapeHtml(u.email).replace(/'/g, "\\'")}')">
                                🗑️ Xóa
                            </button>
                        ` : `<span style="font-size:0.75rem; color:#94a3b8; padding: 4px 6px;">(Mặc định)</span>`}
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

//? Xem chi tiết bảng điểm của 1 người dùng

async function viewUserScoresModal(userId, userName) {
    const token = getCleanToken();
    
    //! Tạo khung Modal

    const modalOverlay = document.createElement("div");
    modalOverlay.className = "admin-modal-overlay";
    modalOverlay.id = "admin-score-modal";
    modalOverlay.onclick = (e) => { if (e.target === modalOverlay) modalOverlay.remove(); };

    modalOverlay.innerHTML = `
        <div class="admin-modal">
            <div class="admin-modal-header">
                <h3 style="margin:0; font-size:1.05rem; color:#0f172a;">📊 Bảng điểm: ${escapeHtml(userName)}</h3>
                <button class="close-sidebar-btn" onclick="document.getElementById('admin-score-modal')?.remove()">✕</button>
            </div>
            <div class="admin-modal-body" id="admin-modal-score-content">
                <div style="text-align:center; padding:2rem; color:#64748b;">Đang tải lịch sử làm bài...</div>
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
            contentBox.innerHTML = `<div style="text-align:center; padding:2rem; color:#64748b;">Học viên này chưa làm bài kiểm tra nào.</div>`;
            return;
        }

        let totalQ = 0, totalC = 0;
        const rows = scores.map(s => {
            totalQ += Number(s.total_questions || 0);
            totalC += Number(s.correct_answers || 0);
            const dateStr = s.created_at ? new Date(s.created_at).toLocaleString('vi-VN') : '';
            return `
                <tr style="border-bottom:1px solid #e2e8f0; font-size:0.85rem;">
                    <td style="padding:8px 10px; color:#64748b;">${dateStr}</td>
                    <td style="padding:8px 10px; font-weight:600;">${escapeHtml(s.topic)}</td>
                    <td style="padding:8px 10px;">${s.correct_answers}/${s.total_questions}</td>
                    <td style="padding:8px 10px; font-weight:700; color:${s.percentage >= 70 ? '#16a34a' : '#ef4444'};">${s.percentage}%</td>
                </tr>
            `;
        }).join('');

        const avg = totalQ > 0 ? ((totalC / totalQ) * 100).toFixed(1) : 0;

        contentBox.innerHTML = `
            <div style="display:flex; gap:10px; margin-bottom:15px; flex-wrap:wrap;">
                <div style="flex:1; background:#f8fafc; padding:10px; border-radius:8px; text-align:center; border:1px solid #e2e8f0;">
                    <div style="font-size:1.3rem; font-weight:700; color:#2563eb;">${scores.length}</div>
                    <div style="font-size:0.75rem; color:#64748b;">Số lần làm bài</div>
                </div>
                <div style="flex:1; background:#f8fafc; padding:10px; border-radius:8px; text-align:center; border:1px solid #e2e8f0;">
                    <div style="font-size:1.3rem; font-weight:700; color:#16a34a;">${avg}%</div>
                    <div style="font-size:0.75rem; color:#64748b;">Tỷ lệ đúng TB</div>
                </div>
            </div>
            <div style="overflow-x:auto;">
                <table style="width:100%; border-collapse:collapse; min-width:380px;">
                    <thead>
                        <tr style="background:#f1f5f9; text-align:left; font-size:0.8rem; color:#475569;">
                            <th style="padding:8px 10px;">Thời gian</th>
                            <th style="padding:8px 10px;">Chủ đề</th>
                            <th style="padding:8px 10px;">Số câu</th>
                            <th style="padding:8px 10px;">Điểm</th>
                        </tr>
                    </thead>
                    <tbody>${rows}</tbody>
                </table>
            </div>
        `;
    } catch (err) {
        contentBox.innerHTML = `<div style="color:#ef4444; text-align:center; padding:1rem;">❌ ${escapeHtml(err.message)}</div>`;
    }
}

//! Nâng quyền Admin hoặc Hạ quyền về Học viên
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

//! Xóa người dùng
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
