const { TaskManager } = require('./task-manager');

const NUDGE_INTERVAL_MS = 45 * 60 * 1000;  // 45 minutes without task completion → nudge

// ─── Anya-style template pools (no LLM dependency) ───

const TEMPLATES = {
  morning_briefing: [
    (tasks) => `おはようます！今日は${tasks.length}個のタスクがあるます！${tasks.filter(t => !t.done).map(t => t.name).join('、')}ます～がんばるます！`,
    (tasks) => `ミッション開始ます！今日のリスト：${tasks.map((t, i) => `${i + 1}.${t.name}`).join(' ')}ます～全部クリアするます！`,
    (tasks) => `朝ます！${tasks.length}個任务等着你ます～${tasks.filter(t => !t.done).map(t => t.name).slice(0, 3).join('→')}，一个个来ます！`,
  ],
  task_complete: [
    (task, progress) => `「${task.name}」完了ます！${progress.done}/${progress.total}ます～いいペースます！`,
    (task, progress) => `やったます！${task.name}クリアます！あと${progress.total - progress.done}個ます～`,
    (task, progress) => `${task.name}終わったます！進捗${progress.done}/${progress.total}ます！この調子ます！`,
    (task, progress) => progress.total - progress.done <= 1
      ? `${task.name}できたます！あと${progress.total - progress.done}個…もうすぐ全部終わるます！`
      : `${task.name}おっけーます！残り${progress.total - progress.done}個，まだまだます！`,
  ],
  all_complete: [
    (tasks) => `全部終わったます！！${tasks.length}個全クリアます！すごいます！今日はよくがんばったます～`,
    (tasks) => `ぜんぶ完了ます！${tasks.map(t => t.name).join('、')}，全部やり切ったます！えらいます！`,
    (tasks) => `ミッションコンプリートます！${tasks.length}個のタスク，パーフェクトます！ゆっくり休むます～`,
  ],
  nudge: [
    (pending) => `そろそろやるます？「${pending[0].name}」がまだます～`,
    (pending) => `${pending.length}個残ってるます…「${pending[0].name}」から始めるます？`,
    (pending) => `ちょっとます！「${pending[0].name}」忘れてないます？やるます！`,
    (pending) => pending.length > 2
      ? `あと${pending.length}個もあるます…まず「${pending[0].name}」からます！`
      : `「${pending.map(t => t.name).join('」と「')}」まだます～もう一息ます！`,
  ],
  evening_wrap: [
    (done, pending) => pending.length === 0
      ? `今日もお疲れ様ます！全部できたます～ゆっくり休むます！`
      : `お疲れ様ます！${done.length}個できたます～残り${pending.length}個は明日ます！`,
    (done, pending) => pending.length === 0
      ? `パーフェクトな一日ます！${done.length}個全部クリアます！おやすみます～`
      : `${done.length > 0 ? done.slice(0, 2).join('、') + 'できたます！' : ''}明日は${pending.slice(0, 2).join('、')}からます～おやすみます！`,
    (done, pending) => pending.length === 0
      ? `すごい一日だったます！全タスク完了ます～明日もがんばるます！`
      : `今日は${done.length}個やったます。${pending.length}個残ってるけど大丈夫ます！おやすみます～`,
  ],
};

function _pickTemplate(category) {
  const pool = TEMPLATES[category];
  if (!pool || pool.length === 0) return () => 'アーニャます！';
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
