const API_BASE = '/api/v1';

let authToken = localStorage.getItem('gtek_token') || localStorage.getItem('token') || null;
let currentUser = null;
let reauthPromise = null;
let allCourses = [];
let allStudents = [];
let allEnrollments = [];
let currentCourseLayout = 'grid';
let pendingDeleteAction = null;
let currentAttendanceDraft = {}; // studentId -> status

// Initialize Modals
let modals = {};

document.addEventListener('DOMContentLoaded', async () => {
    // Instantiate Bootstrap modals
    ['add-course', 'edit-course', 'add-student', 'edit-student', 'add-enrollment', 'bulk-enroll', 'add-session', 'add-assessment', 'transcript', 'confirm-delete'].forEach(name => {
        const el = document.getElementById(`modal-${name}`);
        if (el) modals[name] = new bootstrap.Modal(el);
    });

    // Login form handler
    const loginForm = document.getElementById('form-login');
    if (loginForm) {
        loginForm.addEventListener('submit', handleLogin);
    }

    // Delete confirmation button
    const btnConfirmDelete = document.getElementById('btn-confirm-delete');
    if (btnConfirmDelete) {
        btnConfirmDelete.addEventListener('click', () => {
            if (pendingDeleteAction) {
                pendingDeleteAction();
                pendingDeleteAction = null;
            }
            modals['confirm-delete'].hide();
        });
    }

    // Hash change routing
    window.addEventListener('hashchange', () => {
        if (!authToken || !currentUser) return;
        const hash = window.location.hash.replace('#', '') || 'dashboard';
        switchView(hash, false);
    });

    // Close mobile sidebar drawer on Escape key or desktop resize
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            closeMobileSidebar();
        }
    });

    window.addEventListener('resize', () => {
        if (window.innerWidth >= 992) {
            closeMobileSidebar();
        }
    });

    // Ensure session is authenticated without user friction
    const authenticated = await ensureAuthenticated();

    // Determine initial view from URL hash
    if (authenticated) {
        const initialView = window.location.hash.replace('#', '') || 'dashboard';
        switchView(initialView, false);
    }
});

// ==================== MOBILE NAVIGATION & UTILITIES ====================

function escapeHtml(value) {
    if (value === null || value === undefined) return '';
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function openMobileSidebar() {
    const sidebar = document.getElementById('sidebar');
    const backdrop = document.getElementById('sidebar-backdrop');
    const toggleBtn = document.getElementById('sidebar-toggle-btn');
    if (sidebar) sidebar.classList.add('sidebar-open');
    if (backdrop) backdrop.classList.add('show');
    if (toggleBtn) toggleBtn.setAttribute('aria-expanded', 'true');
    document.body.classList.add('sidebar-drawer-open');
}

function closeMobileSidebar() {
    const sidebar = document.getElementById('sidebar');
    const backdrop = document.getElementById('sidebar-backdrop');
    const toggleBtn = document.getElementById('sidebar-toggle-btn');
    if (sidebar) sidebar.classList.remove('sidebar-open');
    if (backdrop) backdrop.classList.remove('show');
    if (toggleBtn) toggleBtn.setAttribute('aria-expanded', 'false');
    document.body.classList.remove('sidebar-drawer-open');
}

function toggleMobileSidebar() {
    const sidebar = document.getElementById('sidebar');
    if (sidebar && sidebar.classList.contains('sidebar-open')) {
        closeMobileSidebar();
    } else {
        openMobileSidebar();
    }
}

// ==================== AUTH & NOTIFICATIONS ====================

function showToast(message, type = 'success') {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const toastId = 'toast-' + Date.now();
    const bgClass = type === 'success' ? 'bg-success' : type === 'danger' ? 'bg-danger' : 'bg-primary';
    const icon = type === 'success' ? 'bi-check-circle-fill' : type === 'danger' ? 'bi-exclamation-triangle-fill' : 'bi-info-circle-fill';

    const html = `
        <div id="${toastId}" class="toast align-items-center text-white ${bgClass} border-0 shadow-lg mb-2" role="alert" aria-live="assertive" aria-atomic="true">
            <div class="d-flex">
                <div class="toast-body d-flex align-items-center gap-2">
                    <i class="bi ${icon} fs-5"></i>
                    <div>${message}</div>
                </div>
                <button type="button" class="btn-close btn-close-white me-2 m-auto" data-bs-dismiss="toast"></button>
            </div>
        </div>
    `;
    container.insertAdjacentHTML('beforeend', html);
    const toastEl = document.getElementById(toastId);
    const bsToast = new bootstrap.Toast(toastEl, { delay: 3500 });
    bsToast.show();
    toastEl.addEventListener('hidden.bs.toast', () => toastEl.remove());
}

async function fetchCurrentUser(token) {
    const res = await fetch(`${API_BASE}/users/me`, {
        headers: { 'Authorization': `Bearer ${token}` }
    });
    if (!res.ok) return null;
    return await res.json().catch(() => null);
}

async function quickLogin(email = 'admin@gtek.edu', password = 'admin123', notify = true, showError = false) {
    const formData = new URLSearchParams();
    formData.append('username', email);
    formData.append('password', password);

    try {
        const res = await fetch(`${API_BASE}/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: formData
        });

        const data = await res.json().catch(() => null);
        if (!res.ok) {
            throw new Error((data && (data.detail || data.message)) || 'Invalid email or password');
        }

        const user = await fetchCurrentUser(data.access_token);
        if (!user) {
            throw new Error('Could not load user profile');
        }

        authToken = data.access_token;
        currentUser = user;
        localStorage.setItem('gtek_token', authToken);
        localStorage.setItem('token', authToken);
        localStorage.removeItem('gtek_logged_out');

        updateUserUI();

        document.getElementById('view-login').style.display = 'none';
        document.getElementById('app-wrapper').style.display = 'block';

        if (notify) showToast(`Signed in as ${email}`, 'success');
        return true;
    } catch (err) {
        console.warn('Login failed:', err);
        if (showError) showToast(err.message || 'Login failed', 'danger');
        return false;
    }
}

async function ensureAuthenticated() {
    if (authToken) {
        try {
            const user = await fetchCurrentUser(authToken);
            if (user) {
                currentUser = user;
                updateUserUI();
                document.getElementById('view-login').style.display = 'none';
                document.getElementById('app-wrapper').style.display = 'block';
                return true;
            }
        } catch (e) {
            console.warn('Token validation error:', e);
        }
        localStorage.removeItem('gtek_token');
        localStorage.removeItem('token');
        authToken = null;
        currentUser = null;
    }

    if (localStorage.getItem('gtek_logged_out')) {
        showLoginView();
        return false;
    }

    // Seamless auto-login as default Admin for local development/testing
    const success = await quickLogin('admin@gtek.edu', 'admin123', false, false);
    if (!success) {
        showLoginView();
        return false;
    }
    return true;
}

function updateUserUI() {
    if (!currentUser) return;
    const emailEl = document.getElementById('user-display-email');
    const roleEl = document.getElementById('user-display-role');
    const avatarEl = document.getElementById('user-avatar');
    if (emailEl) emailEl.innerText = currentUser.email;
    if (roleEl) roleEl.innerText = currentUser.role.toUpperCase();
    if (avatarEl) avatarEl.innerText = currentUser.email.charAt(0).toUpperCase();
}

async function attemptAutoReauth() {
    if (localStorage.getItem('gtek_logged_out')) return false;
    if (currentUser && currentUser.email !== 'admin@gtek.edu') return false;
    if (!reauthPromise) {
        reauthPromise = quickLogin('admin@gtek.edu', 'admin123', false, false)
            .finally(() => { reauthPromise = null; });
    }
    return await reauthPromise;
}

async function apiRequest(endpoint, method = 'GET', body = null, isFormData = false) {
    const headers = {};
    if (authToken) headers['Authorization'] = `Bearer ${authToken}`;
    if (!isFormData && body) headers['Content-Type'] = 'application/json';

    const options = { method, headers };
    if (body) {
        options.body = isFormData ? body : JSON.stringify(body);
    }

    try {
        let response = await fetch(`${API_BASE}${endpoint}`, options);

        // Auto re-authenticate if token expired instead of throwing user back to login!
        if (response.status === 401 && endpoint !== '/auth/login') {
            const reauthed = await attemptAutoReauth();
            if (reauthed) {
                headers['Authorization'] = `Bearer ${authToken}`;
                response = await fetch(`${API_BASE}${endpoint}`, options);
            } else {
                const hadSession = Boolean(authToken || currentUser);
                authToken = null;
                currentUser = null;
                localStorage.removeItem('gtek_token');
                localStorage.removeItem('token');
                showLoginView();
                if (hadSession) {
                    throw new Error('Session expired. Please log in.');
                }
                throw new Error('Authentication required');
            }
        }

        const data = await response.json().catch(() => null);
        if (!response.ok) {
            throw new Error((data && (data.detail || data.message)) || `HTTP error ${response.status}`);
        }
        return data;
    } catch (err) {
        showToast(err.message, 'danger');
        throw err;
    }
}

async function handleLogin(e) {
    e.preventDefault();
    const email = document.getElementById('login-email').value;
    const password = document.getElementById('login-password').value;
    const success = await quickLogin(email, password, true, true);
    if (success) {
        switchView('dashboard');
    }
}

function showLoginView() {
    closeMobileSidebar();
    document.getElementById('app-wrapper').style.display = 'none';
    document.getElementById('view-login').style.display = 'flex';
}

function logout() {
    closeMobileSidebar();
    localStorage.removeItem('gtek_token');
    localStorage.removeItem('token');
    localStorage.setItem('gtek_logged_out', '1');
    authToken = null;
    currentUser = null;
    showToast('Signed out', 'info');
    showLoginView();
}

// ==================== VIEW SWITCHER (WITH URL HASH ROUTING) ====================

function switchView(viewName, updateHash = true) {
    closeMobileSidebar();

    if (updateHash) {
        window.location.hash = viewName;
    }

    document.querySelectorAll('.sidebar-nav .nav-link').forEach(link => {
        link.classList.remove('active');
        if (link.getAttribute('href') === `#${viewName}` || link.getAttribute('onclick')?.includes(viewName)) {
            link.classList.add('active');
        }
    });

    document.querySelectorAll('.page-view').forEach(view => view.style.display = 'none');
    const target = document.getElementById(`view-${viewName}`);
    if (target) target.style.display = 'block';

    const titles = {
        'dashboard': 'System Dashboard & Reporting',
        'courses': 'Course Catalog & Management',
        'students': 'Student Directory',
        'enrollments': 'Student Enrollments',
        'attendance': 'Class Attendance Tracker',
        'gradebook': 'Gradebook & Assessments'
    };
    const titleEl = document.getElementById('page-title');
    if (titleEl) titleEl.innerText = titles[viewName] || 'G-TEK Campus';

    // Lazy load view data
    if (viewName === 'dashboard') loadDashboard();
    if (viewName === 'courses') loadCourses();
    if (viewName === 'students') loadStudents();
    if (viewName === 'enrollments') loadEnrollments();
    if (viewName === 'attendance') loadAttendance();
    if (viewName === 'gradebook') loadGradebook();
}

// ==================== DASHBOARD VIEW ====================

async function loadDashboard() {
    try {
        const [courses, students, enrollments, attRates, gradeDist] = await Promise.all([
            apiRequest('/courses/').catch(() => []),
            apiRequest('/students/').catch(() => []),
            apiRequest('/enrollments/').catch(() => []),
            apiRequest('/reporting/attendance-rates').catch(() => []),
            apiRequest('/reporting/grade-distributions').catch(() => [])
        ]);

        allCourses = courses;
        allStudents = students;
        allEnrollments = enrollments;

        const kpiCourses = document.getElementById('kpi-courses');
        const kpiStudents = document.getElementById('kpi-students');
        const kpiEnrollments = document.getElementById('kpi-enrollments');
        if (kpiCourses) kpiCourses.innerText = courses.length;
        if (kpiStudents) kpiStudents.innerText = students.length;
        if (kpiEnrollments) kpiEnrollments.innerText = enrollments.length;

        // Render Attendance MV Table
        const attBody = document.getElementById('dash-attendance-body');
        if (attBody) {
            if (attRates.length === 0) {
                attBody.innerHTML = `<tr class="empty-row"><td colspan="4" class="text-center py-4 text-muted">No attendance metrics yet. Refresh MVs to compute.</td></tr>`;
            } else {
                attBody.innerHTML = attRates.map(r => {
                    const c = courses.find(x => x.id === r.course_id);
                    const title = c ? `${c.code} - ${c.title}` : `Course #${r.course_id}`;
                    const badgeClass = r.attendance_rate >= 75 ? 'bg-success' : r.attendance_rate >= 50 ? 'bg-warning' : 'bg-danger';
                    return `
                        <tr>
                            <td class="fw-semibold mobile-card-primary" data-label="Course">${escapeHtml(title)}</td>
                            <td data-label="Sessions">${r.total_sessions} sessions</td>
                            <td data-label="Present Total">${r.present_count} present</td>
                            <td data-label="Attendance Rate"><span class="badge ${badgeClass} rounded-pill">${r.attendance_rate.toFixed(1)}%</span></td>
                        </tr>
                    `;
                }).join('');
            }
        }

        // Render Grade MV Table
        const grdBody = document.getElementById('dash-grades-body');
        if (grdBody) {
            if (gradeDist.length === 0) {
                grdBody.innerHTML = `<tr class="empty-row"><td colspan="4" class="text-center py-4 text-muted">No grade metrics yet. Refresh MVs to compute.</td></tr>`;
            } else {
                grdBody.innerHTML = gradeDist.map(g => {
                    const c = courses.find(x => x.id === g.course_id);
                    const title = c ? `${c.code} - ${c.title}` : `Course #${g.course_id}`;
                    return `
                        <tr>
                            <td class="fw-semibold mobile-card-primary" data-label="Course">${escapeHtml(title)}</td>
                            <td class="fw-bold text-primary" data-label="Class Average">${g.average_score.toFixed(1)} / 100</td>
                            <td data-label="High Score"><span class="badge bg-success bg-opacity-10 text-success fw-bold">${g.max_score.toFixed(1)}</span></td>
                            <td data-label="Low Score"><span class="badge bg-danger bg-opacity-10 text-danger fw-bold">${g.min_score.toFixed(1)}</span></td>
                        </tr>
                    `;
                }).join('');
            }
        }
    } catch (e) {
        console.error(e);
    }
}

async function triggerRefreshMVs() {
    try {
        await apiRequest('/reporting/refresh-views', 'POST');
        showToast('Background refresh triggered! Syncing in 1.5s...', 'info');
        setTimeout(() => {
            loadDashboard();
            showToast('Materialized views refreshed successfully!', 'success');
        }, 1500);
    } catch (e) {}
}

// ==================== COURSES CRUD ====================

function setCourseLayout(layout) {
    currentCourseLayout = layout;
    const btnGrid = document.getElementById('btn-courses-grid');
    const btnTable = document.getElementById('btn-courses-table');
    if (btnGrid) btnGrid.classList.toggle('active', layout === 'grid');
    if (btnTable) btnTable.classList.toggle('active', layout === 'table');
    
    const gridContainer = document.getElementById('courses-grid-container');
    const tableContainer = document.getElementById('courses-table-container');
    if (gridContainer) gridContainer.style.display = layout === 'grid' ? 'flex' : 'none';
    if (tableContainer) tableContainer.style.display = layout === 'table' ? 'block' : 'none';
    renderCourses();
}

async function loadCourses() {
    allCourses = await apiRequest('/courses/').catch(() => []);
    allEnrollments = await apiRequest('/enrollments/').catch(() => []);
    renderCourses();
}

function renderCourses() {
    const filter = (document.getElementById('course-search-input')?.value || '').toLowerCase();
    const filtered = allCourses.filter(c => c.title.toLowerCase().includes(filter) || c.code.toLowerCase().includes(filter));

    // Render Canvas Cards Grid
    const colors = ['#2563eb', '#059669', '#d97706', '#7c3aed', '#db2777', '#0891b2'];
    const gridContainer = document.getElementById('courses-grid-container');
    if (gridContainer) {
        if (filtered.length === 0) {
            gridContainer.innerHTML = `<div class="col-12"><div class="card border-0 shadow-sm rounded-3 p-4 text-center text-muted">No courses match your search.</div></div>`;
        } else {
            gridContainer.innerHTML = filtered.map((c, idx) => {
                const enrolledCount = allEnrollments.filter(e => e.course_id === c.id).length;
                const pct = c.capacity > 0 ? Math.round((enrolledCount / c.capacity) * 100) : 0;
                const color = colors[idx % colors.length];
                return `
                    <div class="col-12 col-sm-6 col-xl-4">
                        <div class="course-card">
                            <div class="course-card-banner" style="background-color: ${color};">
                                <div class="d-flex justify-content-between align-items-center">
                                    <span class="course-code">${escapeHtml(c.code)}</span>
                                    <div class="dropdown">
                                        <button type="button" class="btn btn-sm btn-link text-white p-1" data-bs-toggle="dropdown" aria-label="Course options"><i class="bi bi-three-dots-vertical fs-5"></i></button>
                                        <ul class="dropdown-menu dropdown-menu-end shadow-sm border-0">
                                            <li><a class="dropdown-item" href="javascript:void(0)" onclick="openEditCourseModal(${c.id})"><i class="bi bi-pencil me-2"></i>Edit Course</a></li>
                                            <li><hr class="dropdown-divider"></li>
                                            <li><a class="dropdown-item text-danger" href="javascript:void(0)" onclick="confirmDeleteCourse(${c.id})"><i class="bi bi-trash me-2"></i>Delete Course</a></li>
                                        </ul>
                                    </div>
                                </div>
                                <h5 class="fw-bold mb-0 text-white text-truncate mt-3">${escapeHtml(c.title)}</h5>
                            </div>
                            <div class="course-card-body">
                                <div>
                                    <div class="d-flex justify-content-between align-items-center small text-muted mb-2">
                                        <span>Capacity: <b>${enrolledCount} / ${c.capacity}</b></span>
                                        <span>${pct}%</span>
                                    </div>
                                    <div class="progress mb-3" style="height: 6px;">
                                        <div class="progress-bar" style="width: ${Math.min(pct, 100)}%; background-color: ${color};"></div>
                                    </div>
                                    <div class="d-flex flex-wrap gap-1">
                                        ${c.metadata_obj && c.metadata_obj.lab_required ? '<span class="badge bg-info bg-opacity-10 text-info">🔬 Lab Required</span>' : ''}
                                        <span class="badge bg-light text-dark border">Teacher #${c.teacher_id}</span>
                                    </div>
                                </div>
                                <div class="d-flex justify-content-end gap-2 mt-4 pt-2 border-top">
                                    <button type="button" class="btn btn-outline-secondary btn-sm" onclick="openEditCourseModal(${c.id})"><i class="bi bi-pencil me-1"></i>Edit</button>
                                    <button type="button" class="btn btn-outline-danger btn-sm" onclick="confirmDeleteCourse(${c.id})" aria-label="Delete course"><i class="bi bi-trash"></i></button>
                                </div>
                            </div>
                        </div>
                    </div>
                `;
            }).join('');
        }
    }

    // Render Table View
    const tableBody = document.getElementById('courses-table-body');
    if (tableBody) {
        if (filtered.length === 0) {
            tableBody.innerHTML = `<tr class="empty-row"><td colspan="6" class="text-center py-4 text-muted">No courses match your search.</td></tr>`;
        } else {
            tableBody.innerHTML = filtered.map(c => `
                <tr>
                    <td class="fw-bold" data-label="Code">${escapeHtml(c.code)}</td>
                    <td class="fw-semibold mobile-card-primary" data-label="Course Title">${escapeHtml(c.title)}</td>
                    <td data-label="Teacher ID">Teacher #${c.teacher_id}</td>
                    <td data-label="Capacity"><span class="badge bg-secondary">${c.capacity} seats</span></td>
                    <td data-label="Metadata"><code class="small code-wrap">${escapeHtml(JSON.stringify(c.metadata_obj || {}))}</code></td>
                    <td class="text-end mobile-card-actions" data-label="Actions">
                        <button type="button" class="btn btn-sm btn-outline-primary me-md-1" onclick="openEditCourseModal(${c.id})"><i class="bi bi-pencil me-1 d-md-none"></i><i class="bi bi-pencil d-none d-md-inline"></i><span class="d-md-none">Edit</span></button>
                        <button type="button" class="btn btn-sm btn-outline-danger" onclick="confirmDeleteCourse(${c.id})" aria-label="Delete course"><i class="bi bi-trash me-1 d-md-none"></i><i class="bi bi-trash d-none d-md-inline"></i><span class="d-md-none">Delete</span></button>
                    </td>
                </tr>
            `).join('');
        }
    }
}

function filterCourses() {
    renderCourses();
}

function openAddCourseModal() {
    document.getElementById('form-add-course').reset();
    modals['add-course'].show();
}

async function submitAddCourse(e) {
    e.preventDefault();
    const title = document.getElementById('add-course-title').value;
    const code = document.getElementById('add-course-code').value;
    const capacity = parseInt(document.getElementById('add-course-capacity').value);
    const notes = document.getElementById('add-course-notes').value;

    const metadata_obj = notes ? { syllabus_note: notes, lab_required: notes.toLowerCase().includes('lab') } : {};

    try {
        await apiRequest('/courses/', 'POST', { title, code, capacity, metadata_obj });
        showToast(`Course "${title}" created!`, 'success');
        modals['add-course'].hide();
        loadCourses();
    } catch (e) {}
}

function openEditCourseModal(id) {
    const course = allCourses.find(c => c.id === id);
    if (!course) return;
    document.getElementById('edit-course-id').value = course.id;
    document.getElementById('edit-course-title').value = course.title;
    document.getElementById('edit-course-code').value = course.code;
    document.getElementById('edit-course-capacity').value = course.capacity;
    modals['edit-course'].show();
}

async function submitEditCourse(e) {
    e.preventDefault();
    const id = document.getElementById('edit-course-id').value;
    const title = document.getElementById('edit-course-title').value;
    const code = document.getElementById('edit-course-code').value;
    const capacity = parseInt(document.getElementById('edit-course-capacity').value);

    try {
        await apiRequest(`/courses/${id}`, 'PUT', { title, code, capacity });
        showToast('Course updated successfully!', 'success');
        modals['edit-course'].hide();
        loadCourses();
    } catch (e) {}
}

function confirmDeleteCourse(id, title) {
    const course = allCourses.find(c => c.id === id);
    const courseTitle = title || (course ? course.title : `Course #${id}`);
    document.getElementById('confirm-delete-msg').innerText = `Are you sure you want to permanently delete course "${courseTitle}"? This will drop all related enrollments and sessions!`;
    pendingDeleteAction = async () => {
        try {
            await apiRequest(`/courses/${id}`, 'DELETE');
            showToast(`Course "${courseTitle}" deleted.`, 'success');
            loadCourses();
        } catch (e) {}
    };
    modals['confirm-delete'].show();
}

// ==================== STUDENTS CRUD ====================

async function loadStudents() {
    allStudents = await apiRequest('/students/').catch(() => []);
    renderStudents();
}

function renderStudents() {
    const filter = (document.getElementById('student-search-input')?.value || '').toLowerCase();
    const filtered = allStudents.filter(s => 
        s.first_name.toLowerCase().includes(filter) ||
        s.last_name.toLowerCase().includes(filter) ||
        s.student_id_number.toLowerCase().includes(filter)
    );

    const tbody = document.getElementById('students-table-body');
    if (!tbody) return;
    if (filtered.length === 0) {
        tbody.innerHTML = `<tr class="empty-row"><td colspan="5" class="text-center py-4 text-muted">No students match your search.</td></tr>`;
        return;
    }
    tbody.innerHTML = filtered.map(s => {
        const email = s.user ? s.user.email : 'N/A';
        const role = s.user ? s.user.role : 'student';
        const fullName = `${s.first_name} ${s.last_name}`;
        return `
            <tr>
                <td class="mobile-card-primary" data-label="Student">
                    <div class="d-flex align-items-center gap-2 min-w-0">
                        <div class="rounded-circle bg-secondary bg-opacity-10 text-secondary fw-bold d-flex align-items-center justify-content-center flex-shrink-0" style="width: 32px; height: 32px; font-size: 0.85rem;">
                            ${escapeHtml(s.first_name.charAt(0))}${escapeHtml(s.last_name.charAt(0))}
                        </div>
                        <div class="fw-semibold text-truncate">${escapeHtml(fullName)}</div>
                    </div>
                </td>
                <td data-label="Student Number"><span class="badge bg-light text-dark border font-monospace">${escapeHtml(s.student_id_number)}</span></td>
                <td data-label="Account Email"><span class="text-muted small code-wrap">${escapeHtml(email)}</span></td>
                <td data-label="Role"><span class="badge bg-primary bg-opacity-10 text-primary">${escapeHtml(role)}</span></td>
                <td class="text-end mobile-card-actions" data-label="Actions">
                    <button type="button" class="btn btn-sm btn-outline-info me-md-1" onclick="viewStudentTranscript(${s.id})" title="Official Transcript"><i class="bi bi-file-earmark-text me-1"></i>Transcript</button>
                    <button type="button" class="btn btn-sm btn-outline-primary me-md-1" onclick="openEditStudentModal(${s.id})" aria-label="Edit student"><i class="bi bi-pencil"></i><span class="d-md-none ms-1">Edit</span></button>
                    <button type="button" class="btn btn-sm btn-outline-danger" onclick="confirmDeleteStudent(${s.id})" aria-label="Delete student"><i class="bi bi-trash"></i><span class="d-md-none ms-1">Delete</span></button>
                </td>
            </tr>
        `;
    }).join('');
}

function filterStudents() {
    renderStudents();
}

function openAddStudentModal() {
    document.getElementById('form-add-student').reset();
    modals['add-student'].show();
}

async function submitAddStudent(e) {
    e.preventDefault();
    const first_name = document.getElementById('add-student-fname').value;
    const last_name = document.getElementById('add-student-lname').value;
    const student_id_number = document.getElementById('add-student-idnum').value;
    const email = document.getElementById('add-student-email').value || undefined;
    const password = document.getElementById('add-student-pass').value || undefined;

    try {
        await apiRequest('/students/', 'POST', { first_name, last_name, student_id_number, email, password });
        showToast(`Student ${first_name} ${last_name} registered!`, 'success');
        modals['add-student'].hide();
        loadStudents();
    } catch (e) {}
}

function openEditStudentModal(id) {
    const student = allStudents.find(s => s.id === id);
    if (!student) return;
    document.getElementById('edit-student-id').value = student.id;
    document.getElementById('edit-student-fname').value = student.first_name;
    document.getElementById('edit-student-lname').value = student.last_name;
    document.getElementById('edit-student-idnum').value = student.student_id_number;
    modals['edit-student'].show();
}

async function submitEditStudent(e) {
    e.preventDefault();
    const id = document.getElementById('edit-student-id').value;
    const first_name = document.getElementById('edit-student-fname').value;
    const last_name = document.getElementById('edit-student-lname').value;
    const student_id_number = document.getElementById('edit-student-idnum').value;

    try {
        await apiRequest(`/students/${id}`, 'PUT', { first_name, last_name, student_id_number });
        showToast('Student information updated!', 'success');
        modals['edit-student'].hide();
        loadStudents();
    } catch (e) {}
}

function confirmDeleteStudent(id, name) {
    const student = allStudents.find(s => s.id === id);
    const studentName = name || (student ? `${student.first_name} ${student.last_name}` : `Student #${id}`);
    document.getElementById('confirm-delete-msg').innerText = `Are you sure you want to permanently delete student ${studentName}? This will remove all grades and attendance records!`;
    pendingDeleteAction = async () => {
        try {
            await apiRequest(`/students/${id}`, 'DELETE');
            showToast(`Student ${studentName} deleted.`, 'success');
            loadStudents();
        } catch (e) {}
    };
    modals['confirm-delete'].show();
}

async function viewStudentTranscript(studentId) {
    const modalBody = document.getElementById('transcript-modal-body');
    modalBody.innerHTML = '<div class="text-center py-4"><div class="spinner-border text-primary" role="status"></div></div>';
    modals['transcript'].show();

    try {
        const student = allStudents.find(s => s.id === studentId);
        const data = await apiRequest(`/gradebook/transcript/${studentId}`);
        const courses = await apiRequest('/courses/');

        const gpaColor = data.gpa >= 3.5 ? 'text-success' : data.gpa >= 2.5 ? 'text-primary' : 'text-danger';

        let html = `
            <div class="text-center mb-4 pb-3 border-bottom">
                <h4 class="fw-bold mb-1">${student ? `${escapeHtml(student.first_name)} ${escapeHtml(student.last_name)}` : `Student #${studentId}`}</h4>
                <div class="text-muted small mb-3">Student ID: <code>${student ? escapeHtml(student.student_id_number) : studentId}</code></div>
                <div class="display-3 fw-bold ${gpaColor}">${data.gpa.toFixed(2)}</div>
                <span class="badge bg-light text-secondary border text-uppercase">Cumulative GPA</span>
            </div>
            <h6 class="fw-bold mb-3">Enrolled Course Grades</h6>
            <div class="list-group list-group-flush border rounded-3">
        `;

        if (!data.courses || data.courses.length === 0) {
            html += `<div class="p-3 text-center text-muted small">No completed courses or grades found.</div>`;
        } else {
            data.courses.forEach(c => {
                const courseObj = courses.find(x => x.id === c.course_id);
                const title = courseObj ? `${courseObj.code} - ${courseObj.title}` : `Course #${c.course_id}`;
                const gradeBadge = c.letter_grade === 'A' ? 'bg-success' : c.letter_grade === 'B' ? 'bg-primary' : c.letter_grade === 'C' ? 'bg-warning' : 'bg-danger';
                html += `
                    <div class="list-group-item d-flex justify-content-between align-items-center gap-3 py-3">
                        <div class="min-w-0">
                            <div class="fw-semibold text-break">${escapeHtml(title)}</div>
                            <small class="text-muted">Weighted Final: ${c.final_score.toFixed(1)}%</small>
                        </div>
                        <span class="badge ${gradeBadge} fs-6 px-3 py-2 flex-shrink-0">${escapeHtml(c.letter_grade)}</span>
                    </div>
                `;
            });
        }
        html += `</div>`;
        modalBody.innerHTML = html;
    } catch (e) {
        modalBody.innerHTML = `<div class="alert alert-danger">Failed to load transcript data.</div>`;
    }
}

// ==================== ENROLLMENTS CRUD ====================

async function loadEnrollments() {
    const courseId = document.getElementById('enrollment-filter-course')?.value || null;
    const endpoint = courseId ? `/enrollments/?course_id=${courseId}` : '/enrollments/';
    allEnrollments = await apiRequest(endpoint).catch(() => []);

    // Populate course filter dropdown if empty
    const filterSelect = document.getElementById('enrollment-filter-course');
    if (filterSelect && filterSelect.options.length <= 1) {
        allCourses = await apiRequest('/courses/').catch(() => []);
        allCourses.forEach(c => {
            const opt = document.createElement('option');
            opt.value = c.id;
            opt.innerText = `${c.code} - ${c.title}`;
            filterSelect.appendChild(opt);
        });
    }

    const tbody = document.getElementById('enrollments-table-body');
    if (!tbody) return;
    if (allEnrollments.length === 0) {
        tbody.innerHTML = `<tr class="empty-row"><td colspan="6" class="text-center py-4 text-muted">No enrollments found.</td></tr>`;
        return;
    }
    tbody.innerHTML = allEnrollments.map(e => `
        <tr>
            <td class="text-muted" data-label="Enrollment ID">#${e.id}</td>
            <td class="fw-semibold mobile-card-primary" data-label="Student Name">${escapeHtml(e.student_name || `Student #${e.student_id}`)}</td>
            <td data-label="Course">
                <div class="text-break">
                    <span class="badge bg-primary bg-opacity-10 text-primary me-1">${escapeHtml(e.course_code || 'CODE')}</span>${escapeHtml(e.course_title || `Course #${e.course_id}`)}
                </div>
            </td>
            <td class="small text-muted" data-label="Enrollment Date">${new Date(e.enrolled_at).toLocaleDateString()}</td>
            <td data-label="Status"><span class="badge bg-success rounded-pill">${escapeHtml(e.status)}</span></td>
            <td class="text-end mobile-card-actions" data-label="Actions">
                <button type="button" class="btn btn-sm btn-outline-danger" onclick="confirmDeleteEnrollment(${e.id})" title="Drop Course"><i class="bi bi-x-circle me-1"></i>Drop</button>
            </td>
        </tr>
    `).join('');
}

async function openAddEnrollmentModal() {
    allStudents = await apiRequest('/students/').catch(() => []);
    allCourses = await apiRequest('/courses/').catch(() => []);

    const stuSelect = document.getElementById('enroll-student-select');
    stuSelect.innerHTML = allStudents.map(s => `<option value="${s.id}">${escapeHtml(s.first_name)} ${escapeHtml(s.last_name)} (${escapeHtml(s.student_id_number)})</option>`).join('');

    const crsSelect = document.getElementById('enroll-course-select');
    crsSelect.innerHTML = allCourses.map(c => `<option value="${c.id}">${escapeHtml(c.code)} - ${escapeHtml(c.title)} (Cap: ${c.capacity})</option>`).join('');

    modals['add-enrollment'].show();
}

async function submitAddEnrollment(e) {
    e.preventDefault();
    const student_id = parseInt(document.getElementById('enroll-student-select').value);
    const course_id = parseInt(document.getElementById('enroll-course-select').value);

    try {
        await apiRequest('/enrollments/', 'POST', { student_id, course_id, status: 'Active' });
        showToast('Student enrolled successfully!', 'success');
        modals['add-enrollment'].hide();
        loadEnrollments();
    } catch (e) {}
}

function confirmDeleteEnrollment(id) {
    document.getElementById('confirm-delete-msg').innerText = `Drop student from this enrollment (#${id})?`;
    pendingDeleteAction = async () => {
        try {
            await apiRequest(`/enrollments/${id}`, 'DELETE');
            showToast('Enrollment dropped.', 'success');
            loadEnrollments();
        } catch (e) {}
    };
    modals['confirm-delete'].show();
}

function openBulkEnrollModal() {
    modals['bulk-enroll'].show();
}

async function submitBulkEnrollment(e) {
    e.preventDefault();
    const fileInput = document.getElementById('bulk-csv-file');
    if (!fileInput.files[0]) return;

    const formData = new FormData();
    formData.append('file', fileInput.files[0]);

    try {
        const res = await apiRequest('/enrollments/bulk-import', 'POST', formData, true);
        showToast(`Imported ${res.success_count} enrollments!`, 'success');
        modals['bulk-enroll'].hide();
        loadEnrollments();
    } catch (e) {}
}

// ==================== ATTENDANCE ====================

async function loadAttendance() {
    allCourses = await apiRequest('/courses/').catch(() => []);
    const select = document.getElementById('att-select-course');
    if (select) {
        select.innerHTML = `<option value="">-- Choose Course --</option>` + allCourses.map(c => `<option value="${c.id}">${escapeHtml(c.code)} - ${escapeHtml(c.title)}</option>`).join('');
    }
    const sessionSelect = document.getElementById('att-select-session');
    if (sessionSelect) sessionSelect.innerHTML = `<option value="">-- Choose Session --</option>`;
    const rosterBody = document.getElementById('att-roster-body');
    if (rosterBody) rosterBody.innerHTML = `<tr class="empty-row"><td colspan="4" class="text-center py-5 text-muted">Select a course and session to begin marking attendance.</td></tr>`;
    const btnSave = document.getElementById('btn-save-attendance');
    if (btnSave) btnSave.disabled = true;
}

async function onAttendanceCourseChange() {
    const courseId = document.getElementById('att-select-course').value;
    const sessionSelect = document.getElementById('att-select-session');
    const rosterBody = document.getElementById('att-roster-body');
    const btnSave = document.getElementById('btn-save-attendance');

    if (!courseId) {
        if (sessionSelect) sessionSelect.innerHTML = `<option value="">-- Choose Session --</option>`;
        if (rosterBody) rosterBody.innerHTML = `<tr class="empty-row"><td colspan="4" class="text-center py-5 text-muted">Select a course and session to begin marking attendance.</td></tr>`;
        if (btnSave) btnSave.disabled = true;
        return;
    }

    const sessions = await apiRequest(`/sessions/?course_id=${courseId}`).catch(() => []);
    if (sessionSelect) {
        if (sessions.length === 0) {
            sessionSelect.innerHTML = `<option value="">No sessions scheduled</option>`;
        } else {
            sessionSelect.innerHTML = `<option value="">-- Choose Session --</option>` + sessions.map(s => `
                <option value="${s.id}">Session #${s.id} (${new Date(s.start_time).toLocaleDateString()} @ ${escapeHtml(s.location || 'Campus')})</option>
            `).join('');
        }
    }
    if (rosterBody) rosterBody.innerHTML = `<tr class="empty-row"><td colspan="4" class="text-center py-5 text-muted">Select a session above to mark attendance.</td></tr>`;
    if (btnSave) btnSave.disabled = true;
}

async function onAttendanceSessionChange() {
    const sessionId = document.getElementById('att-select-session').value;
    const courseId = document.getElementById('att-select-course').value;
    const tbody = document.getElementById('att-roster-body');
    const btnSave = document.getElementById('btn-save-attendance');

    if (!sessionId || !courseId) {
        if (tbody) tbody.innerHTML = `<tr class="empty-row"><td colspan="4" class="text-center py-5 text-muted">Select a course and session to begin marking attendance.</td></tr>`;
        if (btnSave) btnSave.disabled = true;
        return;
    }

    // Load enrolled students & existing attendance
    const [enrollments, existingAttendance] = await Promise.all([
        apiRequest(`/enrollments/?course_id=${courseId}`).catch(() => []),
        apiRequest(`/attendance/session/${sessionId}`).catch(() => [])
    ]);

    currentAttendanceDraft = {};
    existingAttendance.forEach(a => currentAttendanceDraft[a.student_id] = a.status);

    if (enrollments.length === 0) {
        tbody.innerHTML = `<tr class="empty-row"><td colspan="4" class="text-center py-4 text-muted">No students currently enrolled in this course.</td></tr>`;
        if (btnSave) btnSave.disabled = true;
        return;
    }

    tbody.innerHTML = enrollments.map(e => {
        const curStatus = currentAttendanceDraft[e.student_id] || 'Present';
        currentAttendanceDraft[e.student_id] = curStatus;

        return `
            <tr id="att-row-${e.student_id}">
                <td data-label="Student ID"><span class="badge bg-light text-dark border">#${e.student_id}</span></td>
                <td class="fw-semibold mobile-card-primary" data-label="Student Name">${escapeHtml(e.student_name)}</td>
                <td data-label="Current Status"><span class="badge status-badge-${e.student_id} ${curStatus === 'Present' ? 'bg-success' : curStatus === 'Late' ? 'bg-warning' : 'bg-danger'}">${curStatus}</span></td>
                <td class="text-center mobile-card-stack" data-label="Mark Status">
                    <div class="btn-group att-btn-group" role="group">
                        <button type="button" class="btn btn-sm ${curStatus === 'Present' ? 'btn-success' : 'btn-outline-success'}" onclick="setAttendanceStatus(${e.student_id}, 'Present')">Present</button>
                        <button type="button" class="btn btn-sm ${curStatus === 'Late' ? 'btn-warning' : 'btn-outline-warning'}" onclick="setAttendanceStatus(${e.student_id}, 'Late')">Late</button>
                        <button type="button" class="btn btn-sm ${curStatus === 'Absent' ? 'btn-danger' : 'btn-outline-danger'}" onclick="setAttendanceStatus(${e.student_id}, 'Absent')">Absent</button>
                    </div>
                </td>
            </tr>
        `;
    }).join('');

    if (btnSave) btnSave.disabled = false;
}

function setAttendanceStatus(studentId, status) {
    currentAttendanceDraft[studentId] = status;
    const badge = document.querySelector(`.status-badge-${studentId}`);
    if (badge) {
        badge.className = `badge status-badge-${studentId} ${status === 'Present' ? 'bg-success' : status === 'Late' ? 'bg-warning' : 'bg-danger'}`;
        badge.innerText = status;
    }
    const row = document.getElementById(`att-row-${studentId}`);
    if (row) {
        row.querySelectorAll('.att-btn-group .btn').forEach(btn => {
            btn.className = `btn btn-sm btn-outline-${btn.innerText === 'Present' ? 'success' : btn.innerText === 'Late' ? 'warning' : 'danger'}`;
            if (btn.innerText === status) {
                btn.className = `btn btn-sm btn-${status === 'Present' ? 'success' : status === 'Late' ? 'warning' : 'danger'}`;
            }
        });
    }
}

async function saveBulkAttendance() {
    const sessionId = parseInt(document.getElementById('att-select-session').value);
    if (!sessionId) return;

    const records = Object.keys(currentAttendanceDraft).map(sid => ({
        student_id: parseInt(sid),
        status: currentAttendanceDraft[sid]
    }));

    try {
        await apiRequest('/attendance/bulk', 'POST', { session_id: sessionId, records });
        showToast(`Attendance recorded for ${records.length} students!`, 'success');
    } catch (e) {}
}

async function openAddSessionModal() {
    allCourses = await apiRequest('/courses/').catch(() => []);
    const crsSelect = document.getElementById('session-course-select');
    crsSelect.innerHTML = allCourses.map(c => `<option value="${c.id}">${escapeHtml(c.code)} - ${escapeHtml(c.title)}</option>`).join('');

    // Pre-fill current datetime
    const now = new Date();
    now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
    document.getElementById('session-start-time').value = now.toISOString().slice(0, 16);
    now.setHours(now.getHours() + 2);
    document.getElementById('session-end-time').value = now.toISOString().slice(0, 16);

    modals['add-session'].show();
}

async function submitAddSession(e) {
    e.preventDefault();
    const course_id = parseInt(document.getElementById('session-course-select').value);
    const start_time = new Date(document.getElementById('session-start-time').value).toISOString();
    const end_time = new Date(document.getElementById('session-end-time').value).toISOString();
    const location = document.getElementById('session-location').value;

    try {
        await apiRequest('/sessions/', 'POST', { course_id, start_time, end_time, location });
        showToast('Class session scheduled!', 'success');
        modals['add-session'].hide();
        document.getElementById('att-select-course').value = course_id;
        onAttendanceCourseChange();
    } catch (e) {}
}

// ==================== GRADEBOOK & ASSESSMENTS ====================

async function loadGradebook() {
    allCourses = await apiRequest('/courses/').catch(() => []);
    const select = document.getElementById('gb-select-course');
    if (select) {
        select.innerHTML = `<option value="">-- Choose Course --</option>` + allCourses.map(c => `<option value="${c.id}">${escapeHtml(c.code)} - ${escapeHtml(c.title)}</option>`).join('');
    }
}

async function loadGradebookCourse() {
    const courseId = document.getElementById('gb-select-course').value;
    const assessBody = document.getElementById('gb-assessments-body');
    const gradesBody = document.getElementById('gb-grades-entry-body');

    if (!courseId) {
        if (assessBody) assessBody.innerHTML = `<tr class="empty-row"><td colspan="4" class="text-center py-4 text-muted">Select a course above to view assessments.</td></tr>`;
        if (gradesBody) gradesBody.innerHTML = `<tr class="empty-row"><td colspan="5" class="text-center py-5 text-muted">Select a course to enter or edit grades.</td></tr>`;
        return;
    }

    const [assessments, enrollments] = await Promise.all([
        apiRequest(`/gradebook/assessments?course_id=${courseId}`).catch(() => []),
        apiRequest(`/enrollments/?course_id=${courseId}`).catch(() => [])
    ]);

    // Render Assessments List
    if (assessBody) {
        if (assessments.length === 0) {
            assessBody.innerHTML = `<tr class="empty-row"><td colspan="4" class="text-center py-4 text-muted">No assessments defined for this course yet. Click "New Assessment" above.</td></tr>`;
        } else {
            assessBody.innerHTML = assessments.map(a => `
                <tr>
                    <td class="fw-bold mobile-card-primary" data-label="Assessment">${escapeHtml(a.title)}</td>
                    <td data-label="Max Score"><span class="badge bg-secondary">${a.max_score} pts</span></td>
                    <td data-label="Weight"><span class="badge bg-light text-dark border">${a.weight}x</span></td>
                    <td class="text-end mobile-card-actions" data-label="Actions">
                        <button type="button" class="btn btn-sm btn-outline-danger" onclick="confirmDeleteAssessment(${a.id})" title="Delete Assessment" aria-label="Delete assessment"><i class="bi bi-trash"></i><span class="d-md-none ms-1">Delete</span></button>
                    </td>
                </tr>
            `).join('');
        }
    }

    // Render Grade Entry Table
    if (gradesBody) {
        if (enrollments.length === 0 || assessments.length === 0) {
            gradesBody.innerHTML = `<tr class="empty-row"><td colspan="5" class="text-center py-4 text-muted">Both enrolled students and assessments are needed to enter grades.</td></tr>`;
            return;
        }

        const activeAssessment = assessments[0];
        const grades = await apiRequest(`/gradebook/grades?assessment_id=${activeAssessment.id}`).catch(() => []);

        gradesBody.innerHTML = enrollments.map(e => {
            const gradeObj = grades.find(g => g.student_id === e.student_id);
            const scoreVal = gradeObj ? gradeObj.score : '';
            const feedbackVal = gradeObj ? (gradeObj.feedback || '') : '';

            return `
                <tr>
                    <td class="fw-semibold mobile-card-primary" data-label="Student">${escapeHtml(e.student_name)}</td>
                    <td data-label="Assessment"><span class="badge bg-primary bg-opacity-10 text-primary">${escapeHtml(activeAssessment.title)}</span></td>
                    <td class="mobile-card-stack" data-label="Score">
                        <div class="input-group input-group-sm">
                            <input type="number" step="0.5" inputmode="decimal" class="form-control fw-bold" id="score-input-${e.student_id}" value="${escapeHtml(scoreVal)}" max="${activeAssessment.max_score}">
                            <span class="input-group-text">/${activeAssessment.max_score}</span>
                        </div>
                    </td>
                    <td class="mobile-card-stack" data-label="Feedback">
                        <input type="text" class="form-control form-control-sm" id="feedback-input-${e.student_id}" value="${escapeHtml(feedbackVal)}" placeholder="Feedback...">
                    </td>
                    <td class="text-end mobile-card-actions" data-label="Action">
                        <button type="button" class="btn btn-sm btn-primary btn-full-mobile" onclick="saveStudentGrade(${activeAssessment.id}, ${e.student_id})"><i class="bi bi-save me-1"></i> Save</button>
                    </td>
                </tr>
            `;
        }).join('');
    }
}

function openAddAssessmentModal() {
    const courseId = document.getElementById('gb-select-course').value;
    if (!courseId) {
        showToast('Please select a course first!', 'warning');
        return;
    }
    document.getElementById('form-add-assessment').reset();
    modals['add-assessment'].show();
}

async function submitAddAssessment(e) {
    e.preventDefault();
    const course_id = parseInt(document.getElementById('gb-select-course').value);
    const title = document.getElementById('assess-title').value;
    const max_score = parseFloat(document.getElementById('assess-max-score').value);
    const weight = parseFloat(document.getElementById('assess-weight').value);

    try {
        await apiRequest('/gradebook/assessments', 'POST', { course_id, title, max_score, weight });
        showToast('Assessment added to gradebook!', 'success');
        modals['add-assessment'].hide();
        loadGradebookCourse();
    } catch (e) {}
}

function confirmDeleteAssessment(id) {
    document.getElementById('confirm-delete-msg').innerText = `Are you sure you want to delete this assessment (#${id})? All recorded scores for this assessment will be removed!`;
    pendingDeleteAction = async () => {
        try {
            await apiRequest(`/gradebook/assessments/${id}`, 'DELETE');
            showToast('Assessment removed.', 'success');
            loadGradebookCourse();
        } catch (e) {}
    };
    modals['confirm-delete'].show();
}

async function saveStudentGrade(assessmentId, studentId) {
    const score = parseFloat(document.getElementById(`score-input-${studentId}`).value);
    const feedback = document.getElementById(`feedback-input-${studentId}`).value;

    if (isNaN(score)) {
        showToast('Please enter a valid numeric score', 'warning');
        return;
    }

    try {
        await apiRequest('/gradebook/grades', 'POST', { assessment_id: assessmentId, student_id: studentId, score, feedback });
        showToast('Grade saved!', 'success');
    } catch (e) {}
}
