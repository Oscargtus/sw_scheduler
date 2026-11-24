// Task settings: priority and staffing rules used by the generator.
import { api, store } from '../api.js';
import { esc, icon, toast, showError } from '../ui.js';
import { dot } from './common.js';

const TONES = [
  ['success', 'Green'], ['secondary', 'Purple'], ['warning', 'Orange'], ['info', 'Blue'],
  ['primary', 'Indigo'], ['danger', 'Red'], ['neutral', 'Gray'],
];
const DAILY = [0, 30, 60, 90, 120, 180, 240];

export async function render({ root, rerender }) {
  await store.load();
  const tasks = [...store.tasks].sort((a, b) => a.priority - b.priority || a.sortOrder - b.sortOrder);

  root.innerHTML = `
    <div class="ui-page-header">
      <div><h1 class="ui-page-title" tabindex="-1">Tasks</h1>
      <p class="app-secondary">How the generator staffs each task. Lower priority numbers are filled first.</p></div>
    </div>
    <form class="ui-card" id="tasks-form">
      <header class="ui-card__header"><h2 class="ui-card__title">Staffing rules</h2></header>
      <div class="ui-card__body ui-table-wrap app-clip">
        <table class="ui-table">
          <thead><tr>
            <th scope="col">Task</th><th scope="col">Color</th><th scope="col">Priority</th>
            <th scope="col">Min. people</th><th scope="col">Max. people</th><th scope="col">Required per day</th>
            <th scope="col">Auto-assign</th><th scope="col">Gets extra hours</th><th scope="col">Active</th>
          </tr></thead>
          <tbody>${tasks.map((t) => `<tr data-id="${t.id}">
            <td><div class="app-row app-row--nowrap">${dot(t.tone)}<input class="ui-input ui-input--sm app-task-name" name="name" value="${esc(t.name)}" aria-label="Task name" required maxlength="60"></div></td>
            <td><select class="ui-select ui-select--sm app-select-auto" name="tone" aria-label="${esc(t.name)} color">${TONES.map(([v, l]) => `<option value="${v}"${v === t.tone ? ' selected' : ''}>${l}</option>`).join('')}</select></td>
            <td><input class="ui-input ui-input--sm app-num" type="number" name="priority" min="1" max="99" value="${t.priority}" aria-label="${esc(t.name)} priority"></td>
            <td><input class="ui-input ui-input--sm app-num" type="number" name="minPerSlot" min="0" max="10" value="${t.minPerSlot}" aria-label="${esc(t.name)} minimum people at a time"></td>
            <td><input class="ui-input ui-input--sm app-num" type="number" name="maxPerSlot" min="1" max="10" value="${t.maxPerSlot}" aria-label="${esc(t.name)} maximum people at a time"></td>
            <td><select class="ui-select ui-select--sm app-select-auto" name="dailyMinRequired" aria-label="${esc(t.name)} hours required per day">${DAILY.map((m) => `<option value="${m}"${m === t.dailyMinRequired ? ' selected' : ''}>${m ? `${m / 60} h` : 'None'}</option>`).join('')}</select></td>
            <td><button type="button" class="ui-switch" role="switch" name="autoAssign" aria-checked="${t.autoAssign}" aria-label="${esc(t.name)} auto-assign"></button></td>
            <td><label class="ui-check"><input type="checkbox" name="isOverflow"${t.isOverflow ? ' checked' : ''}><span class="ui-sr-only">${esc(t.name)} gets extra hours</span></label></td>
            <td><button type="button" class="ui-switch" role="switch" name="active" aria-checked="${t.active}" aria-label="${esc(t.name)} active"></button></td>
          </tr>`).join('')}</tbody>
        </table>
      </div>
      <div class="ui-card__body app-stack app-stack--sm">
        <p class="app-muted"><strong>Min./Max. people</strong>: how many students at the same time. <strong>Required per day</strong>: hours needed once a day, at any time (Scanning). <strong>Auto-assign</strong> off = reference only, assign by hand (Voice mail). <strong>Gets extra hours</strong>: students below their weekly hours are added here (Welcome Center).</p>
      </div>
      <footer class="ui-card__footer">
        <button type="button" class="ui-btn ui-btn--neutral" data-act="reset">Reset</button>
        <button type="submit" class="ui-btn">Save rules</button>
      </footer>
    </form>
    <form class="ui-card" id="add-task">
      <header class="ui-card__header"><h2 class="ui-card__title">Add a task</h2></header>
      <div class="ui-card__body app-row app-row--md">
        <div class="ui-field app-grow"><label class="ui-label" for="nt-name">Name</label><input class="ui-input" id="nt-name" name="name" required maxlength="60" placeholder="e.g. Tabling"></div>
      </div>
      <footer class="ui-card__footer"><button class="ui-btn ui-btn--soft" type="submit">${icon('plus', { sm: true })}Add task</button></footer>
    </form>`;

  root.addEventListener('click', (e) => {
    const sw = e.target.closest('.ui-switch');
    if (sw) sw.setAttribute('aria-checked', String(sw.getAttribute('aria-checked') !== 'true'));
    if (e.target.closest('[data-act="reset"]')) rerender();
  });

  root.querySelector('#tasks-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const rows = [...root.querySelectorAll('tbody tr')].map((tr) => {
      const v = (n) => tr.querySelector(`[name="${n}"]`);
      return {
        id: Number(tr.dataset.id),
        name: v('name').value,
        tone: v('tone').value,
        priority: Number(v('priority').value),
        minPerSlot: Number(v('minPerSlot').value),
        maxPerSlot: Number(v('maxPerSlot').value),
        dailyMinRequired: Number(v('dailyMinRequired').value),
        autoAssign: v('autoAssign').getAttribute('aria-checked') === 'true',
        isOverflow: v('isOverflow').checked,
        active: v('active').getAttribute('aria-checked') === 'true',
      };
    });
    const bad = rows.find((r) => r.minPerSlot > r.maxPerSlot);
    if (bad) return toast(`${bad.name}: minimum people cannot be more than the maximum.`, 'danger');
    try {
      await api('/tasks', { method: 'PUT', body: { tasks: rows } });
      await store.load();
      toast('Rules saved. Regenerate a week to apply them.');
      rerender();
    } catch (err) {
      showError(err);
    }
  });

  root.querySelector('#add-task').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = e.target.querySelector('#nt-name').value.trim();
    if (!name) return;
    try {
      await api('/tasks', { method: 'POST', body: { name } });
      await store.load();
      toast(`${name} added (manual only until you turn on auto-assign)`);
      rerender();
    } catch (err) {
      showError(err);
    }
  });
}
