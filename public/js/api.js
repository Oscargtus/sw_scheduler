// Thin fetch wrapper for the Worker API.

export class ApiError extends Error {
  constructor(status, data) {
    super(data?.error || `Request failed (${status})`);
    this.status = status;
    this.data = data;
  }
}

/** Reload to re-authenticate, but never loop if sign-in keeps failing. */
function reloadOnce() {
  try {
    const last = Number(sessionStorage.getItem('auth-reload') || 0);
    if (Date.now() - last < 30000) return;
    sessionStorage.setItem('auth-reload', String(Date.now()));
  } catch {
    return;
  }
  location.reload();
}

export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    // empty or non-JSON response
  }
  if (res.status === 401) {
    // Not signed in or the sign-in expired. Locally go to the dev sign-in page;
    // in production reloading lets Cloudflare Access ask for a new code.
    if (data?.code === 'dev_login') location.assign('/api/dev/login');
    else if (data?.code === 'bad_token' || data?.code === 'no_token') reloadOnce();
  }
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}

/** Shared reference data, loaded once and refreshed after edits. */
export const store = {
  /** Signed-in user: { email, role: 'admin' | 'student' | null, studentId, signOutUrl } */
  me: null,
  settings: null,
  tasks: [],
  students: [],
  get isAdmin() {
    return this.me?.role === 'admin';
  },
  /** True if the signed-in user may open this student's profile. */
  canSee(studentId) {
    return this.isAdmin || (!!this.me?.studentId && this.me.studentId === studentId);
  },
  async load() {
    const data = await api('/bootstrap');
    Object.assign(this, { settings: data.settings, tasks: data.tasks, students: data.students });
    if (data.user) this.me = data.user;
    return this;
  },
  task(id) {
    return this.tasks.find((t) => t.id === id);
  },
  student(id) {
    return this.students.find((s) => s.id === id);
  },
  get placeholder() {
    return this.students.find((s) => s.isPlaceholder);
  },
  get activeStudents() {
    return this.students.filter((s) => s.active && !s.isPlaceholder);
  },
  get activeTasks() {
    return this.tasks.filter((t) => t.active);
  },
};
