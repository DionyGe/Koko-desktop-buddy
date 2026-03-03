// Health Reminder — schedules Anya-style health reminders based on wake time
// Reads timing from health.md plan, sends through existing notification pipeline

const { config } = require('./config-manager');

const DEFAULT_MICRO_INTERVAL_MS = 30 * 60 * 1000; // 30 minutes
const DEDUP_WINDOW_MS = 2 * 60 * 1000;            // 2 min anti-spam between notifications

// ─── Anya-style reminder templates ───

const TEMPLATES = {
  morning_water: [
    'おはようます！先喝水加海盐ます～电解质要补好ます！镁也一起吃ます！',
    '起きたます！水+お塩+镁，过夜脱水要补回来ます～',
    'まず水ます！一杯水+海盐一撮+镁，アーニャ看着你喝ます！',
  ],
  morning_exercise: [
    'ストレッチの時間ます！猫牛式→髂腰肌拉伸→骨盆后倾→臀桥，15分钟ます！',
    '晨间训练タイムます！先猫牛式暖身，然后拉伸+臀桥ます～加油ます！',
    'そろそろ動くます！4个动作做完，身体就醒了ます～アーニャ陪你ます！',
  ],
  morning_breathe: [
    '共鸣呼吸の時間ます！鼻吸鼻呼，5分钟ます～ゆっくります！',
    '深呼吸タイムます～4.5-6.5次/分钟，鼻吸鼻呼5分钟ます！然后臀部激活ます～',
    '呼吸训练ます！慢慢来，5分钟就好ます～做完出门前20个臀桥+20个臀部挤压ます！',
  ],
  breakfast: [
    '朝ごはんの時間ます！先做3次循环叹息ます～然后蛋白质→蔬菜→碳水的顺序吃ます！补剂别忘：Omega-3+镁+维Dます！',
    'ご飯ます！吃前深呼吸3次，进食顺序：蛋白先，碳水最后ます～Omega-3和维D要跟早餐一起吃ます！',
    '早餐タイムます～先循环叹息激活消化，然后高蛋白开吃ます！补剂一起服ます！',
  ],
  micro_ankle: [
    '30分钟到了ます！踝泵运动30次ます～脚尖上勾下压，坐着就能做ます！',
    'そろそろ動くます！脚踝动一动ます～踝泵30次ます！',
    '微运動ます！脚尖上勾→下压，30次ます～血液要流动起来ます！',
  ],
  micro_calf: [
    '提踵タイムます！坐着提起脚跟再放下，20次ます～简单ます！',
    '微运动ます！坐姿提踵20次ます～小腿泵一泵ます！',
    'そろそろ提踵ます！脚跟上下20次，促进血液回流ます～',
  ],
  micro_glute: [
    '臀部挤压の時間ます！站起来收紧臀部5次ます～顺便伸个懒腰ます！',
    '微运動ます！臀部挤压5次ます～主动收紧，アーニャ数着ます！',
    'お尻ます！站着臀部挤压5次，3秒一次ます～做完继续工作ます！',
  ],
  micro_toe: [
    '脚趾点地タイムます！脚跟着地，脚尖快速点地30秒ます～',
    '微运動ます！脚趾点地30秒ます～坐着就能做，很隐蔽ます！',
    'そろそろ動くます！脚尖点点点，30秒ます～',
  ],
  lunch: [
    'お昼ます！先做3次循环叹息ます～然后蛋白质→蔬菜→碳水ます！电解质也要补ます！',
    '午餐タイムます！吃前深呼吸，进食顺序记住ます～蛋白先ます！喝水加盐ます！',
    'ランチます！循环叹息3次→蛋白→蔬菜→碳水ます～电解质水别忘ます！',
  ],
  snack: [
    'おやつタイムます！鸡蛋+坚果，防下午崩溃ます～血糖要稳住ます！',
    '下午加餐ます！1个鸡蛋+核桃/杏仁ます～不要让血糖掉下去ます！',
    '加餐の時間ます～蛋白+坚果，撑到晚餐ます！アーニャ提醒你了ます！',
  ],
  exercise: [
    '運動の時間ます！Zone 2有氧30-60分钟ます～走路的时候记得用臀部推自己前进ます！运动后补电解质ます！',
    'エクササイズます！出去走走ます～慢速步态训练，感受脚跟→前滚→蹬地ます～运动后喝电解质ます！',
    '有氧タイムます！户外散步或瑜伽ます～Zone 2心率，不要太猛ます！运动后别忘电解质+拉伸ます！',
  ],
  dinner: [
    '晩ごはんます！抗炎晚餐：鱼优先（三文鱼最好）+大量蔬菜+适量红薯ます～吃前呼吸3次ます！',
    'ディナーます！鱼+十字花科蔬菜+复杂碳水ます～晚间碳水助眠，不用太克制ます！先循环叹息ます！',
    '晚餐タイムます～三文鱼/鲭鱼+西兰花+红薯ます！蛋白→蔬菜→碳水顺序ます！',
  ],
  evening: [
    '晚间训练ます！沙发拉伸→死虫式→蚌式→小腿筋膜放松ます～然后抬腿15分钟ます！最后共鸣呼吸10分钟+甘氨酸镁ます！',
    'ナイトルーティンます！4个动作做完→双腿搭墙抬高15分钟→呼吸训练10分钟ます！睡前补剂别忘ます！',
    '寝る前の準備ます～晚间拉伸+抬腿+呼吸训练ます！甘氨酸镁吃了ます？アーニャ确认ます！',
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
    if (!pool || pool.length === 0) return '健康提醒ます！';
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
