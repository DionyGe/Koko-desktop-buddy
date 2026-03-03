const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');

const DEFAULT_TASKS_PATH = path.join(require('os').homedir(), 'daily tasks.md');

class TaskManager extends EventEmitter {
  constructor(tasksPath = DEFAULT_TASKS_PATH) {
    super();
    this.tasksPath = tasksPath;
    this.tasks = [];
    this._watching = false;
    this._allCompletedEmitted = false;
  }

  // Parse daily tasks.md and extract today's tasks
  parse() {
    if (!fs.existsSync(this.tasksPath)) {
      console.warn(`Tasks file not found: ${this.tasksPath}`);
      this.tasks = [];
      return this.tasks;
    }

    const content = fs.readFileSync(this.tasksPath, 'utf-8');
    const today = this.getTodayString();
    const lines = content.split('\n');

    let inTodaySection = false;
    const tasks = [];

    for (const line of lines) {
      // Detect date header: ## 2026-02-25
      if (line.startsWith('## ')) {
        const dateMatch = line.match(/##\s+(\d{4}-\d{2}-\d{2})/);
        if (dateMatch) {
          inTodaySection = dateMatch[1] === today;
          continue;
        }
      }

      // Parse task lines within today's section
      if (inTodaySection) {
        const taskMatch = line.match(/^- \[([ xX])\] (.+)$/);
        if (taskMatch) {
          tasks.push({
            name: taskMatch[2].trim(),
            done: taskMatch[1] !== ' ',
          });
        }
      }
    }

    this.tasks = tasks;
    return tasks;
  }

  // Start watching for file changes
  startWatching() {
    if (this._watching) return;
    if (!fs.existsSync(this.tasksPath)) {
      console.warn(`[TaskManager] Tasks file not found, skipping watch: ${this.tasksPath}`);
      return;
    }
    this._watching = true;

    this._debounceTimer = null;
    this._watcher = fs.watch(this.tasksPath, () => {
      // Debounce: fs.watch fires multiple events per save
      clearTimeout(this._debounceTimer);
      this._debounceTimer = setTimeout(() => {
        const oldTasks = new Map(this.tasks.map(t => [t.name, t.done]));
        this.parse();

        for (const task of this.tasks) {
          const wasDone = oldTasks.get(task.name);
          if (task.done && !wasDone) {
            this.emit('task-completed', task, this.getProgress());
          }
        }

        if (this.tasks.length > 0 && this.tasks.every(t => t.done)) {
          if (!this._allCompletedEmitted) {
            this._allCompletedEmitted = true;
            this.emit('all-completed', this.tasks);
          }
        } else {
          this._allCompletedEmitted = false;
        }
      }, 500);
    });

    this._watcher.on('error', (err) => {
      console.error('[TaskManager] Watch error:', err.message);
    });

    console.log(`Watching tasks file: ${this.tasksPath}`);
  }

  stopWatching() {
    if (this._watching) {
      if (this._watcher) {
        this._watcher.close();
        this._watcher = null;
      }
      clearTimeout(this._debounceTimer);
      this._watching = false;
    }
  }

  getProgress() {
    const total = this.tasks.length;
    const done = this.tasks.filter(t => t.done).length;
    return { done, total, remaining: total - done };
  }

  getPendingTasks() {
    return this.tasks.filter(t => !t.done);
  }

  getCompletedTasks() {
    return this.tasks.filter(t => t.done);
  }

  getTodayString() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
}

module.exports = { TaskManager };
