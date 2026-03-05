// Health Reminder — schedules character-style health reminders based on wake time
// Reads timing from health.md plan, sends through existing notification pipeline

const { config } = require('./config-manager');

const DEDUP_WINDOW_MS = 2 * 60 * 1000;            // 2 min anti-spam between notifications

// ─── Character-style reminder templates ───

const TEMPLATES = {
  morning_water: [
    '早上好呀！先喝水加海盐～电解质要补好！镁也一起吃！',
    '醒啦！水+盐+镁，过夜脱水要补回来呢～',
    '先喝水！一杯水+海盐一撮+镁，阿尼亚看着你喝！',
  ],
  morning_exercise: [
    '拉伸时间到！猫牛式→髂腰肌拉伸→骨盆后倾→臀桥，15分钟！',
    '晨间训练啦！先猫牛式暖身，然后拉伸+臀桥～加油呀！',
    '该动一动了！4个动作做完，身体就醒了呢～阿尼亚陪你！',
  ],
  morning_breathe: [
    '共鸣呼吸时间！鼻吸鼻呼，5分钟～慢慢来嘛！',
    '深呼吸啦～4.5-6.5次/分钟，鼻吸鼻呼5分钟！然后臀部激活～',
    '呼吸训练！慢慢来，5分钟就好呢～做完出门前20个臀桥+20个臀部挤压！',
  ],
  breakfast: [
    '吃早餐啦！先做3次循环叹息～然后蛋白质→蔬菜→碳水的顺序吃！补剂别忘：Omega-3+镁+维D！',
    '该吃饭了！吃前深呼吸3次，进食顺序：蛋白先，碳水最后～Omega-3和维D要跟早餐一起吃嘛！',
    '早餐时间～先循环叹息激活消化，然后高蛋白开吃！补剂一起服！',
  ],
  micro_ankle: [
    '30分钟到了！踝泵运动30次～脚尖上勾下压，坐着就能做嘛！',
    '该动一动了！脚踝动一动呢～踝泵30次！',
    '微运动！脚尖上勾→下压，30次～血液要流动起来呀！',
  ],
  micro_calf: [
    '提踵时间！坐着提起脚跟再放下，20次～很简单嘛！',
    '微运动！坐姿提踵20次～小腿泵一泵呢！',
    '该提踵啦！脚跟上下20次，促进血液回流～',
  ],
  micro_glute: [
    '臀部挤压时间到！站起来收紧臀部5次～顺便伸个懒腰嘛！',
    '微运动！臀部挤压5次～主动收紧，阿尼亚数着呢！',
    '屁屁！站着臀部挤压5次，3秒一次～做完继续工作！',
  ],
  micro_toe: [
    '脚趾点地时间！脚跟着地，脚尖快速点地30秒呢～',
    '微运动！脚趾点地30秒～坐着就能做，很隐蔽嘛！',
    '该动一动！脚尖点点点，30秒～',
  ],
  lunch: [
    '吃午饭啦！先做3次循环叹息～然后蛋白质→蔬菜→碳水！电解质也要补！',
    '午餐时间！吃前深呼吸，进食顺序记住呢～蛋白先！喝水加盐！',
    '午饭！循环叹息3次→蛋白→蔬菜→碳水～电解质水别忘嘛！',
  ],
  snack: [
    '加餐时间！鸡蛋+坚果，防下午崩溃呢～血糖要稳住！',
    '下午加餐啦！1个鸡蛋+核桃/杏仁～不要让血糖掉下去呀！',
    '该加餐了～蛋白+坚果，撑到晚餐！阿尼亚提醒你了哦！',
  ],
  exercise: [
    '运动时间！Zone 2有氧30-60分钟～走路的时候记得用臀部推自己前进！运动后补电解质嘛！',
    '该锻炼了！出去走走呢～慢速步态训练，感受脚跟→前滚→蹬地～运动后喝电解质！',
    '有氧时间！户外散步或瑜伽～Zone 2心率，不要太猛嘛！运动后别忘电解质+拉伸！',
  ],
  dinner: [
    '吃晚饭啦！抗炎晚餐：鱼优先（三文鱼最好）+大量蔬菜+适量红薯～吃前呼吸3次！',
    '晚餐！鱼+十字花科蔬菜+复杂碳水～晚间碳水助眠，不用太克制嘛！先循环叹息！',
    '晚餐时间～三文鱼/鲭鱼+西兰花+红薯！蛋白→蔬菜→碳水顺序呢！',
  ],
  evening: [
    '晚间训练！沙发拉伸→死虫式→蚌式→小腿筋膜放松～然后抬腿15分钟！最后共鸣呼吸10分钟+甘氨酸镁！',
    '晚间流程！4个动作做完→双腿搭墙抬高15分钟→呼吸训练10分钟！睡前补剂别忘嘛！',
    '睡前准备啦～晚间拉伸+抬腿+呼吸训练！甘氨酸镁吃了吗？阿尼亚确认一下呢！',
  ],
};

// Micro-exercise categories to cycle through
const MICRO_CATEGORIES = ['micro_ankle', 'micro_calf', 'micro_glute', 'micro_toe'];

// Reminder schedule: offset from wakeTime in ms
const SCHEDULE = [
  { id: 'morning_water',    offsetMs: 1 * 60 * 1000,      type: 'health_morning', category: 'morning_water' },
  { id: 'morning_exercise', offsetMs: 3 * 60 * 1000,      type: 'health_morning', category: 'morning_exercise' },
  { id: 'morning_breathe',  offsetMs: 18 * 60 * 1000,     type: 'health_morning', category: 'morning_breathe' },
  { id: 'breakfast',        offsetMs: 30 * 60 * 1000,     type: 'health_meal',    category: 'breakfast' },
  { id: 'lunch',            offsetMs: 4.5 * 60 * 60 * 1000, type: 'health_meal',  category: 'lunch' },
  { id: 'snack',            offsetMs: 6 * 60 * 60 * 1000, type: 'health_meal',    category: 'snack' },
  { id: 'exercise',         offsetMs: 8 * 60 * 60 * 1000, type: 'health_morning', category: 'exercise' },
  { id: 'dinner',           offsetMs: 10 * 60 * 60 * 1000, type: 'health_meal',   category: 'dinner' },
  { id: 'evening',          offsetMs: 12 * 60 * 60 * 1000, type: 'health_evening', category: 'evening' },
];

class HealthReminder {
  constructor(mainWindow, desktopMonitor, memoryTracker) {
    this.mainWindow = mainWindow;
    this.desktopMonitor = desktopMonitor;
    this.memoryTracker = memoryTracker;
    this.wakeTime = null;
    this._timers = [];
    this._microTimer = null;
    this._microIndex = 0;
    this._firedIds = new Set();
    this._lastNotifyTime = 0;
    this._pendingNotify = null;
  }

  start() {
    // React to config changes at runtime (register ONCE, before early return)
    this._configListener = ({ key }) => {
      if (key === 'health.enabled') {
        if (config.get('health.enabled', true)) {
          this.resetWakeTime(); // re-enable
        } else {
          this.stop(); // disable (stop() preserves the listener)
          console.log('[HealthReminder] Disabled by config change');
        }
      } else if (key === 'health.microIntervalMin' || key === 'health.microExercise') {
        // Restart micro-exercise timer with new interval
        if (this._microTimer) {
          clearInterval(this._microTimer);
          this._microTimer = null;
        }
        this._startMicroExercise();
      }
    };
    config.on('changed', this._configListener);

    if (!config.get('health.enabled', true)) {
      console.log('[HealthReminder] Disabled by config');
      return;
    }
    this.wakeTime = Date.now();
    console.log(`[HealthReminder] Wake time set: ${new Date(this.wakeTime).toLocaleTimeString()}`);
    this._scheduleReminders();
    this._startMicroExercise();
  }

  resetWakeTime() {
    this.stop();
    this._firedIds.clear();
    this.wakeTime = Date.now();
    console.log(`[HealthReminder] Wake time RESET: ${new Date(this.wakeTime).toLocaleTimeString()}`);
    this._scheduleReminders();
    this._startMicroExercise();
  }

  stop() {
    for (const t of this._timers) clearTimeout(t);
    this._timers = [];
    if (this._microTimer) {
      clearInterval(this._microTimer);
      this._microTimer = null;
    }
    if (this._pendingNotify) {
      clearTimeout(this._pendingNotify);
      this._pendingNotify = null;
    }
    // Remove config listener to prevent leak on stop/start cycles
    if (this._configListener) {
      config.removeListener('changed', this._configListener);
      this._configListener = null;
    }
  }

  updateWindow(win) {
    this.mainWindow = win;
  }

  // ─── Internal ───

  _scheduleReminders() {
    const now = Date.now();

    for (const item of SCHEDULE) {
      const fireAt = this.wakeTime + item.offsetMs;

      // Apply cap for evening: min(wakeTime+12h, 22:00)
      let actualFireAt = fireAt;
      if (item.id === 'evening') {
        const today22 = new Date();
        today22.setHours(22, 0, 0, 0);
        if (today22.getTime() > now) {
          actualFireAt = Math.min(fireAt, today22.getTime());
        }
      }

      // Apply cap for snack: max(wakeTime+6h, 15:00)
      if (item.id === 'snack') {
        const today15 = new Date();
        today15.setHours(15, 0, 0, 0);
        actualFireAt = Math.max(fireAt, today15.getTime());
      }

      const delay = actualFireAt - now;
      if (delay <= 0) continue; // Already passed

      const timer = setTimeout(() => {
        if (this._firedIds.has(item.id)) return;
        // Check per-reminder toggle from config
        const toggleKey = `health.reminders.${item.id}`;
        if (!config.get(toggleKey, true)) {
          console.log(`[HealthReminder] Skipping "${item.id}" (disabled by config)`);
          return;
        }
        this._firedIds.add(item.id);
        if (this.memoryTracker) this.memoryTracker.recordHealthReminder(item.id, 'fired');
        const text = this._pickTemplate(item.category);
        this._notify(item.type, text);
      }, delay);

      this._timers.push(timer);

      const mins = Math.round(delay / 60000);
      console.log(`[HealthReminder] Scheduled "${item.id}" in ${mins} min`);
    }
  }

  _startMicroExercise() {
    if (!config.get('health.microExercise', true)) {
      console.log('[HealthReminder] Micro-exercise disabled by config');
      return;
    }
    const intervalMs = config.get('health.microIntervalMin', 30) * 60 * 1000;
    this._microTimer = setInterval(() => {
      this._fireMicroExercise();
    }, intervalMs);
    console.log(`[HealthReminder] Micro-exercise interval: ${config.get('health.microIntervalMin', 30)} min`);
  }

  _fireMicroExercise() {
    // Only during reasonable hours (not before breakfast or after evening)
    const elapsed = Date.now() - this.wakeTime;
    if (elapsed < 60 * 60 * 1000) return;      // Skip first hour (morning routine)
    if (elapsed > 12 * 60 * 60 * 1000) return;  // Skip after 12h (evening)

    // Scene awareness: skip if music/relaxing
    if (this.desktopMonitor) {
      const scene = this.desktopMonitor.currentScene;
      if (scene === 'music') return; // Already relaxing
    }

    // Cycle through micro categories
    const category = MICRO_CATEGORIES[this._microIndex % MICRO_CATEGORIES.length];
    this._microIndex++;

    const text = this._pickTemplate(category);
    this._notify('health_micro', text);
  }

  _pickTemplate(category) {
    const pool = TEMPLATES[category];
    if (!pool || pool.length === 0) return '健康提醒！';
    return pool[Math.floor(Math.random() * pool.length)];
  }

  _notify(type, text) {
    // Anti-spam: if another notification was sent <2 min ago, queue this one
    const now = Date.now();
    const timeSinceLast = now - this._lastNotifyTime;

    if (timeSinceLast < DEDUP_WINDOW_MS) {
      const delay = DEDUP_WINDOW_MS - timeSinceLast + 500;
      console.log(`[HealthReminder] Queuing notification (${Math.round(delay / 1000)}s delay)`);
      if (this._pendingNotify) clearTimeout(this._pendingNotify);
      this._pendingNotify = setTimeout(() => {
        this._pendingNotify = null;
        this._sendToRenderer(type, text);
      }, delay);
      return;
    }

    this._sendToRenderer(type, text);
  }

  _sendToRenderer(type, text) {
    this._lastNotifyTime = Date.now();
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.webContents.send('notify', {
        event: 'health-reminder',
        type,
        title: 'Health',
        text,
      });
      console.log(`[HealthReminder] ${type}: ${text}`);
    }
  }
}

module.exports = { HealthReminder };
