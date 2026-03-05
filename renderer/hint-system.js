// HintSystem — progressive hints for undiscovered interactions
// Depends on DiscoverySystem for tracking state

class HintSystem {
  constructor(discovery) {
    this._discovery = discovery;
  }

  // Priority order for hinting
  static PRIORITY = ['rightClick', 'longPress', 'doubleClick', 'drag', 'rapidClick'];

  // New user (< 2 discoveries) → 60% hint probability, decays to 35% after 3+
  getHintProbability() {
    const totalDiscovered = this._discovery.getTotalDiscovered();
    if (totalDiscovered < 2) return 0.60;
    if (totalDiscovered < 3) return 0.45;
    return 0.35;
  }

  pickHint() {
    const undiscovered = this._discovery.getUndiscovered();
    if (undiscovered.length === 0) return null;

    const impressions = this._discovery.getHintImpressions();

    // Try each type in priority order
    for (const type of HintSystem.PRIORITY) {
      if (!undiscovered.includes(type)) continue;
      const count = impressions[type] || 0;
      if (count >= 6) continue; // retired

      // Determine tier: 0-1 → 0, 2-3 → 1, 4-5 → 2
      const tier = Math.min(Math.floor(count / 2), 2);
      const pool = HintSystem.HINT_POOLS[type][tier];
      const pick = pool[Math.floor(Math.random() * pool.length)];
      return { text: pick.text, subtitle: pick.subtitle, type };
    }
    return null; // all retired or discovered
  }

  markShown(type) {
    this._discovery.incrementHintImpression(type);
  }
}

HintSystem.HINT_POOLS = {
  rightClick: [
    // tier 0
    [
      { text: '阿尼亚想跟你聊天呀...', subtitle: '💡 右键点击' },
      { text: '喂喂，在听嘛？', subtitle: '💡 右键点击' },
    ],
    // tier 1
    [
      { text: '知道怎么跟阿尼亚说话嘛？右键点一下呀', subtitle: '💡 右键点击打开聊天' },
      { text: '在这里右键点一下...嘿嘿', subtitle: '💡 右键点击 → 聊天面板' },
    ],
    // tier 2
    [
      { text: '右键点击就可以聊天啦！快试试呀！', subtitle: '💡 右键点击角色 → 打开聊天面板' },
    ],
  ],
  longPress: [
    // tier 0
    [
      { text: '阿尼亚的头...想被摸摸呢', subtitle: '💡 长按不放' },
      { text: '摸摸头...好想要呀', subtitle: '💡 长按角色' },
    ],
    // tier 1
    [
      { text: '一直按着的话...会有好事呢', subtitle: '💡 按住角色不放试试' },
      { text: '摸头，要试试嘛？按住不放哦', subtitle: '💡 长按角色 → 摸头' },
    ],
    // tier 2
    [
      { text: '来摸阿尼亚的头呀！按住不放就行啦！', subtitle: '💡 按住角色超过1秒 → 摸头模式' },
    ],
  ],
  doubleClick: [
    // tier 0
    [
      { text: '想要你多关注阿尼亚嘛...', subtitle: '💡 双击试试' },
      { text: '再多一点...还要嘛', subtitle: '💡 双击角色' },
    ],
    // tier 1
    [
      { text: '点两下的话...会吓一跳的哦', subtitle: '💡 快速双击角色' },
      { text: '双击...知道嘛？', subtitle: '💡 双击 → 特殊反应' },
    ],
    // tier 2
    [
      { text: '快双击试试看呀！', subtitle: '💡 快速双击角色 → 惊喜反应' },
    ],
  ],
  drag: [
    // tier 0
    [
      { text: '待在这里好无聊呀...', subtitle: '💡 拖拽移动' },
      { text: '好想去别的地方呢...', subtitle: '💡 拖拽角色' },
    ],
    // tier 1
    [
      { text: '带阿尼亚走嘛？拖一下就行啦', subtitle: '💡 按住并拖拽角色' },
      { text: '抓住就能移动哦...嘿嘿', subtitle: '💡 按住 → 拖动到新位置' },
    ],
    // tier 2
    [
      { text: '抓住阿尼亚拖过去就行啦！', subtitle: '💡 按住角色 → 拖拽移动位置' },
    ],
  ],
  rapidClick: [
    // tier 0
    [
      { text: '再多来一点嘛...', subtitle: '💡 连续快速点击' },
      { text: '阿尼亚很厉害的哦...', subtitle: '💡 连续快速点击' },
    ],
    // tier 1
    [
      { text: '一直点的话会怎么样呢？', subtitle: '💡 1秒内连点3次以上' },
      { text: '连续点...要试试嘛？', subtitle: '💡 快速连续点击角色' },
    ],
    // tier 2
    [
      { text: '快连续点试试呀！阿尼亚不会生气的...大概吧', subtitle: '💡 1秒内连续点击3次 → 特殊反应' },
    ],
  ],
};
