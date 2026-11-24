// Thin fetch wrapper for the Worker API.

export class ApiError extends Error {
  constructor(status, data) {
    super(data?.error || `Request failed (${status})`);
    this.status = status;
    this.data = data;
  }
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
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}

/** Shared reference data, loaded once and refreshed after edits. */
export const store = {
  settings: null,
  tasks: [],
  students: [],
  async load() {
    const data = await api('/bootstrap');
    Object.assign(this, data);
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
