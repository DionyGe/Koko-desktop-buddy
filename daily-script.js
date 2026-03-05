const { TaskManager } = require('./task-manager');

const NUDGE_INTERVAL_MS = 45 * 60 * 1000;  // 45 minutes without task completion → nudge

// ─── Character-style template pools (no LLM dependency) ───

const TEMPLATES = {
  morning_briefing: [
    (tasks) => `早上好呀！今天有${tasks.length}个任务！${tasks.filter(t => !t.done).map(t => t.name).join('、')}～加油嘛！`,
    (tasks) => `任务开始啦！今天的清单：${tasks.map((t, i) => `${i + 1}.${t.name}`).join(' ')}～全部搞定！`,
    (tasks) => `早呀！${tasks.length}个任务等着你呢～${tasks.filter(t => !t.done).map(t => t.name).slice(0, 3).join('→')}，一个个来！`,
  ],
  task_complete: [
    (task, progress) => `「${task.name}」完成啦！${progress.done}/${progress.total}～节奏不错嘛！`,
    (task, progress) => `搞定了！${task.name}过关！还剩${progress.total - progress.done}个呢～`,
    (task, progress) => `${task.name}做完啦！进度${progress.done}/${progress.total}！继续保持！`,
    (task, progress) => progress.total - progress.done <= 1
      ? `${task.name}好了！还剩${progress.total - progress.done}个...快全部搞定啦！`
      : `${task.name}没问题！还有${progress.total - progress.done}个，继续冲呀！`,
  ],
  all_complete: [
    (tasks) => `全部搞定啦！！${tasks.length}个全过关！好厉害！今天很努力呢～`,
    (tasks) => `都完成了！${tasks.map(t => t.name).join('、')}，全部做完了！真棒嘛！`,
    (tasks) => `好激动！任务全清！${tasks.length}个任务，完美！好好休息吧～`,
  ],
  nudge: [
    (pending) => `差不多该动了吧？「${pending[0].name}」还没做呢～`,
    (pending) => `还有${pending.length}个没做呀...从「${pending[0].name}」开始嘛？`,
    (pending) => `喂！「${pending[0].name}」没忘吧？快做呀！`,
    (pending) => pending.length > 2
      ? `还有${pending.length}个呢...先从「${pending[0].name}」开始！`
      : `「${pending.map(t => t.name).join('」和「')}」还没做～再加把劲嘛！`,
  ],
  evening_wrap: [
    (done, pending) => pending.length === 0
      ? `今天辛苦啦！全部搞定了～好好休息吧！`
      : `辛苦了呀！做了${done.length}个～剩下${pending.length}个明天再说！`,
    (done, pending) => pending.length === 0
      ? `完美的一天！${done.length}个全部过关！晚安呀～`
      : `${done.length > 0 ? done.slice(0, 2).join('、') + '做完啦！' : ''}明天从${pending.slice(0, 2).join('、')}开始～晚安！`,
    (done, pending) => pending.length === 0
      ? `好厉害的一天！全部任务完成～明天也加油呀！`
      : `今天做了${done.length}个呢。还有${pending.length}个没做，但没关系！晚安～`,
  ],
};

function _pickTemplate(category) {
  const pool = TEMPLATES[category];
  if (!pool || pool.length === 0) return () => '阿尼亚在这里呢！';
  return pool[Math.floor(Math.random() * pool.length)];
}

class DailyScript {
  constructor(mainWindow) {
    this.mainWindow = mainWindow;
    this.taskManager = new TaskManager();
    this.morningDone = false;
    this.eveningTimer = null;
    this.nudgeTimer = null;
    this.lastTaskCompleteTime = Date.now();
  }

  async start() {
    // Parse today's tasks
    const tasks = this.taskManager.parse();

    if (tasks.length === 0) {
      console.log('No tasks found for today.');
    } else {
      console.log(`Found ${tasks.length} tasks for today.`);
      // Send morning briefing (delayed to let startup greeting play first)
      setTimeout(() => this.sendMorningBriefing(), 8000);
    }

    // Listen for task completions — always register, even if no tasks yet
    this.taskManager.on('task-completed', (task, progress) => {
      this.onTaskCompleted(task, progress);
    });

    this.taskManager.on('all-completed', (tasks) => {
      this.onAllCompleted(tasks);
    });

    // Always start file watcher — tasks may be added later in the day
    this.taskManager.startWatching();

    // Schedule evening wrap-up at 21:00
    this.scheduleEvening();

    // Start nudge timer
    this.startNudgeTimer();
  }

  sendMorningBriefing() {
    if (this.morningDone) return;
    this.morningDone = true;

    const tasks = this.taskManager.tasks;
    console.log('Generating morning briefing...');

    const template = _pickTemplate('morning_briefing');
    const text = template(tasks);
    this.notify('mission_start', 'Morning Briefing', text);
  }

  onTaskCompleted(task, progress) {
    console.log(`Task completed: ${task.name} (${progress.done}/${progress.total})`);
    this.lastTaskCompleteTime = Date.now();

    const template = _pickTemplate('task_complete');
    const text = template(task, progress);
    this.notify('task_complete', 'Task Complete', text);

    // External hook for XP system
    if (this._onTaskCompleteHook) this._onTaskCompleteHook(task, progress);
  }

  setOnTaskCompleteHook(fn) {
    this._onTaskCompleteHook = fn;
  }

  getTaskProgress() {
    return this.taskManager.getProgress();
  }

  onAllCompleted(tasks) {
    console.log('All tasks completed!');
    this.lastTaskCompleteTime = Date.now();

    // Stop nudge timer — all done!
    this.stopNudgeTimer();

    const template = _pickTemplate('all_complete');
    const text = template(tasks);
    this.notify('all_complete', 'All Done', text);
  }

  // ─── Nudge system ───
  startNudgeTimer() {
    this.stopNudgeTimer();
    this.nudgeTimer = setInterval(() => this.checkNudge(), NUDGE_INTERVAL_MS);
  }

  stopNudgeTimer() {
    if (this.nudgeTimer) {
      clearInterval(this.nudgeTimer);
      this.nudgeTimer = null;
    }
  }

  checkNudge() {
    const pending = this.taskManager.getPendingTasks();
    if (pending.length === 0) return;  // All done, no nudge needed

    const elapsed = Date.now() - this.lastTaskCompleteTime;
    if (elapsed < NUDGE_INTERVAL_MS) return;  // Too soon

    console.log(`Nudging — ${pending.length} tasks pending, ${Math.round(elapsed / 60000)}min since last completion`);

    const template = _pickTemplate('nudge');
    const text = template(pending);
    this.notify('nudge', 'Nudge', text);
  }

  // ─── Evening wrap-up ───
  scheduleEvening() {
    this.eveningDone = false;

    const check = () => {
      if (this.eveningDone) return;
      const now = new Date();
      if (now.getHours() >= 21) {
        this.eveningDone = true;
        this.sendEveningWrap();
      }
    };

    // Check every minute
    this.eveningTimer = setInterval(check, 60000);
  }

  sendEveningWrap() {
    if (this.eveningTimer) {
      clearInterval(this.eveningTimer);
      this.eveningTimer = null;
    }

    const tasks = this.taskManager.parse(); // Re-read latest state
    console.log('Generating evening wrap-up...');

    const done = tasks.filter(t => t.done).map(t => t.name);
    const pending = tasks.filter(t => !t.done).map(t => t.name);
    const template = _pickTemplate('evening_wrap');
    const text = template(done, pending);
    this.notify('evening', 'Evening', text);
  }

  // Send notification to renderer via IPC
  notify(type, title, text) {
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.webContents.send('notify', {
        event: 'daily-script',
        type,
        title,
        text,
      });
      console.log(`[Aniya] ${type}: ${text}`);
    }
  }

  updateWindow(win) {
    this.mainWindow = win;
  }

  stop() {
    this.taskManager.stopWatching();
    this.stopNudgeTimer();
    if (this.eveningTimer) {
      clearInterval(this.eveningTimer);
    }
  }
}

module.exports = { DailyScript };
